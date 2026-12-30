// Activar y desactivar el número de serie de un producto (docs/modulos/garantias.md 4.6, GS-P4).
// El registro de series existentes no mueve el kardex: crea las series de lo que ya hay. Solo el
// admin (`series.activar`); todo queda en la auditoría.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  existencia,
  garantiaCaso,
  numeroSerie,
  pedidoMensaje,
  pedidoWeb,
  color,
  producto,
  sku,
  talla,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { bloquearExistencias, type Tx } from "../inventario/servicio-kardex";
import { validarActivacionSerie, validarDesactivacionSerie } from "./reglas";
import { crearSerie } from "./servicio";

export const esquemaActivacionSerie = z.object({
  productoId: z.uuid(),
  /** Por SKU y almacén con stock, tantas series como unidades. Vacío si no hay stock. */
  series: z
    .array(
      z.object({
        skuId: z.uuid(),
        almacenId: z.uuid(),
        series: z.array(z.string().max(60)).max(9999),
      }),
    )
    .max(2000),
});
export type DatosActivacionSerie = z.input<typeof esquemaActivacionSerie>;

async function bloquearProducto(tx: Tx, productoId: string) {
  const [p] = await tx
    .select({
      id: producto.id,
      controlaSerie: producto.controlaSerie,
      pagaIcbper: producto.pagaIcbper,
    })
    .from(producto)
    .where(eq(producto.id, productoId))
    .for("update");
  if (!p) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
  const skus = await tx.select({ id: sku.id }).from(sku).where(eq(sku.productoId, productoId));
  return { ...p, skuIds: skus.map((s) => s.id) };
}

/** Existencias con stock del producto, con el tipo de almacén. */
async function existenciasDelProducto(tx: Tx, skuIds: readonly string[]) {
  if (skuIds.length === 0) return [];
  return tx
    .select({
      almacenId: existencia.almacenId,
      skuId: existencia.skuId,
      cantidad: existencia.cantidad,
      tipo: almacen.tipo,
    })
    .from(existencia)
    .innerJoin(almacen, eq(almacen.id, existencia.almacenId))
    .where(and(inArray(existencia.skuId, [...skuIds]), gt(existencia.cantidad, 0)));
}

/** Pedidos por chat o web pagados y sin despachar que llevan el producto. */
async function pedidosSinDespachar(tx: Tx, skuIds: readonly string[]): Promise<number> {
  if (skuIds.length === 0) return 0;
  const [chat] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(pedidoMensaje)
    .innerJoin(ventaLinea, eq(ventaLinea.ventaId, pedidoMensaje.ventaId))
    .where(and(eq(pedidoMensaje.estado, "pagado"), inArray(ventaLinea.skuId, [...skuIds])));
  const [web] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(pedidoWeb)
    .innerJoin(ventaLinea, eq(ventaLinea.ventaId, pedidoWeb.ventaId))
    .where(and(eq(pedidoWeb.estado, "pagado"), inArray(ventaLinea.skuId, [...skuIds])));
  return (chat?.n ?? 0) + (web?.n ?? 0);
}

/**
 * Marca `controla_serie` (4.6). Con stock, registra las series existentes: cada SKU y almacén con
 * tantas series como unidades (`SERIES_NO_CUADRAN`), sin tránsito ni pedidos pagados sin
 * despachar (`PRODUCTO_EN_MOVIMIENTO`). Las del almacén de garantía quedan `en_garantia`.
 */
