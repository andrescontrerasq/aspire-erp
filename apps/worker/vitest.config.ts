import { defineConfig } from "vitest/config";

// Las pruebas de integración no corren contra una base de producción (ADR 0023).
export default defineConfig({
  test: { setupFiles: ["../../packages/db/src/pruebas/proteger-base.ts"] },
});
