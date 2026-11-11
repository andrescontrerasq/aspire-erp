import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { leerUrlBaseDatos } from "./config";
import * as schema from "./schema";

export type BaseDatos = PostgresJsDatabase<typeof schema>;

// En desarrollo Next.js recarga módulos: la conexión se guarda en globalThis para no abrir pools de más.
const global = globalThis as typeof globalThis & { __aspireDb?: BaseDatos };

/** Devuelve la conexión compartida a PostgreSQL (se crea la primera vez que se pide). */
export function obtenerDb(): BaseDatos {
  global.__aspireDb ??= drizzle(postgres(leerUrlBaseDatos(), { max: 10 }), { schema });
  return global.__aspireDb;
}

/** Lanza un error si la base de datos no responde. */
export async function pingBaseDatos(): Promise<void> {
  await obtenerDb().execute(sql`select 1`);
}