export async function activarSerie(
  actor: Actor,
  entrada: DatosActivacionSerie,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<{ seriesCreadas: number }> {
  autorizar(actor, "series.activar", { ahora });
  const datos = esquemaActivacionSerie.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const p = await bloquearProducto(tx, datos.productoId);
    if (p.controlaSerie) {
      throw new ErrorDeNegocio("SERIE_YA_ACTIVA", "Este producto ya controla número de serie.");
    }
    if (p.pagaIcbper) {
      throw new ErrorDeNegocio("BOLSA_CON_SERIE", "Una bolsa plástica no lleva número de serie.");
    }
    if (datos.series.some((s) => !p.skuIds.includes(s.skuId))) {
      throw new ErrorDeNegocio("SKU_DE_OTRO_PRODUCTO", "Una serie es de un SKU de otro producto.");
    }
    const conStock = await existenciasDelProducto(tx, p.skuIds);
    // Las existencias se bloquean: nadie vende ni recibe el producto mientras se registra.
    await bloquearExistencias(
      tx,
      [...conStock, ...datos.series].map((e) => ({ almacenId: e.almacenId, skuId: e.skuId })),
    );
    const enTransito = conStock
      .filter((e) => e.tipo === "transito")
      .reduce((s, e) => s + e.cantidad, 0);
    const pendientes = await pedidosSinDespachar(tx, p.skuIds);
    const tipoDe = new Map(conStock.map((e) => [e.almacenId, e.tipo]));
    let creadas = 0;
    for (const skuId of p.skuIds) {
      const iniciales = validarActivacionSerie({
        existencias: conStock
          .filter((e) => e.skuId === skuId && e.tipo !== "transito")
          .map((e) => ({ almacenId: e.almacenId, cantidad: e.cantidad })),
        seriesPorAlmacen: datos.series
          .filter((s) => s.skuId === skuId)
          .map((s) => ({ almacenId: s.almacenId, series: s.series })),
        unidadesEnTransito: enTransito,
        pedidosSinDespachar: pendientes,
      });
      for (const s of iniciales) {
        await crearSerie(tx, {
          productoId: p.id,
          skuId,
          serie: s.serie,
          ubicacion: {
            estado: tipoDe.get(s.almacenId) === "garantia" ? "en_garantia" : "en_stock",
            almacenId: s.almacenId,
          },
          origen: "inicial",
          actorId: actor.id,
          fecha: ahora,
        });
        creadas++;
      }
    }
    await tx
      .update(producto)
      .set({ controlaSerie: true, updatedAt: ahora })
      .where(eq(producto.id, p.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "producto",
      entidadId: p.id,
      antes: { controlaSerie: false },
      despues: { controlaSerie: true, seriesRegistradas: creadas },
      ip,
    });
    return { seriesCreadas: creadas };
  });
}

/**
 * Deja de controlar la serie (4.6): con motivo, sin stock ni tránsito (`PRODUCTO_CON_STOCK`) y sin
 * casos de garantía abiertos (`GARANTIAS_ABIERTAS`). Las series quedan como historia.
 */
export async function desactivarSerie(
  actor: Actor,
  productoId: string,
  motivo: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  autorizar(actor, "series.activar", { ahora });
  const texto = z.string().max(300).parse(motivo);
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearProducto(tx, z.uuid().parse(productoId));
    if (!p.controlaSerie) {
      throw new ErrorDeNegocio("SERIE_NO_ACTIVA", "Este producto no controla número de serie.");
    }
    const conStock = await existenciasDelProducto(tx, p.skuIds);
    const [abiertos] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(garantiaCaso)
      .innerJoin(numeroSerie, eq(numeroSerie.id, garantiaCaso.numeroSerieId))
      .where(
        and(
          eq(numeroSerie.productoId, p.id),
          inArray(garantiaCaso.estado, ["recibido", "en_proveedor", "respondido"]),
        ),
      );
    validarDesactivacionSerie({
      unidadesEnStock: conStock
        .filter((e) => e.tipo !== "transito")
        .reduce((s, e) => s + e.cantidad, 0),
      unidadesEnTransito: conStock
        .filter((e) => e.tipo === "transito")
        .reduce((s, e) => s + e.cantidad, 0),
      casosAbiertos: abiertos?.n ?? 0,
      motivo: texto,
    });
    await tx
      .update(producto)
      .set({ controlaSerie: false, updatedAt: ahora })
      .where(eq(producto.id, p.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "producto",
      entidadId: p.id,
      antes: { controlaSerie: true },
      despues: { controlaSerie: false, motivo: texto.trim() },
      ip,
    });
  });
}

