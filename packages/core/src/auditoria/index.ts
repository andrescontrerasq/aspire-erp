import type { BaseDatos } from "@aspire/db";
import { registroAuditoria } from "@aspire/db/schema";
import { limpiarDatosSensibles } from "./limpiar";

export { limpiarDatosSensibles, normalizarIp } from "./limpiar";

export type AccionAuditoria = (typeof registroAuditoria.$inferInsert)["accion"];

/** Conexión o transacción: la auditoría se escribe en la misma transacción que el cambio. */
export type Ejecutor = Pick<BaseDatos, "insert" | "select" | "update" | "delete" | "execute">;

export interface EntradaAuditoria {
  usuarioId: string | null;
  accion: AccionAuditoria;
  entidad: string;
  entidadId?: string | null;
  antes?: unknown;
  despues?: unknown;
  ip?: string | null;
}

export async function registrarAuditoria(db: Ejecutor, entrada: EntradaAuditoria): Promise<void> {
  await db.insert(registroAuditoria).values({
    usuarioId: entrada.usuarioId,
    accion: entrada.accion,
    entidad: entrada.entidad,
    entidadId: entrada.entidadId ?? null,
    antes: entrada.antes === undefined ? null : limpiarDatosSensibles(entrada.antes),
    despues: entrada.despues === undefined ? null : limpiarDatosSensibles(entrada.despues),
    ip: entrada.ip ?? null,
  });
}
export {
  ENTIDADES_AUDITADAS,
  esquemaFiltrosAuditoria,
  listarAuditoria,
  listarUsuariosAuditables,
  rangoLima,
  type FiltrosAuditoria,
  type FilaAuditoria,
} from "./consulta";
