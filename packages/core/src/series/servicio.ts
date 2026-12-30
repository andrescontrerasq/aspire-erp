// La serie en el kardex (docs/modulos/garantias.md, secciones 4.2 a 4.4 y 4.7). Lo llama solo
// `registrarMovimientos`, en la misma transacción y después de bloquear las existencias: así cada
// serie se bloquea (`FOR UPDATE`, en orden de serie) después de las existencias, como pide el orden
// de candados del POS. La serie no crea saldos: su estado y su almacén resumen sus movimientos.
import {
  almacen,
  movimientoKardex,
  numeroSerie,
  numeroSerieMovimiento,
  producto,
  recepcionLineaSerie,
  sku,
  ventaLinea,
  ventaLineaSeriePendiente,
} from "@aspire/db/schema";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { ErrorDeNegocio, exigir } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import type { TipoMovimiento } from "../inventario/kardex";
import type { Ejecutor } from "../auditoria";
import type { Tx } from "../inventario/servicio-kardex";
import { creaSerie, ubicacionTrasMovimiento, type TipoAlmacen } from "./kardex";
import {
  validarSeriesDeMovimiento,
  validarSeriesDeSalida,
  type OrigenSerie,
  type UbicacionSerie,
} from "./reglas";

/** Lo que la función de kardex sabe de un movimiento ya guardado. */
export interface MovimientoConSeries {
  movimientoId: string;
  almacenId: string;
  skuId: string;
  tipo: TipoMovimiento;
  /** Con signo. */
  cantidad: number;
  series?: readonly string[] | undefined;
  /** Salida de un pedido por chat o web (o su cancelación antes de despachar): sin serie aún. */
  seriesPorAsignar?: boolean | undefined;
  /** La línea de venta a la que queda ligada la serie vendida (o cuya asignación se cancela). */
  ventaLineaId?: string | null | undefined;
}

export interface SeriesAplicadas {
  movimientoId: string;
  numeroSerieIds: string[];
}

interface DatosSku {
  productoId: string;
  controlaSerie: boolean;
}

async function leerSkus(tx: Ejecutor, skuIds: readonly string[]): Promise<Map<string, DatosSku>> {
  if (skuIds.length === 0) return new Map();
  const filas = await tx
    .select({ id: sku.id, productoId: sku.productoId, controlaSerie: producto.controlaSerie })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(inArray(sku.id, [...new Set(skuIds)]));
  return new Map(
    filas.map((f) => [f.id, { productoId: f.productoId, controlaSerie: f.controlaSerie }]),
  );
}

async function tiposDeAlmacen(
  tx: Tx,
  almacenIds: readonly string[],
): Promise<Map<string, TipoAlmacen>> {
  const filas = await tx
    .select({ id: almacen.id, tipo: almacen.tipo })
    .from(almacen)
    .where(inArray(almacen.id, [...new Set(almacenIds)]));
  return new Map(filas.map((f) => [f.id, f.tipo]));
}

function origenDe(tipo: TipoMovimiento): OrigenSerie {
  if (tipo === "ingreso_compra") return "compra";
  if (tipo === "ingreso_garantia_proveedor") return "reposicion_proveedor";
  return "ajuste";
}

/** Bloquea las series de un producto (en orden de serie) y devuelve sus filas. */
export async function bloquearSeries(tx: Tx, productoId: string, series: readonly string[]) {
  if (series.length === 0) return new Map<string, typeof numeroSerie.$inferSelect>();
  const filas = await tx
    .select()
    .from(numeroSerie)
    .where(and(eq(numeroSerie.productoId, productoId), inArray(numeroSerie.serie, [...series])))
    .orderBy(asc(numeroSerie.serie))
    .for("update");
  return new Map(filas.map((f) => [f.serie, f]));
}

/**
 * Aplica las series de los movimientos ya guardados. Un SKU sin serie no lleva series
 * (`SERIE_NO_APLICA`); uno con serie, tantas como unidades (`SERIES_INCOMPLETAS`), salvo la salida
 * de un pedido por chat o web, que queda «por asignar» hasta el despacho (4.4).
 */
