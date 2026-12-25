import { reservaStock } from "@aspire/db/schema";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { Tx } from "../catalogo/productos";
import { leerApartadoPorGuias } from "../facturacion/guia-transferencia";

/**
 * Unidades apartadas por almacén y SKU: reservas activas (no vencidas) y guías de remisión vivas
 * de transferencias que aún no salen (facturacion.md, 13.5). Clave: `almacenId:skuId`. Una reserva
 * con `vence_en` pasado ya no aparta nada (E5b). `exceptoTransferenciaId`: la que se está enviando
 * no choca con lo que apartó su propia guía.
 */
export async function reservasActivasPorAlmacenSku(
  tx: Tx,
  skuIds: readonly string[],
  ahora: Date,
  opciones: { exceptoTransferenciaId?: string | undefined } = {},
): Promise<Map<string, number>> {
  const mapa = await leerApartadoPorGuias(tx, skuIds, opciones.exceptoTransferenciaId);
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
  for (const f of filas) {
    const clave = `${f.almacenId}:${f.skuId}`;
    mapa.set(clave, (mapa.get(clave) ?? 0) + f.cantidad);
  }
  return mapa;
}

const SIN_VENCIMIENTO = new Date("9999-12-31T00:00:00Z");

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
 * Lo apartado por una guía de remisión viva va como una reserva que no vence.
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
  const porGuias = [...(await leerApartadoPorGuias(tx, skuIds))].map(([clave, cantidad]) => {
    const [almacenId = "", skuId = ""] = clave.split(":");
    return { almacenId, skuId, cantidad, venceEn: SIN_VENCIMIENTO };
  });
  return [...filas, ...porGuias].map((f) => ({ ...f, estado: "activa" as const }));
}
