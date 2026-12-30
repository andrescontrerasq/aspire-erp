import { sql } from "drizzle-orm";
import postgres from "postgres";
import { obtenerDb } from "./client";

/**
 * La marca de «base de producción» (ADR 0023): un parámetro propio guardado en la base con
 * `ALTER DATABASE … SET`. La pone `pnpm db:roles` con ENTORNO_BASE=production, que en el servidor
 * fija el Compose. Vive en la base y no en el equipo: protege también cuando el `.env` de una
 * laptop apunta por error a producción, donde NODE_ENV no dice nada.
 */
export const PARAMETRO_ENTORNO = "aspire.entorno";
export const ENTORNO_PRODUCCION = "production";

/** Error si la marca leída de la base es la de producción. Una base sin marca es de desarrollo. */
export function rechazarSiEsProduccion(marca: string | null | undefined, que: string): void {
  if (marca === ENTORNO_PRODUCCION) {
    throw new Error(
      `${que}: no se usa en producción. La base está marcada como de producción; revisa a cuál apunta tu .env.`,
    );
  }
}

/**
 * Para lo que crea datos de prueba (seeds demo, ayudas de las pruebas): error en producción, por
 * NODE_ENV o por la marca de la base a la que apunta DATABASE_URL. Se llama antes de escribir.
 */
export async function exigirBaseDePruebas(que: string): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error(`${que}: no se usa en producción.`);
  const [fila] = await obtenerDb().execute<{ marca: string | null }>(
    sql`select current_setting(${PARAMETRO_ENTORNO}, true) as marca`,
  );
  rechazarSiEsProduccion(fila?.marca, que);
}

/** Igual, con una URL suelta: las pruebas de integración usan varias conexiones. */
export async function exigirUrlDePruebas(url: string, que: string): Promise<void> {
  const conexion = postgres(url, { max: 1 });
  try {
    const [fila] = await conexion<{ marca: string | null }[]>`
      select current_setting(${PARAMETRO_ENTORNO}, true) as marca`;
    rechazarSiEsProduccion(fila?.marca, que);
  } finally {
    await conexion.end();
  }
}