export async function aplicarSeriesDeKardex(
  tx: Tx,
  entrada: { actorId: string | null; fecha: Date; movimientos: readonly MovimientoConSeries[] },
): Promise<SeriesAplicadas[]> {
  const conSerieDeclarada = entrada.movimientos.some(
    (m) => (m.series?.length ?? 0) > 0 || m.seriesPorAsignar,
  );
  const skus = await leerSkus(
    tx,
    entrada.movimientos.map((m) => m.skuId),
  );
  const conSerie = entrada.movimientos.filter((m) => skus.get(m.skuId)?.controlaSerie === true);
  if (!conSerieDeclarada && conSerie.length === 0) return [];
  for (const m of entrada.movimientos) {
    if (skus.get(m.skuId)?.controlaSerie !== true && (m.series?.length ?? 0) > 0) {
      throw new ErrorDeNegocio("SERIE_NO_APLICA", "Este producto no controla número de serie.");
    }
  }
  if (conSerie.length === 0) return [];

  const tipos = await tiposDeAlmacen(
    tx,
    conSerie.map((m) => m.almacenId),
  );
  const aplicadas: SeriesAplicadas[] = [];
  for (const m of conSerie) {
    const datos = exigir(skus.get(m.skuId), "SKU sin datos.");
    const unidades = Math.abs(m.cantidad);
    if (m.seriesPorAsignar) {
      await porAsignar(tx, m, unidades, entrada.fecha);
      aplicadas.push({ movimientoId: m.movimientoId, numeroSerieIds: [] });
      continue;
    }
    const series = validarSeriesDeMovimiento(unidades, m.series ?? []);
    const almacenTipo = exigir(tipos.get(m.almacenId), "Almacén sin tipo.");
    const existentes = await bloquearSeries(tx, datos.productoId, series);
    const ids: string[] = [];
    for (const serie of series) {
      const fila = existentes.get(serie) ?? null;
      if (fila && fila.skuId !== m.skuId) {
        throw new ErrorDeNegocio(
          "SERIE_NO_DISPONIBLE",
          `La serie ${serie} es de otra talla o color de este producto.`,
        );
      }
      const actual: UbicacionSerie | null = fila
        ? { estado: fila.estado, almacenId: fila.almacenId }
        : null;
      const nueva = ubicacionTrasMovimiento({
        serie,
        tipo: m.tipo,
        almacenId: m.almacenId,
        almacenTipo,
        actual,
      });
      const ventaLineaId =
        nueva.estado === "vendida"
          ? exigir(m.ventaLineaId, "La venta de una serie necesita su línea.")
          : (fila?.ventaLineaId ?? null);
      let numeroSerieId: string;
      if (creaSerie(m.tipo)) {
        numeroSerieId = await crearSerie(tx, {
          productoId: datos.productoId,
          skuId: m.skuId,
          serie,
          ubicacion: nueva,
          origen: origenDe(m.tipo),
          actorId: exigir(entrada.actorId, "Una serie nueva necesita quién la registra."),
          fecha: entrada.fecha,
        });
      } else {
        const existente = exigir(fila, "Serie sin fila.");
        numeroSerieId = existente.id;
        await tx
          .update(numeroSerie)
          .set({
            estado: nueva.estado,
            almacenId: nueva.almacenId,
            ventaLineaId,
            updatedAt: entrada.fecha,
          })
          .where(eq(numeroSerie.id, existente.id));
      }
      await tx.insert(numeroSerieMovimiento).values({
        numeroSerieId,
        movimientoKardexId: m.movimientoId,
        estadoAnterior: actual?.estado ?? null,
        estadoNuevo: nueva.estado,
        almacenAnteriorId: actual?.almacenId ?? null,
        almacenNuevoId: nueva.almacenId,
        fecha: entrada.fecha,
        createdBy: entrada.actorId,
      });
      ids.push(numeroSerieId);
    }
    aplicadas.push({ movimientoId: m.movimientoId, numeroSerieIds: ids });
  }
  return aplicadas;
}

export async function crearSerie(
  tx: Tx,
  d: {
    productoId: string;
    skuId: string;
    serie: string;
    ubicacion: UbicacionSerie;
    origen: OrigenSerie;
    actorId: string;
    fecha: Date;
  },
): Promise<string> {
  try {
    const [creada] = await tx
      .insert(numeroSerie)
      .values({
        productoId: d.productoId,
        skuId: d.skuId,
        serie: d.serie,
        estado: d.ubicacion.estado,
        almacenId: d.ubicacion.almacenId,
        origen: d.origen,
        createdBy: d.actorId,
        createdAt: d.fecha,
        updatedAt: d.fecha,
      })
      .returning({ id: numeroSerie.id });
    return exigir(creada, "No se creó la serie.").id;
  } catch (error) {
    // 4.7: el índice único es la red de seguridad de dos ingresos simultáneos.
    if (esUnicoDuplicado(error, "numero_serie_por_producto")) {
      throw new ErrorDeNegocio(
        "SERIE_DUPLICADA",
        `La serie ${d.serie} ya está registrada para este producto.`,
      );
    }
    throw error;
  }
}

