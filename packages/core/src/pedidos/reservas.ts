import { reservaStock } from "@aspire/db/schema";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { Tx } from "../catalogo/productos";

/**
 * Unidades apartadas por reservas activas (no vencidas), por almacén y SKU. Clave:
 * `almacenId:skuId`. Una reserva con `vence_en` pasado ya no aparta nada (E5b).
 */
export async function reservasActivasPorAlmacenSku(
  tx: Tx,
  skuIds: readonly string[],
  ahora: Date,
): Promise<Map<string, number>> {
  const mapa = new Map<string, number>();
  if (skuIds.length === 0) return mapa;
  const filas = await tx
    .select({
      almacenId: reservaStock.almacenId,
      skuId: reservaStock.skuId,
      cantidad: sql<number>`sum(${reservaStock.cantidad})::int`,
    })
    .from(reservaStock)
    .where(
      and(
        inArray(reservaStock.skuId, [...skuIds]),
        eq(reservaStock.estado, "activa"),
        gt(reservaStock.venceEn, ahora),
      ),
    )
    .groupBy(reservaStock.almacenId, reservaStock.skuId);
  for (const f of filas) mapa.set(`${f.almacenId}:${f.skuId}`, f.cantidad);
  return mapa;
}

export interface ReservaEnAlmacen {
  almacenId: string;
  skuId: string;
  cantidad: number;
  estado: "activa";
  venceEn: Date;
}

/**
 * Reservas en estado `activa` de los SKU, vencidas o no: quien las usa aplica `disponibleDeSku`,
 * que descuenta solo las que aún no vencen (la tarea que las marca puede no haber corrido).
 * Para la reposición de inventario (inventario.md, sección 16.2).
 */
export async function reservasEnEstadoActiva(
  tx: Tx,
  skuIds: readonly string[],
): Promise<ReservaEnAlmacen[]> {
  if (skuIds.length === 0) return [];
  const filas = await tx
    .select({
      almacenId: reservaStock.almacenId,
      skuId: reservaStock.skuId,
      cantidad: reservaStock.cantidad,
      venceEn: reservaStock.venceEn,
    })
    .from(reservaStock)
    .where(and(inArray(reservaStock.skuId, [...skuIds]), eq(reservaStock.estado, "activa")));
  return filas.map((f) => ({ ...f, estado: "activa" as const }));
}
