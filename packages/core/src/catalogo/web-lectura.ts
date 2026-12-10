import { producto, productoFoto, sku } from "@aspire/db/schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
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

/**
 * Las fotos vigentes que viajan en el evento `producto` (13.6): solo de colores con al menos un
 * SKU activo (o del producto sin color, si tiene un SKU activo sin color).
 */
export async function fotosPrincipalesWeb(
  tx: Tx,
  productoId: string,
): Promise<{ color_id: string | null; id: string; hash: string; ancho: number; alto: number }[]> {
  const filas = await tx
    .select({
      colorId: productoFoto.colorId,
      id: productoFoto.id,
      hash: productoFoto.hash,
      ancho: productoFoto.ancho,
      alto: productoFoto.alto,
    })
    .from(productoFoto)
    .where(
      and(
        eq(productoFoto.productoId, productoId),
        isNull(productoFoto.reemplazadaEn),
        sql`exists (
          select 1 from ${sku} s
          where s.producto_id = ${productoFoto.productoId}
            and s.color_id is not distinct from ${productoFoto.colorId}
            and s.activo
        )`,
      ),
    )
    .orderBy(asc(productoFoto.createdAt));
  return filas.map((f) => ({
    color_id: f.colorId,
    id: f.id,
    hash: f.hash,
    ancho: f.ancho,
    alto: f.alto,
  }));
}