/** 4.4: la salida de un pedido pagado suma unidades por asignar; su cancelación las quita. */
async function porAsignar(
  tx: Tx,
  m: MovimientoConSeries,
  unidades: number,
  fecha: Date,
): Promise<void> {
  const ventaLineaId = exigir(m.ventaLineaId, "Unidades por asignar sin línea de venta.");
  if (m.tipo === "salida_venta") {
    await tx
      .insert(ventaLineaSeriePendiente)
      .values({
        ventaLineaId,
        almacenId: m.almacenId,
        cantidad: unidades,
        createdAt: fecha,
        updatedAt: fecha,
      })
      .onConflictDoUpdate({
        target: ventaLineaSeriePendiente.ventaLineaId,
        set: {
          cantidad: sql`${ventaLineaSeriePendiente.cantidad} + ${unidades}`,
          updatedAt: fecha,
        },
      });
    return;
  }
  if (m.tipo !== "ingreso_devolucion") {
    throw new Error(`Un ${m.tipo} no deja series por asignar.`);
  }
  const [pendiente] = await tx
    .select()
    .from(ventaLineaSeriePendiente)
    .where(eq(ventaLineaSeriePendiente.ventaLineaId, ventaLineaId))
    .for("update");
  if (!pendiente || pendiente.cantidad < unidades || pendiente.almacenId !== m.almacenId) {
    throw new ErrorDeNegocio(
      "SERIES_INCOMPLETAS",
      "Lo que vuelve ya se despachó con su serie: escanea las series que regresan.",
    );
  }
  await tx
    .update(ventaLineaSeriePendiente)
    .set({ cantidad: pendiente.cantidad - unidades, updatedAt: fecha })
    .where(eq(ventaLineaSeriePendiente.id, pendiente.id));
}

/** Las series que una línea de venta tiene hoy vendidas (para la anulación y la devolución). */
export async function seriesVendidasDeLinea(tx: Ejecutor, ventaLineaId: string): Promise<string[]> {
  const filas = await tx
    .select({ serie: numeroSerie.serie })
    .from(numeroSerie)
    .where(and(eq(numeroSerie.ventaLineaId, ventaLineaId), eq(numeroSerie.estado, "vendida")))
    .orderBy(asc(numeroSerie.serie));
  return filas.map((f) => f.serie);
}

/** Si un SKU controla serie. */
export async function skuControlaSerie(tx: Ejecutor, skuId: string): Promise<boolean> {
  return (await leerSkus(tx, [skuId])).get(skuId)?.controlaSerie === true;
}

/**
 * 4.4: al despachar (o entregar en recojo) un pedido por chat o web, quien arma el paquete escanea
 * las series de cada línea con serie. Deben estar `en_stock` en el almacén del que salió el kardex
 * y ser tantas como unidades por asignar (`SERIES_INCOMPLETAS`). Quedan `vendidas` con la línea y
 * amarradas a la salida de kardex del pago.
 */
