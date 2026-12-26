// Liquidación del expediente (docs/modulos/importaciones.md, sección 9): el costo final de cada
// SKU, la diferencia con el costo provisional ingresado y su reparto entre el stock (un
// `ajuste_costo` por almacén, con el candado del kardex) y el costo de ventas del mes. Todo en
// una transacción: liquidación, movimientos y estado. Las ventas ya hechas no se tocan.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  existencia,
  importacion,
  importacionAjuste,
  importacionLiquidacionLinea,
  local,
  movimientoKardex,
  recepcion,
  recepcionLinea,
} from "@aspire/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { autorizar, ErrorNoAutorizado, type Actor } from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { esCero, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  bloquearExistencias,
  clave,
  type ParAlmacenSku,
  type Tx,
} from "../inventario/servicio-kardex";
import {
  costear,
  liquidarSku,
  validarLiquidacion,
  type LiquidacionSku,
  type SaldoAlmacen,
} from "./reglas";
import {
  datosCosteo,
  leerDua,
  leerGastosVigentes,
  leerImportacion,
  leerImportacionBloqueada,
  leerLineas,
  type FilaImportacion,
} from "./servicio-comun";

export interface LiquidacionSkuVista extends LiquidacionSku {
  cantidadRecibida: number;
  fobSoles: string;
  costoUnitarioFinal: string;
}

export interface CalculoLiquidacion {
  lineas: LiquidacionSkuVista[];
  /** Nombres de los almacenes que aparecen en los ajustes. */
  almacenes: Record<string, string>;
}

/** Suma del `costo_total` de los ingresos de cada SKU por las recepciones del expediente. */
async function costoIngresadoPorSku(
  db: Ejecutor,
  importacionId: string,
): Promise<Map<string, string>> {
  const filas = await db
    .select({
      skuId: movimientoKardex.skuId,
      costo: sql<string>`sum(${movimientoKardex.costoTotal})::text`,
    })
    .from(movimientoKardex)
    .innerJoin(recepcionLinea, eq(recepcionLinea.id, movimientoKardex.recepcionLineaId))
    .innerJoin(recepcion, eq(recepcion.id, recepcionLinea.recepcionId))
    .where(
      and(eq(recepcion.importacionId, importacionId), eq(movimientoKardex.tipo, "ingreso_compra")),
    )
    .groupBy(movimientoKardex.skuId);
  return new Map(filas.map((f) => [f.skuId, f.costo]));
}

async function paresConExistencia(
  db: Ejecutor,
  skuIds: readonly string[],
): Promise<ParAlmacenSku[]> {
  if (skuIds.length === 0) return [];
  return db
    .select({ almacenId: existencia.almacenId, skuId: existencia.skuId })
    .from(existencia)
    .where(inArray(existencia.skuId, [...skuIds]));
}

/**
 * Saldos actuales de los SKU en todos los almacenes (incluido el de tránsito). Con `tx`, las
 * existencias quedan bloqueadas con el candado del kardex hasta el fin de la transacción; si
 * mientras tanto apareció un par nuevo (primer ingreso a un almacén), se bloquea también.
 */
