import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

// Un worktree en paralelo define PORT en su .env (ADR 0012); el checkout principal usa 3000.
try {
  process.loadEnvFile(path.resolve(import.meta.dirname, "../../.env"));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
const puerto = Number(process.env.PORT ?? 3000);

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
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${puerto}`,
    locale: "es-PE",
    timezoneId: "America/Lima",
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm dev",
    // `next dev` toma el puerto de PORT.
    env: { PORT: String(puerto) },
    url: `http://localhost:${puerto}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