export async function asignarSeriesDePedido(
  tx: Tx,
  entrada: {
    actorId: string | null;
    fecha: Date;
    lineas: readonly { ventaLineaId: string; skuId: string; series: readonly string[] }[];
  },
): Promise<void> {
  const ventaLineaIds = entrada.lineas.map((l) => l.ventaLineaId);
  const pendientes =
    ventaLineaIds.length === 0
      ? []
      : await tx
          .select()
          .from(ventaLineaSeriePendiente)
          .where(inArray(ventaLineaSeriePendiente.ventaLineaId, ventaLineaIds))
          .orderBy(asc(ventaLineaSeriePendiente.ventaLineaId))
          .for("update");
  const porLinea = new Map(pendientes.map((p) => [p.ventaLineaId, p]));
  const skus = await leerSkus(
    tx,
    entrada.lineas.map((l) => l.skuId),
  );
  for (const l of entrada.lineas) {
    const datos = exigir(skus.get(l.skuId), "SKU sin datos.");
    const pendiente = porLinea.get(l.ventaLineaId);
    if (!datos.controlaSerie || !pendiente || pendiente.cantidad === 0) {
      if (l.series.length > 0) {
        throw new ErrorDeNegocio("SERIE_NO_APLICA", "Esta línea no tiene series por asignar.");
      }
      continue;
    }
    const filas = await bloquearSeries(
      tx,
      datos.productoId,
      validarSeriesDeMovimiento(pendiente.cantidad, l.series),
    );
    const ubicaciones = new Map<string, UbicacionSerie>(
      [...filas].map(([s, f]) => [
        s,
        {
          estado: f.skuId === l.skuId ? f.estado : "baja",
          almacenId: f.almacenId,
        },
      ]),
    );
    const series = validarSeriesDeSalida(
      pendiente.almacenId,
      pendiente.cantidad,
      l.series,
      ubicaciones,
    );
    const [salida] = await tx
      .select({ id: movimientoKardex.id })
      .from(movimientoKardex)
      .where(
        and(
          eq(movimientoKardex.ventaLineaId, l.ventaLineaId),
          eq(movimientoKardex.tipo, "salida_venta"),
        ),
      )
      .limit(1);
    for (const serie of series) {
      const fila = exigir(filas.get(serie), "Serie sin fila.");
      await tx
        .update(numeroSerie)
        .set({
          estado: "vendida",
          almacenId: null,
          ventaLineaId: l.ventaLineaId,
          updatedAt: entrada.fecha,
        })
        .where(eq(numeroSerie.id, fila.id));
      await tx.insert(numeroSerieMovimiento).values({
        numeroSerieId: fila.id,
        movimientoKardexId: exigir(salida, "El pedido no tiene la salida de kardex del pago.").id,
        estadoAnterior: fila.estado,
        estadoNuevo: "vendida",
        almacenAnteriorId: fila.almacenId,
        almacenNuevoId: null,
        fecha: entrada.fecha,
        createdBy: entrada.actorId,
      });
    }
    await tx
      .update(ventaLineaSeriePendiente)
      .set({ cantidad: 0, updatedAt: entrada.fecha })
      .where(eq(ventaLineaSeriePendiente.id, pendiente.id));
  }
}

export interface SeriePorAsignar {
  skuId: string;
  codigoSku: string;
  /** Unidades de la línea que aún no tienen serie. */
  cantidad: number;
}

/**
 * 4.4: lo que falta escanear al despachar o entregar un pedido pagado (para la pantalla). Solo
 * lectura; quien la llama ya autorizó ver el pedido.
 */
export async function seriesPorAsignarDeVenta(
  db: Ejecutor,
  ventaId: string | null,
): Promise<SeriePorAsignar[]> {
  if (ventaId === null) return [];
  const filas = await db
    .select({
      skuId: ventaLinea.skuId,
      codigoSku: sku.codigoSku,
      cantidad: ventaLineaSeriePendiente.cantidad,
    })
    .from(ventaLineaSeriePendiente)
    .innerJoin(ventaLinea, eq(ventaLinea.id, ventaLineaSeriePendiente.ventaLineaId))
    .innerJoin(sku, eq(sku.id, ventaLinea.skuId))
    .where(eq(ventaLinea.ventaId, ventaId))
    .orderBy(asc(sku.codigoSku));
  return filas.flatMap((f) =>
    f.skuId !== null && f.cantidad > 0
      ? [{ skuId: f.skuId, codigoSku: f.codigoSku, cantidad: f.cantidad }]
      : [],
  );
}

/** Líneas con series por asignar (para impedir el despacho incompleto, GS-12). */
export async function lineasConSeriesPorAsignar(
  tx: Tx,
  ventaLineaIds: readonly string[],
): Promise<Map<string, number>> {
  if (ventaLineaIds.length === 0) return new Map();
  const filas = await tx
    .select({
      ventaLineaId: ventaLineaSeriePendiente.ventaLineaId,
      cantidad: ventaLineaSeriePendiente.cantidad,
    })
    .from(ventaLineaSeriePendiente)
    .where(inArray(ventaLineaSeriePendiente.ventaLineaId, [...ventaLineaIds]));
  return new Map(filas.filter((f) => f.cantidad > 0).map((f) => [f.ventaLineaId, f.cantidad]));
}

