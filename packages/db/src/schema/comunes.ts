import { sql } from "drizzle-orm";
import { numeric, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Esquema operativo del ERP. */
export const erp = pgSchema("erp");

/** Registro de cambios: solo se inserta (un trigger rechaza UPDATE y DELETE). */
export const auditoriaSchema = pgSchema("auditoria");

/** Clave primaria UUID v7 (nativa en PostgreSQL 18): ordenada por tiempo. */
export const idPrimario = () =>
  uuid("id")
    .primaryKey()
    .default(sql`uuidv7()`);

export const marcaTiempo = (nombre: string) => timestamp(nombre, { withTimezone: true });

/** `created_at` y `updated_at` de las tablas operativas. */
export const tiempos = () => ({
  createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  updatedAt: marcaTiempo("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/** Costos y valores unitarios: `numeric(14,6)`. */
export const costo = (nombre: string) => numeric(nombre, { precision: 14, scale: 6 });

/** Montos: `numeric(14,2)`. */
export const dinero = (nombre: string) => numeric(nombre, { precision: 14, scale: 2 });

/** Número legible con prefijo y 6 dígitos (`AJ-000001`), tomado de su secuencia. */
export function numeroLegible(prefijo: string, secuencia: string) {
  return text("numero")
    .notNull()
    .unique()
    .default(sql.raw(`'${prefijo}-' || lpad(nextval('erp.${secuencia}')::text, 6, '0')`));
}

/** Arma `col IN ('a', 'b')` para un CHECK a partir de una lista cerrada de valores. */
export function enLista(columna: string, valores: readonly string[]) {
  const lista = valores.map((v) => `'${v.replaceAll("'", "''")}'`).join(", ");
  return sql.raw(`${columna} IN (${lista})`);
}

/**
 * Catálogo SUNAT 06: `0` sin documento, `1` DNI, `4` carné de extranjería, `6` RUC,
 * `7` pasaporte. Mismos valores que `TipoDocumentoIdentidad` en @aspire/core.
 */
export const TIPOS_DOCUMENTO_IDENTIDAD = ["0", "1", "4", "6", "7"] as const;
