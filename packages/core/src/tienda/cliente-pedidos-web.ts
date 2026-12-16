import { pedidoWeb } from "@aspire/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

// Lo que el módulo de clientes necesita de los pedidos web para unir dos fichas (clientes.md,
// sección 13): clientes no toca la tabla de pedidos web.

/** Pedidos web sin cerrar de estas fichas (esperando pago o pagados sin entregar; F6). */
export async function pedidosWebAbiertosDeClientes(
  db: Ejecutor,
  clienteIds: readonly string[],
): Promise<{ numero: string; estado: string }[]> {
  if (clienteIds.length === 0) return [];
  return db
    .select({ numero: pedidoWeb.numero, estado: pedidoWeb.estado })
    .from(pedidoWeb)
    .where(
      and(
        inArray(pedidoWeb.clienteId, [...clienteIds]),
        inArray(pedidoWeb.estado, ["esperando_pago", "pagado"]),
      ),
    )
    .orderBy(pedidoWeb.numero);
}

/** F10: los pedidos web de la ficha absorbida pasan a la que queda. Devuelve los ids movidos. */
export async function moverPedidosWebDeCliente(
  tx: Ejecutor,
  origenId: string,
  destinoId: string,
): Promise<string[]> {
  const filas = await tx
    .update(pedidoWeb)
    .set({ clienteId: destinoId })
    .where(eq(pedidoWeb.clienteId, origenId))
    .returning({ id: pedidoWeb.id });
  return filas.map((f) => f.id).sort();
}
