import { pedidoPersonalizacion } from "@aspire/db/schema";
import { and, count, eq, inArray } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

/** Pedidos de personalización de este local sin entregar ni cerrar (recojo-tienda.md, sección 8). */
export async function personalizacionesPendientesDeLocal(
  db: Ejecutor,
  localId: string,
): Promise<number> {
  const [fila] = await db
    .select({ total: count() })
    .from(pedidoPersonalizacion)
    .where(
      and(
        eq(pedidoPersonalizacion.localId, localId),
        inArray(pedidoPersonalizacion.estado, ["registrado", "en_taller", "listo"]),
      ),
    );
  return fila?.total ?? 0;
}
