import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { leerUrlBaseDatos } from "./config";
import * as schema from "./schema";

export type BaseDatos = PostgresJsDatabase<typeof schema>;

// En desarrollo Next.js recarga módulos: la conexión se guarda en globalThis para no abrir pools de más.
const global = globalThis as typeof globalThis & {
  __aspireDb?: BaseDatos;
  __aspireSql?: postgres.Sql;
};

/** Devuelve la conexión compartida a PostgreSQL (se crea la primera vez que se pide). */
export function obtenerDb(): BaseDatos {
  if (!global.__aspireDb) {
    global.__aspireSql = postgres(leerUrlBaseDatos(), { max: 10 });
    global.__aspireDb = drizzle(global.__aspireSql, { schema });
  }
  return global.__aspireDb;
}

/** Cierra la conexión compartida. Para scripts (seed, comandos); la app no lo necesita. */
export async function cerrarDb(): Promise<void> {
  await global.__aspireSql?.end();
  global.__aspireSql = undefined;
  global.__aspireDb = undefined;
}

/** Lanza un error si la base de datos no responde. */
export async function pingBaseDatos(): Promise<void> {
  await obtenerDb().execute(sql`select 1`);
}
