import { almacen, pedidoWeb } from "@aspire/db/schema";
import { and, eq, gt, or, sql } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

/**
 * Pedidos web que salen de este local o se recogen en él: pagados sin entregar y
 * esperando pago con la reserva vigente (recojo-tienda.md, sección 8).
 */
export async function pedidosWebPendientesDeLocal(
  db: Ejecutor,
  localId: string,
  ahora: Date,
): Promise<{ pagados: number; esperandoPago: number }> {
  const [fila] = await db
    .select({
      pagados: sql<number>`(count(*) FILTER (WHERE ${pedidoWeb.estado} = 'pagado'))::int`,
      esperandoPago: sql<number>`(count(*) FILTER (WHERE ${pedidoWeb.estado} = 'esperando_pago'))::int`,
    })
    .from(pedidoWeb)
    .innerJoin(almacen, eq(almacen.id, pedidoWeb.almacenOrigenId))
    .where(
      and(
        or(eq(almacen.localId, localId), eq(pedidoWeb.localRecojoId, localId)),
        or(
          eq(pedidoWeb.estado, "pagado"),
          and(eq(pedidoWeb.estado, "esperando_pago"), gt(pedidoWeb.venceEn, ahora)),
        ),
      ),
    );
  return fila ?? { pagados: 0, esperandoPago: 0 };
}