/** Bloquea series por el producto de un SKU (en orden de serie). */
export async function bloquearSeriesDeSku(tx: Tx, skuId: string, series: readonly string[]) {
  const datos = exigir((await leerSkus(tx, [skuId])).get(skuId), "SKU sin datos.");
  return bloquearSeries(tx, datos.productoId, series);
}

/**
 * 4.3: guarda las series escaneadas en una recepción (con o sin orden, o de una importación). Se
 * crean al entrar al stock (`ingresarCompraEn`), que exige una por unidad y que no existan.
 */
export async function guardarSeriesDeRecepcion(
  tx: Tx,
  /**
   * Con `cantidad` (la compra sin orden, que entra al stock recién al liberarse), un SKU con serie
   * exige una por unidad desde que se registra. Sin ella lo valida el kardex al entrar.
   */
  lineas: readonly { recepcionLineaId: string; skuId: string; cantidad?: number }[],
  seriesPorSku: Readonly<Record<string, readonly string[]>>,
): Promise<void> {
  const filas: { recepcionLineaId: string; serie: string }[] = [];
  for (const l of lineas) {
    const escaneadas = seriesPorSku[l.skuId] ?? [];
    const controla = await skuControlaSerie(tx, l.skuId);
    if (escaneadas.length === 0 && !(controla && l.cantidad !== undefined)) continue;
    if (!controla) {
      throw new ErrorDeNegocio("SERIE_NO_APLICA", "Este producto no controla número de serie.");
    }
    for (const serie of validarSeriesDeMovimiento(l.cantidad ?? escaneadas.length, escaneadas)) {
      filas.push({ recepcionLineaId: l.recepcionLineaId, serie });
    }
  }
  if (filas.length > 0) await tx.insert(recepcionLineaSerie).values(filas);
}

/** Las series guardadas de cada línea de recepción. */
export async function seriesDeRecepcion(
  tx: Tx,
  recepcionLineaIds: readonly string[],
): Promise<Map<string, string[]>> {
  if (recepcionLineaIds.length === 0) return new Map();
  const filas = await tx
    .select({ id: recepcionLineaSerie.recepcionLineaId, serie: recepcionLineaSerie.serie })
    .from(recepcionLineaSerie)
    .where(inArray(recepcionLineaSerie.recepcionLineaId, [...recepcionLineaIds]))
    .orderBy(asc(recepcionLineaSerie.serie));
  const r = new Map<string, string[]>();
  for (const f of filas) r.set(f.id, [...(r.get(f.id) ?? []), f.serie]);
  return r;
}

/**
 * 4.4 (GS-12, GS-13): al despachar o entregar un pedido por chat o web, todas sus líneas con
 * series por asignar llevan sus series (`SERIES_INCOMPLETAS` si falta alguna). `seriesPorSku`:
 * lo escaneado al armar el paquete.
 */
export async function asignarSeriesDeVenta(
  tx: Tx,
  entrada: {
    actorId: string | null;
    ventaId: string;
    seriesPorSku: Readonly<Record<string, readonly string[]>>;
    fecha: Date;
  },
): Promise<void> {
  const lineas = await tx
    .select({ id: ventaLinea.id, skuId: ventaLinea.skuId })
    .from(ventaLinea)
    .where(eq(ventaLinea.ventaId, entrada.ventaId))
    .orderBy(asc(ventaLinea.id));
  const porAsignar = await lineasConSeriesPorAsignar(
    tx,
    lineas.map((l) => l.id),
  );
  const usadas = new Set<string>();
  const asignar: { ventaLineaId: string; skuId: string; series: readonly string[] }[] = [];
  for (const l of lineas) {
    if (l.skuId === null || !porAsignar.has(l.id) || usadas.has(l.skuId)) continue;
    usadas.add(l.skuId);
    asignar.push({
      ventaLineaId: l.id,
      skuId: l.skuId,
      series: entrada.seriesPorSku[l.skuId] ?? [],
    });
  }
  for (const skuId of Object.keys(entrada.seriesPorSku)) {
    if (!usadas.has(skuId) && (entrada.seriesPorSku[skuId]?.length ?? 0) > 0) {
      throw new ErrorDeNegocio("SERIE_NO_APLICA", "Ese producto no tiene series por asignar.");
    }
  }
  await asignarSeriesDePedido(tx, {
    actorId: entrada.actorId,
    fecha: entrada.fecha,
    lineas: asignar,
  });
}
