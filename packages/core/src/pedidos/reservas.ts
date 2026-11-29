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
