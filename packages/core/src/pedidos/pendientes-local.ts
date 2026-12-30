import { almacen, pedidoMensaje } from "@aspire/db/schema";
import { and, eq, gt, or, sql } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

/**
 * Pedidos por mensaje que salen de este local o se recogen en él: pagados sin entregar y
 * esperando pago con la reserva vigente (recojo-tienda.md, sección 8).
 */
export async function pedidosPendientesDeLocal(
  db: Ejecutor,
  localId: string,
  ahora: Date,
): Promise<{ pagados: number; esperandoPago: number }> {
  const [fila] = await db
    .select({
      pagados: sql<number>`(count(*) FILTER (WHERE ${pedidoMensaje.estado} = 'pagado'))::int`,
      esperandoPago: sql<number>`(count(*) FILTER (WHERE ${pedidoMensaje.estado} = 'esperando_pago'))::int`,
    })
    .from(pedidoMensaje)
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .where(
      and(
        or(eq(almacen.localId, localId), eq(pedidoMensaje.localRecojoId, localId)),
        or(
          eq(pedidoMensaje.estado, "pagado"),
          and(eq(pedidoMensaje.estado, "esperando_pago"), gt(pedidoMensaje.venceEn, ahora)),
        ),
      ),
    );
  return fila ?? { pagados: 0, esperandoPago: 0 };
}
