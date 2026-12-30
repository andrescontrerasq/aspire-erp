// Corre antes de cada archivo de pruebas (`setupFiles` de Vitest en db, core, worker y api). Las de
// integración escriben en la base del .env: si alguna de sus URL apunta a la de producción, el
// archivo falla antes de su primera prueba (ADR 0023). Las unitarias no abren conexión.
import { expect } from "vitest";
import { exigirUrlDePruebas } from "../entorno-base";

if (expect.getState().testPath?.includes(".integracion.test.")) {
  try {
    process.loadEnvFile("../../.env");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const { DATABASE_URL, MIGRATION_DATABASE_URL, API_DATABASE_URL } = process.env;
  for (const url of [DATABASE_URL, MIGRATION_DATABASE_URL, API_DATABASE_URL]) {
    if (url) await exigirUrlDePruebas(url, "Las pruebas de integración");
  }
}
