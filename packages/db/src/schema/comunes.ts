import { sql } from "drizzle-orm";
import { pgSchema, timestamp, uuid } from "drizzle-orm/pg-core";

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

/** Arma `col IN ('a', 'b')` para un CHECK a partir de una lista cerrada de valores. */
export function enLista(columna: string, valores: readonly string[]) {
  const lista = valores.map((v) => `'${v.replaceAll("'", "''")}'`).join(", ");
  return sql.raw(`${columna} IN (${lista})`);
}
