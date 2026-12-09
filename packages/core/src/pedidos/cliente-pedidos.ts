import { pedidoMensaje } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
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
