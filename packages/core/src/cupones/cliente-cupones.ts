import { cuponUso } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

/**
 * F10: los usos de cupón de la ficha absorbida pasan a la que queda (clientes no toca la tabla
 * de cupones). El documento de cada uso no cambia: es el que se dio al usarlo. Devuelve los ids.
 */
export async function moverUsosDeCuponDeCliente(
  tx: Ejecutor,
  origenId: string,
  destinoId: string,
): Promise<string[]> {
  const filas = await tx
    .update(cuponUso)
    .set({ clienteId: destinoId })
    .where(eq(cuponUso.clienteId, origenId))
    .returning({ id: cuponUso.id });
  return filas.map((f) => f.id).sort();
}
