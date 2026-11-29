import { z } from "zod";

const urlPostgres = z.url({ protocol: /^postgres(ql)?$/ });

/** Lee y valida la URL de la app (rol aspire_app) desde las variables de entorno. */
export function leerUrlBaseDatos(env: NodeJS.ProcessEnv = process.env): string {
  const resultado = z.object({ DATABASE_URL: urlPostgres }).safeParse(env);
  if (!resultado.success) {
    // No se incluye el valor recibido: puede contener la contraseña.
    throw new Error(
      "DATABASE_URL falta o no es una URL postgres:// válida. Copia .env.example a .env en la raíz.",
    );
  }
  return resultado.data.DATABASE_URL;
}

/**
 * Lee y valida la URL de la API de la tienda (rol aspire_api, solo lectura; ADR 0017). El proceso de
 * `apps/api` la usa como su conexión; nunca cae en `DATABASE_URL`, que es la del rol de la app.
 */
export function leerUrlApi(env: NodeJS.ProcessEnv = process.env): string {
  const resultado = z.object({ API_DATABASE_URL: urlPostgres }).safeParse(env);
  if (!resultado.success) {
    throw new Error(
      "API_DATABASE_URL falta o no es una URL postgres:// válida (rol aspire_api, ADR 0017). Mira .env.example.",
    );
  }
  return resultado.data.API_DATABASE_URL;
}

/** Lee y valida la URL del migrador (rol aspire_migrator). Solo la usan las migraciones. */
export function leerUrlMigraciones(env: NodeJS.ProcessEnv = process.env): string {
  const resultado = z.object({ MIGRATION_DATABASE_URL: urlPostgres }).safeParse(env);
  if (!resultado.success) {
    throw new Error(
      "MIGRATION_DATABASE_URL falta o no es una URL postgres:// válida (rol aspire_migrator, ADR 0017). Mira .env.example.",
    );
  }
  return resultado.data.MIGRATION_DATABASE_URL;
}
