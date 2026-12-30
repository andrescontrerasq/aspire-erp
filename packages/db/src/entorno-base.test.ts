import { afterEach, describe, expect, it, vi } from "vitest";
import { exigirBaseDePruebas, rechazarSiEsProduccion } from "./entorno-base";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("marca de base de producción (ADR 0023)", () => {
  it("rechaza la base marcada y dice qué se intentó", () => {
    expect(() => {
      rechazarSiEsProduccion("production", "pnpm db:seed:demo");
    }).toThrow(/^pnpm db:seed:demo: no se usa en producción/);
  });

  it("una base sin marca es de desarrollo", () => {
    for (const marca of [null, undefined, "", "development"]) {
      expect(() => {
        rechazarSiEsProduccion(marca, "x");
      }).not.toThrow();
    }
  });

  it("con NODE_ENV=production se niega sin conectarse", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "");
    await expect(exigirBaseDePruebas("x")).rejects.toThrow("x: no se usa en producción.");
  });
});
