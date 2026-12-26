import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

// Un worktree en paralelo define PORT en su .env (ADR 0012); el checkout principal usa 3000.
try {
  process.loadEnvFile(path.resolve(import.meta.dirname, "../../.env"));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
// Las e2e levantan su propio build de producción 100 puertos más arriba (ADR 0014): 3100 en el
// checkout principal y 310<n> en el worktree n. Así no chocan con un `pnpm dev` encendido.
const puerto = Number(process.env.PORT ?? 3000) + 100;
const url = `http://localhost:${puerto}`;

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/preparar.ts",
  // En desarrollo Next compila cada ruta la primera vez que se pide: con 5 s no alcanza.
  expect: { timeout: 10_000 },
  // Algunas pruebas recorren un flujo completo (crear, editar, desactivar): 30 s no alcanza.
  timeout: 60_000,
  fullyParallel: true,
  // El servidor de desarrollo (y Windows) no aguanta muchas pruebas a la vez sin volverse lento.
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  // En la CI, anotaciones en el PR y un reporte HTML que el job sube si algo falla.
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: url,
    locale: "es-PE",
    timezoneId: "America/Lima",
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    name: "ERP",
    // Build de producción, con la CSP y las cookies de producción (ADR 0014). Turbo reutiliza el
    // build si el código no cambió, así que nunca se prueba uno viejo.
    command: `pnpm -w exec turbo run build --filter=@aspire/erp --output-logs=errors-only && pnpm exec next start --port ${puerto}`,
    // El cobro intenta emitir al momento (facturacion.md, sección 12): en las e2e, contra el doble
    // en memoria, nunca contra Nubefact aunque el `.env` tenga la cuenta demo.
    env: {
      BETTER_AUTH_URL: url,
      NUBEFACT_MODO: "falso",
      ASPIRE_PERMITIR_FALSO: "1",
      FACTURACION_DESDE: "2026-01-01",
      // Encendida: entre locales, ninguna transferencia sale sin su guía (facturacion.md, 13.4).
      GUIA_REMISION_DESDE: "2026-01-01",
      // Las fotos de prueba van a la carpeta local (`.fotos` o FOTOS_CARPETA), nunca a R2.
      FOTOS_ALMACEN: "carpeta",
    },
    url,
    // Nunca uno ya encendido: sería otra rama, `next dev` o un límite por IP gastado.
    reuseExistingServer: false,
    // Incluye el build cuando el código cambió.
    timeout: 600_000,
    stdout: "pipe",
  },
});
