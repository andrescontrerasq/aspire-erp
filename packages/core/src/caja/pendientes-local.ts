import { caja, turnoCaja } from "@aspire/db/schema";
import { and, count, eq } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

/** Turnos de caja abiertos en este local (recojo-tienda.md, sección 8). */
export async function turnosAbiertosDeLocal(db: Ejecutor, localId: string): Promise<number> {
  const [fila] = await db
    .select({ total: count() })
    .from(turnoCaja)
    .innerJoin(caja, eq(caja.id, turnoCaja.cajaId))
    .where(and(eq(caja.localId, localId), eq(turnoCaja.estado, "abierto")));
  return fila?.total ?? 0;
}
