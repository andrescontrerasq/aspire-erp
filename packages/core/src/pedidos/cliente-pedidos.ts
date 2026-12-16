import { pedidoMensaje } from "@aspire/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

/** Si el cliente tiene al menos un pedido por mensaje (clientes no toca la tabla de pedidos). */
export async function clienteTienePedidos(db: Ejecutor, clienteId: string): Promise<boolean> {
  const [fila] = await db
    .select({ id: pedidoMensaje.id })
    .from(pedidoMensaje)
    .where(eq(pedidoMensaje.clienteId, clienteId))
    .limit(1);
  return fila !== undefined;
}

/**
 * Pedidos por mensaje sin cerrar de estas fichas (nuevo, esperando pago o pagado sin entregar):
 * bloquean la fusión (clientes.md, F6). Devuelve el número y el estado, para el mensaje.
 */
export async function pedidosAbiertosDeClientes(
  db: Ejecutor,
  clienteIds: readonly string[],
): Promise<{ numero: string; estado: string }[]> {
  if (clienteIds.length === 0) return [];
  return db
    .select({ numero: pedidoMensaje.numero, estado: pedidoMensaje.estado })
    .from(pedidoMensaje)
    .where(
      and(
        inArray(pedidoMensaje.clienteId, [...clienteIds]),
        inArray(pedidoMensaje.estado, ["nuevo", "esperando_pago", "pagado"]),
      ),
    )
    .orderBy(pedidoMensaje.numero);
}
