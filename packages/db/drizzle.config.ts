import { defineConfig } from "drizzle-kit";
import { leerUrlBaseDatos } from "./src/config";

cargarEnvRaiz();

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dbCredentials: { url: leerUrlBaseDatos() },
  strict: true,
  verbose: true,
});

/** Carga el .env de la raíz del monorepo si existe; las variables ya definidas tienen prioridad. */
function cargarEnvRaiz(): void {
  try {
    process.loadEnvFile("../../.env");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
