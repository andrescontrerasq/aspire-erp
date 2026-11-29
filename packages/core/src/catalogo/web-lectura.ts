import { producto, sku } from "@aspire/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "./productos";

/**
 * De esos SKU, cuáles pertenecen a un producto publicado en la web (punto 2: la casilla «Publicar
 * en la web»). Es una sola consulta: así el kardex y los precios, que la llaman en cada cambio,
 * no pagan nada más cuando el producto no se publica.
 */
export async function skusPublicadosEnWeb(tx: Tx, skuIds: readonly string[]): Promise<Set<string>> {
  if (skuIds.length === 0) return new Set();
  const filas = await tx
    .select({ id: sku.id })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(and(inArray(sku.id, [...skuIds]), eq(producto.publicadoWeb, true)));
  return new Set(filas.map((f) => f.id));
}