async function leerSaldos(
  db: Ejecutor,
  skuIds: readonly string[],
  tx: Tx | null,
): Promise<{ saldos: Map<string, SaldoAlmacen[]>; nombres: Record<string, string> }> {
  let pares = await paresConExistencia(db, skuIds);
  let cantidades = new Map<string, { cantidad: number; costoPromedio: string | null }>();
  if (tx) {
    for (;;) {
      const bloqueadas = await bloquearExistencias(tx, pares);
      const ahora = await paresConExistencia(tx, skuIds);
      if (ahora.every((p) => bloqueadas.has(clave(p.almacenId, p.skuId)))) {
        cantidades = new Map([...bloqueadas].map(([c, e]) => [c, e]));
        break;
      }
      pares = ahora;
    }
  } else if (skuIds.length > 0) {
    const filas = await db
      .select({
        almacenId: existencia.almacenId,
        skuId: existencia.skuId,
        cantidad: existencia.cantidad,
        costoPromedio: existencia.costoPromedio,
      })
      .from(existencia)
      .where(inArray(existencia.skuId, [...skuIds]));
    cantidades = new Map(filas.map((f) => [clave(f.almacenId, f.skuId), f]));
  }

  const almacenIds = [...new Set(pares.map((p) => p.almacenId))];
  const datos =
    almacenIds.length === 0
      ? []
      : await db
          .select({ id: almacen.id, nombre: almacen.nombre, tipoLocal: local.tipo })
          .from(almacen)
          .leftJoin(local, eq(local.id, almacen.localId))
          .where(inArray(almacen.id, almacenIds));
  const deAlmacen = new Map(datos.map((d) => [d.id, d]));

  const saldos = new Map<string, SaldoAlmacen[]>();
  for (const p of pares) {
    const e = cantidades.get(clave(p.almacenId, p.skuId));
    const a = deAlmacen.get(p.almacenId);
    if (!e || !a) continue;
    const lista = saldos.get(p.skuId) ?? [];
    lista.push({
      almacenId: p.almacenId,
      nombre: a.nombre,
      // El central es el almacén del local de tipo `almacen` (como en stock mínimo).
      esCentral: a.tipoLocal === "almacen",
      cantidad: e.cantidad,
      costoPromedio: e.costoPromedio,
    });
    saldos.set(p.skuId, lista);
  }
  return { saldos, nombres: Object.fromEntries(datos.map((d) => [d.id, d.nombre])) };
}

async function calcular(
  db: Ejecutor,
  exp: FilaImportacion,
  tx: Tx | null,
): Promise<CalculoLiquidacion> {
  const lineas = await leerLineas(db, exp.id);
  const dua = await leerDua(db, exp.id);
  const gastos = await leerGastosVigentes(db, exp.id);
  const costeadas = costear(datosCosteo(exp, lineas, dua, gastos));
  const ingresado = await costoIngresadoPorSku(db, exp.id);
  const { saldos, nombres } = await leerSaldos(
    db,
    costeadas.map((c) => c.skuId),
    tx,
  );
  return {
    lineas: costeadas.map((c) => {
      const costoIngresado = ingresado.get(c.skuId);
      if (costoIngresado === undefined) {
        throw new Error(
          `El SKU ${c.skuId} del expediente ${exp.numero} no tiene ingreso al kardex.`,
        );
      }
      return {
        ...liquidarSku({
          skuId: c.skuId,
          cantidadRecibida: c.cantidadRecibida,
          costoIngresado,
          costoFinal: c.costoLinea,
          saldos: saldos.get(c.skuId) ?? [],
        }),
        cantidadRecibida: c.cantidadRecibida,
        fobSoles: c.fobSoles,
        costoUnitarioFinal: c.costoUnitario,
      };
    }),
    almacenes: nombres,
  };
}

/** Lo que verá quien liquida antes de confirmar (sección 9): no escribe nada. */
export async function verLiquidacionPropuesta(
  actor: Actor,
  importacionId: string,
): Promise<CalculoLiquidacion> {
  // La ve quien ve costos (sección 11); liquidar lo verifica `liquidarImportacion`.
  autorizar(actor, "costos.ver");
  const db = obtenerDb();
  return calcular(db, await leerImportacion(db, importacionId), null);
}

/** Cierra lo que faltaba recibir: el proveedor no lo enviará (IM-34, IM-45). No toca el stock. */
export async function cerrarPendienteImportacion(
  actor: Actor,
  importacionId: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "importaciones.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, importacionId);
    if (exp.estado !== "recibida_parcial" || exp.pendienteCerrado) {
      throw new ErrorDeNegocio(
        "NADA_PENDIENTE",
        "Solo se cierra lo pendiente de un expediente recibido en parte.",
      );
    }
    await tx.update(importacion).set({ pendienteCerrado: true }).where(eq(importacion.id, exp.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "cerrar",
      entidad: "importacion",
      entidadId: exp.id,
      antes: { pendienteCerrado: false },
      despues: { expediente: exp.numero, pendienteCerrado: true },
      ip,
    });
  });
}

/**
 * Liquida el expediente (sección 9; IM-21 a IM-35). Requisitos: recibido o con lo pendiente
 * cerrado, con DUA, sin estimados por reemplazar, y lo liquida otra persona que quien lo creó.
 * El expediente queda bloqueado: de dos liquidaciones simultáneas, la segunda encuentra el
 * expediente liquidado.
 */
