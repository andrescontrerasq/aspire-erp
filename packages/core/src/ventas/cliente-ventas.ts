import { venta } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

/** Si el cliente tiene al menos una venta (el módulo de clientes no toca la tabla de ventas). */
export async function clienteTieneVentas(db: Ejecutor, clienteId: string): Promise<boolean> {
  const [fila] = await db
    .select({ id: venta.id })
    .from(venta)
    .where(eq(venta.clienteId, clienteId))
    .limit(1);
  return fila !== undefined;
}
