// El almacén de garantía de un local (docs/modulos/garantias.md 6.4): uno por local. La migración
// 0058 lo crea para las tiendas que ya existían; si falta, se crea al primer uso, como el de
// personalización.
import { almacen } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { exigir } from "../errores";
import type { Tx } from "../inventario/servicio-kardex";

export async function almacenGarantia(tx: Tx, localId: string, actorId: string): Promise<string> {
  await tx
    .insert(almacen)
    .values({ localId, nombre: "Garantía", tipo: "garantia", createdBy: actorId })
    .onConflictDoNothing();
  const [fila] = await tx
    .select({ id: almacen.id })
    .from(almacen)
    .where(and(eq(almacen.localId, localId), eq(almacen.tipo, "garantia")));
  return exigir(fila, "No se pudo crear el almacén de garantía.").id;
}
