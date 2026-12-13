// Lo que la reposición de inventario lee de compras (docs/modulos/inventario.md, sección 16.2 y
// 16.3): lo pendiente de recibir en órdenes y la última compra recibida por SKU. Funciones públicas
// del módulo para que inventario no toque sus tablas; quien llama ya autorizó.
import type { BaseDatos } from "@aspire/db";
import {
  ordenCompra,
  ordenCompraLinea,
  proveedor,
  recepcion,
  recepcionLinea,
} from "@aspire/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

type Lector = Pick<BaseDatos, "select" | "selectDistinctOn">;

/** Órdenes cuyo saldo cuenta como «en camino» (16.11, punto 6). */
const ESTADOS_EN_CAMINO = ["emitida", "recibida_parcial"] as const;

/**
 * Unidades pedidas y aún no recibidas en órdenes `emitida` o `recibida_parcial`, por almacén de
 * destino y SKU. Clave: `almacenId:skuId`.
 */
export async function pendienteDeRecibirPorAlmacenSku(
  db: Lector,
  skuIds: readonly string[],
): Promise<Map<string, number>> {
  const mapa = new Map<string, number>();
  if (skuIds.length === 0) return mapa;
  const filas = await db
    .select({
      almacenId: ordenCompra.almacenDestinoId,
      skuId: ordenCompraLinea.skuId,
      pendiente: sql<number>`sum(greatest(${ordenCompraLinea.cantidad} - ${ordenCompraLinea.cantidadRecibida}, 0))::int`,
    })
    .from(ordenCompraLinea)
    .innerJoin(ordenCompra, eq(ordenCompra.id, ordenCompraLinea.ordenCompraId))
    .where(
      and(
        inArray(ordenCompraLinea.skuId, [...skuIds]),
        inArray(ordenCompra.estado, [...ESTADOS_EN_CAMINO]),
      ),
    )
    .groupBy(ordenCompra.almacenDestinoId, ordenCompraLinea.skuId);
  for (const f of filas) if (f.pendiente > 0) mapa.set(`${f.almacenId}:${f.skuId}`, f.pendiente);
  return mapa;
}

export interface UltimaCompraRecibida {
  proveedorId: string;
  /** Razón social del proveedor. */
  proveedor: string;
  /** Valor unitario sin IGV de esa compra (6 decimales). */
  costo: string;
  fecha: Date;
}

/**
 * La última compra que entró al stock de cada SKU, en cualquier almacén: proveedor y valor
 * unitario sin IGV. Un SKU nunca comprado no aparece.
 */
export async function ultimaCompraRecibidaPorSku(
  db: Lector,
  skuIds: readonly string[],
): Promise<Map<string, UltimaCompraRecibida>> {
  const mapa = new Map<string, UltimaCompraRecibida>();
  if (skuIds.length === 0) return mapa;
  // DISTINCT ON se queda con la primera fila de cada SKU: la que entró al stock más tarde.
  const filas = await db
    .selectDistinctOn([recepcionLinea.skuId], {
      skuId: recepcionLinea.skuId,
      proveedorId: recepcion.proveedorId,
      proveedor: proveedor.razonSocial,
      costo: recepcionLinea.valorUnitario,
      fecha: recepcion.ingresadaEn,
    })
    .from(recepcionLinea)
    .innerJoin(recepcion, eq(recepcion.id, recepcionLinea.recepcionId))
    .innerJoin(proveedor, eq(proveedor.id, recepcion.proveedorId))
    .where(and(inArray(recepcionLinea.skuId, [...skuIds]), eq(recepcion.estado, "liberada")))
    .orderBy(recepcionLinea.skuId, desc(recepcion.ingresadaEn), desc(recepcionLinea.id));
  for (const f of filas) {
    if (f.fecha === null) continue;
    mapa.set(f.skuId, {
      proveedorId: f.proveedorId,
      proveedor: f.proveedor,
      costo: f.costo,
      fecha: f.fecha,
    });
  }
  return mapa;
}
