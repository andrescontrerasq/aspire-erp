// Qué locales venden y entregan los pedidos web (docs/modulos/recojo-tienda.md). Se lee con el rol
// `aspire_api`: solo las columnas que otorgan las migraciones 0027 y 0060.
import { obtenerDb } from "@aspire/db";
import { almacen, local } from "@aspire/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Tx } from "../catalogo/productos";
import type { TiendaDeRecojo } from "./origen";

export interface LocalDeRecojo {
  id: string;
  nombre: string;
  direccion: string;
  ubigeo: string;
  /** Texto libre; `null` si la tienda no lo tiene guardado. */
  horario: string | null;
}

/** Solo una tienda física activa admite recojo: ni el central ni un local virtual. */
const admiteRecojo = and(eq(local.tipo, "tienda"), eq(local.activo, true));

/**
 * Los almacenes cuyo stock vende la web (tienda.md 4.6): los normales del central y de las
 * tiendas, solo de locales activos. Ni el de tránsito ni un local virtual. La consulta une
 * `almacen` con su `local`.
 */
export const vendeEnWeb = and(
  eq(almacen.tipo, "normal"),
  inArray(local.tipo, ["almacen", "tienda"]),
  eq(local.activo, true),
);

/** Lo que responde `GET /v1/locales`, por código de local. */
export async function localesDeRecojo(): Promise<LocalDeRecojo[]> {
  return obtenerDb()
    .select({
      id: local.id,
      nombre: local.nombre,
      direccion: local.direccion,
      ubigeo: local.ubigeo,
      horario: local.horarioAtencion,
    })
    .from(local)
    .where(admiteRecojo)
    .orderBy(asc(local.codigo));
}

/** Las mismas tiendas con su almacén normal, de donde sale el pedido que se recoge. */
export async function tiendasDeRecojo(tx: Tx): Promise<TiendaDeRecojo[]> {
  return tx
    .select({ localId: local.id, almacenId: almacen.id })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(and(admiteRecojo, eq(almacen.tipo, "normal")))
    .orderBy(asc(local.codigo));
}