export async function liquidarImportacion(
  actor: Actor,
  importacionId: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<CalculoLiquidacion> {
  return obtenerDb().transaction(async (tx) => {
    const exp = await leerImportacionBloqueada(tx, importacionId);
    try {
      autorizar(actor, "importaciones.liquidar", { creadoPor: exp.createdBy });
    } catch (error) {
      if (error instanceof ErrorNoAutorizado && error.motivo === "separacion_funciones") {
        throw new ErrorDeNegocio(
          "LIQUIDA_OTRA_PERSONA",
          "Quien creó el expediente no lo liquida: lo hace otra persona de gerencia.",
        );
      }
      throw error;
    }
    const gastos = await leerGastosVigentes(tx, exp.id);
    const reemplazos = new Map(
      gastos.filter((g) => g.reemplazaA !== null).map((g) => [g.reemplazaA ?? "", g.id]),
    );
    validarLiquidacion(
      {
        estado: exp.estado,
        pendienteCerrado: exp.pendienteCerrado,
        tieneDua: (await leerDua(tx, exp.id)) !== null,
        creadoPor: exp.createdBy,
        gastos: gastos.map((g) => ({
          estimado: g.estimado,
          reemplazadoPor: reemplazos.get(g.id) ?? null,
        })),
      },
      actor,
    );

    const calculo = await calcular(tx, exp, tx);
    const movimientos: Record<string, unknown>[] = [];
    for (const l of calculo.lineas) {
      const [guardada] = await tx
        .insert(importacionLiquidacionLinea)
        .values({
          importacionId: exp.id,
          skuId: l.skuId,
          cantidadRecibida: l.cantidadRecibida,
          fobSoles: l.fobSoles,
          costoIngresado: l.costoIngresado,
          costoFinal: l.costoFinal,
          costoUnitarioFinal: l.costoUnitarioFinal,
          diferencia: l.diferencia,
          unidadesAplicadas: l.unidadesAplicadas,
          parteStock: l.parteStock,
          parteCostoVentas: l.parteCostoVentas,
          createdBy: actor.id,
        })
        .returning({ id: importacionLiquidacionLinea.id });
      if (!guardada) throw new Error("No se pudo guardar la liquidación.");
      for (const a of l.ajustes) {
        // Un ajuste a la baja sobre un promedio ya en 0 no aplica nada: no hay movimiento.
        if (esCero(monto(a.monto))) continue;
        const [ajuste] = await tx
          .insert(importacionAjuste)
          .values({
            liquidacionLineaId: guardada.id,
            almacenId: a.almacenId,
            unidades: a.unidades,
            monto: a.monto,
            promedioAnterior: a.promedioAnterior,
            promedioNuevo: a.promedioNuevo,
            createdBy: actor.id,
          })
          .returning({ id: importacionAjuste.id });
        if (!ajuste) throw new Error("No se pudo guardar el ajuste de costo.");
        // El kardex: cantidad 0, el saldo de unidades igual y el promedio nuevo (regla de oro 3).
        await tx.insert(movimientoKardex).values({
          almacenId: a.almacenId,
          skuId: l.skuId,
          fecha: ahora,
          tipo: "ajuste_costo",
          cantidad: 0,
          costoUnitario: "0",
          costoTotal: a.monto,
          saldoCantidad: a.unidades,
          saldoCostoPromedio: a.promedioNuevo,
          importacionAjusteId: ajuste.id,
          createdBy: actor.id,
        });
        await tx
          .update(existencia)
          .set({ costoPromedio: a.promedioNuevo, updatedAt: ahora })
          .where(and(eq(existencia.almacenId, a.almacenId), eq(existencia.skuId, l.skuId)));
        movimientos.push({ skuId: l.skuId, ...a });
      }
    }
    await tx
      .update(importacion)
      .set({ estado: "liquidada", liquidadaPor: actor.id, liquidadaEn: ahora })
      .where(eq(importacion.id, exp.id));

    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "cerrar",
      entidad: "importacion",
      entidadId: exp.id,
      antes: { estado: exp.estado },
      despues: {
        expediente: exp.numero,
        estado: "liquidada",
        operacion: "liquidar",
        lineas: calculo.lineas.map(({ ajustes: _, ...l }) => l),
        ajustesDeCosto: movimientos,
      },
      ip,
    });
    return calculo;
  });
}
