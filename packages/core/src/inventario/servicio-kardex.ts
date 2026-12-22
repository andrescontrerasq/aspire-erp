// Servicio de kardex (docs/modulos/inventario.md, secciones 3 y 4): la única puerta para mover
// stock. Bloquea las existencias, aplica las reglas puras de `kardex.ts` y guarda el movimiento
// y el nuevo saldo en la misma transacción.
import type { obtenerDb } from "@aspire/db";
import { existencia, movimientoKardex } from "@aspire/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { aplicarSeriesDeKardex, seriesDeRecepcion } from "../series/servicio";
import { actualizarDisponibilidadWeb } from "./disponibilidad-web";
import {
  aplicarMovimiento,
  existenciaVacia,
  ordenDeBloqueo,
  type Existencia,
  type MovimientoAplicado,
  type MovimientoPedido,
} from "./kardex";

export type Tx = Parameters<Parameters<ReturnType<typeof obtenerDb>["transaction"]>[0]>[0];

export interface ParAlmacenSku {
  almacenId: string;
  skuId: string;
}

/** Existencias bloqueadas en esta transacción, por `clave(almacén, SKU)`. */
export type ExistenciasBloqueadas = Map<string, Existencia>;

export function clave(almacenId: string, skuId: string): string {
  return `${skuId}|${almacenId}`;
}

/**
 * Bloquea (almacén, SKU) hasta el fin de la transacción y lee su saldo.
 * - Siempre en el mismo orden (por SKU y luego almacén), para que dos documentos simultáneos
 *   no se bloqueen cruzados.
 * - Un candado consultivo por par cubre también al SKU que aún no tiene fila en `existencia`
 *   (con `FOR UPDATE` solo, dos primeros ingresos simultáneos chocarían al insertar).
 * - Además `FOR UPDATE` sobre las filas que existen.
 */
