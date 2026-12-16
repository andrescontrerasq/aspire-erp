import { check, index, inet, jsonb, text, uuid } from "drizzle-orm/pg-core";
import { auditoriaSchema, enLista, idPrimario, marcaTiempo } from "./comunes";
import { usuario } from "./usuarios";

// docs/modelo-datos.md, sección 11. Nunca guarda contraseñas, PIN, hashes ni tokens.

export const ACCIONES_AUDITORIA = [
  "crear",
  "modificar",
  "desactivar",
  "reactivar",
  "aprobar",
  "anular",
  "ingresar",
  "salir",
  "ingreso_fallido",
  "bloquear",
  "liberar",
  "rechazar",
  "cerrar",
  "reservar",
  "confirmar_pago",
  "reabrir",
  "despachar",
  "cancelar",
  // Unir dos fichas de cliente duplicadas (clientes.md, F19; migración 0050).
  "fusionar",
  // Cancelación de datos del titular (clientes.md, C12; migración 0053).
  "anonimizar",
] as const;

export const registroAuditoria = auditoriaSchema.table(
  "registro",
  {
    id: idPrimario(),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
    /** Nulo cuando no hay usuario identificado (por ejemplo, un login con usuario inexistente). */
    usuarioId: uuid("usuario_id").references(() => usuario.id),
    accion: text("accion", { enum: ACCIONES_AUDITORIA }).notNull(),
    entidad: text("entidad").notNull(),
    entidadId: uuid("entidad_id"),
    antes: jsonb("antes"),
    despues: jsonb("despues"),
    ip: inet("ip"),
  },
  (t) => [
    check("registro_accion_valida", enLista("accion", ACCIONES_AUDITORIA)),
    index("registro_entidad_idx").on(t.entidad, t.entidadId),
    index("registro_fecha_idx").on(t.fecha),
    index("registro_usuario_idx").on(t.usuarioId),
  ],
);