/**
 * Cuadre de series (4.2): por SKU y almacén, series `en_stock` (o `en_garantia` en el almacén de
 * garantía) = existencia + unidades por asignar de pedidos pagados. Devuelve lo que no cuadra.
 */
export async function descuadresDeSeries(
  tx: Ejecutor,
  productoId?: string,
): Promise<{ almacenId: string; skuId: string; diferencia: number }[]> {
  const filas = await tx.execute<{ almacen_id: string; sku_id: string; diferencia: number }>(sql`
    WITH series AS (
      SELECT ns.almacen_id, ns.sku_id, count(*)::int AS n
      FROM erp.numero_serie ns
      WHERE ns.estado IN ('en_stock', 'en_garantia')
        ${productoId ? sql`AND ns.producto_id = ${productoId}` : sql``}
      GROUP BY 1, 2
    ),
    stock AS (
      SELECT e.almacen_id, e.sku_id,
        e.cantidad + coalesce((
          SELECT sum(p.cantidad) FROM erp.venta_linea_serie_pendiente p
          JOIN erp.venta_linea vl ON vl.id = p.venta_linea_id
          WHERE p.almacen_id = e.almacen_id AND vl.sku_id = e.sku_id
        ), 0)::int AS n
      FROM erp.existencia e
      JOIN erp.sku s ON s.id = e.sku_id
      JOIN erp.producto pr ON pr.id = s.producto_id
      JOIN erp.almacen a ON a.id = e.almacen_id
      WHERE pr.controla_serie AND a.tipo <> 'transito'
        ${productoId ? sql`AND pr.id = ${productoId}` : sql``}
    )
    SELECT coalesce(st.almacen_id, se.almacen_id) AS almacen_id,
      coalesce(st.sku_id, se.sku_id) AS sku_id,
      coalesce(se.n, 0) - coalesce(st.n, 0) AS diferencia
    FROM stock st
    FULL JOIN series se ON se.almacen_id = st.almacen_id AND se.sku_id = st.sku_id
    WHERE coalesce(se.n, 0) <> coalesce(st.n, 0)
  `);
  return filas.map((f) => ({
    almacenId: f.almacen_id,
    skuId: f.sku_id,
    diferencia: Number(f.diferencia),
  }));
}

export interface ExistenciaParaSeries {
  skuId: string;
  codigoSku: string;
  talla: string | null;
  color: string | null;
  almacenId: string;
  almacen: string;
  tipo: string;
  cantidad: number;
}

/**
 * Para la tarjeta «Número de serie» del producto (10.5e): si lo controla y, para el admin, lo que
 * hay que registrar al activarlo (cada SKU y almacén con stock) o el descuadre si ya está activo.
 */
export async function estadoSerieDeProducto(actor: Actor, productoId: string) {
  autorizar(actor, "catalogo.ver");
  const id = z.uuid().parse(productoId);
  const db = obtenerDb();
  const [p] = await db
    .select({ controlaSerie: producto.controlaSerie, pagaIcbper: producto.pagaIcbper })
    .from(producto)
    .where(eq(producto.id, id));
  if (!p) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
  if (!puedeEnAlgunLocal(actor, "series.activar"))
    return { ...p, existencias: [] as ExistenciaParaSeries[], descuadres: 0 };
  const existencias: ExistenciaParaSeries[] = await db
    .select({
      skuId: sku.id,
      codigoSku: sku.codigoSku,
      talla: talla.nombre,
      color: color.nombre,
      almacenId: almacen.id,
      almacen: almacen.nombre,
      tipo: almacen.tipo,
      cantidad: existencia.cantidad,
    })
    .from(existencia)
    .innerJoin(sku, eq(sku.id, existencia.skuId))
    .innerJoin(almacen, eq(almacen.id, existencia.almacenId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(and(eq(sku.productoId, id), gt(existencia.cantidad, 0)))
    .orderBy(asc(sku.codigoSku), asc(almacen.nombre));
  const descuadres = p.controlaSerie ? (await descuadresDeSeries(db, id)).length : 0;
  return { ...p, existencias, descuadres };
}