export async function bloquearExistencias(
  tx: Tx,
  pares: readonly ParAlmacenSku[],
): Promise<ExistenciasBloqueadas> {
  const claves = ordenDeBloqueo(pares.map((p) => clave(p.almacenId, p.skuId)));
  for (const c of claves) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${c}, 0))`);
  }

  const bloqueadas: ExistenciasBloqueadas = new Map();
  for (const c of claves) {
    const [skuId = "", almacenId = ""] = c.split("|");
    bloqueadas.set(c, existenciaVacia(almacenId, skuId));
  }
  if (claves.length === 0) return bloqueadas;

  const skuIds = [...new Set(pares.map((p) => p.skuId))];
  const almacenIds = [...new Set(pares.map((p) => p.almacenId))];
  const filas = await tx
    .select({
      almacenId: existencia.almacenId,
      skuId: existencia.skuId,
      cantidad: existencia.cantidad,
      costoPromedio: existencia.costoPromedio,
    })
    .from(existencia)
    .where(and(inArray(existencia.skuId, skuIds), inArray(existencia.almacenId, almacenIds)))
    .orderBy(existencia.skuId, existencia.almacenId)
    .for("update");
  for (const fila of filas) {
    const c = clave(fila.almacenId, fila.skuId);
    if (bloqueadas.has(c)) bloqueadas.set(c, fila);
  }
  return bloqueadas;
}

/** De qué documento sale el movimiento: exactamente uno. */
export type OrigenMovimiento =
  | { ajusteLineaId: string }
  | { transferenciaLineaId: string }
  | { recepcionLineaId: string }
  | { ventaLineaId: string }
  | { devolucionLineaId: string }
  /** La prenda de un pedido de personalización (migración 0054). */
  | { personalizacionLineaId: string }
  /** El cambio por la misma unidad y la respuesta del proveedor de un caso (migración 0058). */
  | { garantiaCasoId: string }
  /** GS-42: la unidad de una devolución por falla del POS que se liquida con el proveedor. */
  | { garantiaUnidadId: string };

export interface MovimientoARegistrar extends ParAlmacenSku {
  pedido: MovimientoPedido;
  origen: OrigenMovimiento;
  /**
   * Las series que mueve, si el SKU controla serie: tantas como unidades (garantias.md 4.2). Un
   * SKU sin serie no lleva (`SERIE_NO_APLICA`).
   */
  series?: readonly string[] | undefined;
  /** Salida de un pedido por chat o web, o su cancelación antes del despacho: serie por asignar (4.4). */
  seriesPorAsignar?: boolean | undefined;
  /** La línea de venta a la que queda ligada la serie vendida, si no es la del origen. */
  ventaLineaSerie?: string | undefined;
}

export interface MovimientoRegistrado extends ParAlmacenSku {
  movimiento: MovimientoAplicado;
  /** El id del movimiento guardado en el kardex. */
  movimientoId: string;
  /** Las series que movió (vacío si el SKU no controla serie). */
  numeroSerieIds: string[];
}

/**
 * Aplica los movimientos en orden sobre las existencias ya bloqueadas, guarda cada movimiento
 * en el kardex y deja el saldo nuevo en `existencia`. Si una salida no alcanza, lanza
 * `StockInsuficiente` y la transacción entera se deshace.
 */
export async function registrarMovimientos(
  tx: Tx,
  entrada: {
    /** Nulo solo en la salida de una venta web, que no tiene persona (ADR 0021). */
    actorId: string | null;
    existencias: ExistenciasBloqueadas;
    movimientos: readonly MovimientoARegistrar[];
    fecha?: Date;
  },
): Promise<MovimientoRegistrado[]> {
  const fecha = entrada.fecha ?? new Date();
  const registrados: MovimientoRegistrado[] = [];
  const tocadas = new Set<string>();

  for (const m of entrada.movimientos) {
    const c = clave(m.almacenId, m.skuId);
    const actual = entrada.existencias.get(c);
    if (!actual) {
      throw new Error(`Existencia sin bloquear: SKU ${m.skuId} en almacén ${m.almacenId}.`);
    }
    const { movimiento, existencia: nueva } = aplicarMovimiento(actual, m.pedido);
    entrada.existencias.set(c, nueva);
    tocadas.add(c);
    registrados.push({
      almacenId: m.almacenId,
      skuId: m.skuId,
      movimiento,
      movimientoId: "",
      numeroSerieIds: [],
    });
  }
  if (registrados.length === 0) return registrados;

  // Uno por uno: cada id vuelve con su movimiento (las series se amarran a él).
  for (const [i, valores] of registrados
    .map((r, i) => {
      const origen = entrada.movimientos[i]?.origen;
      return {
        almacenId: r.almacenId,
        skuId: r.skuId,
        fecha,
        tipo: r.movimiento.tipo,
        cantidad: r.movimiento.cantidad,
        costoUnitario: r.movimiento.costoUnitario,
        costoTotal: r.movimiento.costoTotal,
        saldoCantidad: r.movimiento.saldoCantidad,
        saldoCostoPromedio: r.movimiento.saldoCostoPromedio,
        ajusteLineaId: origen && "ajusteLineaId" in origen ? origen.ajusteLineaId : null,
        transferenciaLineaId:
          origen && "transferenciaLineaId" in origen ? origen.transferenciaLineaId : null,
        recepcionLineaId: origen && "recepcionLineaId" in origen ? origen.recepcionLineaId : null,
        ventaLineaId: origen && "ventaLineaId" in origen ? origen.ventaLineaId : null,
        devolucionLineaId:
          origen && "devolucionLineaId" in origen ? origen.devolucionLineaId : null,
        personalizacionLineaId:
          origen && "personalizacionLineaId" in origen ? origen.personalizacionLineaId : null,
        garantiaCasoId: origen && "garantiaCasoId" in origen ? origen.garantiaCasoId : null,
        garantiaUnidadId: origen && "garantiaUnidadId" in origen ? origen.garantiaUnidadId : null,
        createdBy: entrada.actorId,
      };
    })
    .entries()) {
    const [guardado] = await tx
      .insert(movimientoKardex)
      .values(valores)
      .returning({ id: movimientoKardex.id });
    const r = registrados[i];
    if (!guardado || !r) throw new Error("No se guardó un movimiento del kardex.");
    r.movimientoId = guardado.id;
  }

  // Las series se bloquean después de las existencias, en la misma transacción (garantias.md 4.7).
  const series = await aplicarSeriesDeKardex(tx, {
    actorId: entrada.actorId,
    fecha,
    movimientos: registrados.map((r, i) => {
      const m = entrada.movimientos[i];
      const origen = m?.origen;
      return {
        movimientoId: r.movimientoId,
        almacenId: r.almacenId,
        skuId: r.skuId,
        tipo: r.movimiento.tipo,
        cantidad: r.movimiento.cantidad,
        series: m?.series,
        seriesPorAsignar: m?.seriesPorAsignar,
        ventaLineaId:
          m?.ventaLineaSerie ?? (origen && "ventaLineaId" in origen ? origen.ventaLineaId : null),
      };
    }),
  });
  const seriesPorMovimiento = new Map(series.map((s) => [s.movimientoId, s.numeroSerieIds]));
  for (const r of registrados) r.numeroSerieIds = seriesPorMovimiento.get(r.movimientoId) ?? [];

  for (const c of tocadas) {
    const e = entrada.existencias.get(c);
    if (!e || e.costoPromedio === null) continue;
    await tx
      .insert(existencia)
      .values({
        almacenId: e.almacenId,
        skuId: e.skuId,
        cantidad: e.cantidad,
        costoPromedio: e.costoPromedio,
      })
      .onConflictDoUpdate({
        target: [existencia.almacenId, existencia.skuId],
        set: { cantidad: e.cantidad, costoPromedio: e.costoPromedio, updatedAt: fecha },
      });
  }
  // La tienda web: si cambió el nivel de un SKU publicado, el evento sale en esta misma transacción.
  await actualizarDisponibilidadWeb(
    tx,
    registrados.map((r) => r.skuId),
    { ahora: fecha },
  );
  return registrados;
}

export interface LineaIngresoCompra {
  recepcionLineaId: string;
  skuId: string;
  cantidad: number;
  /** El costo que entra (docs/modulos/compras.md, sección 4), 6 decimales. */
  costoUnitario: string;
}

/**
 * Ingreso por compra: la puerta que usa el módulo de compras para entrar al stock. Bloquea las
 * existencias, registra un `ingreso_compra` por línea y recalcula el costo promedio, dentro de
 * la transacción de la recepción.
 */
export async function ingresarCompraEn(
  tx: Tx,
  entrada: {
    actorId: string;
    almacenId: string;
    lineas: readonly LineaIngresoCompra[];
    fecha: Date;
  },
): Promise<void> {
  const existencias = await bloquearExistencias(
    tx,
    entrada.lineas.map((l) => ({ almacenId: entrada.almacenId, skuId: l.skuId })),
  );
  // Las series escaneadas en la recepción entran aquí (garantias.md 4.3).
  const series = await seriesDeRecepcion(
    tx,
    entrada.lineas.map((l) => l.recepcionLineaId),
  );
  await registrarMovimientos(tx, {
    actorId: entrada.actorId,
    existencias,
    fecha: entrada.fecha,
    movimientos: entrada.lineas.map((l) => ({
      almacenId: entrada.almacenId,
      skuId: l.skuId,
      pedido: { tipo: "ingreso_compra", cantidad: l.cantidad, costoUnitario: l.costoUnitario },
      origen: { recepcionLineaId: l.recepcionLineaId },
      series: series.get(l.recepcionLineaId),
    })),
  });
}

/**
 * Promedio del SKU en otro almacén, del que se movió por última vez. Lo usa un ingreso sin
 * costo propio cuando el SKU nunca tuvo costo en su almacén (`resolverCostoIngreso`).
 */
export async function promedioEnOtroAlmacen(
  tx: Tx,
  skuId: string,
  almacenId: string,
): Promise<string | null> {
  const [fila] = await tx
    .select({ costoPromedio: existencia.costoPromedio })
    .from(existencia)
    .where(and(eq(existencia.skuId, skuId), sql`${existencia.almacenId} <> ${almacenId}`))
    .orderBy(sql`${existencia.updatedAt} desc`)
    .limit(1);
  return fila?.costoPromedio ?? null;
}
