import { describe, expect, it } from "vitest";
import { leerFacturacionDesde, proveedorDesdeEntorno } from ".";

describe("proveedorDesdeEntorno", () => {
  it("con NUBEFACT_MODO=falso usa el doble en memoria", () => {
    expect(proveedorDesdeEntorno({ NUBEFACT_MODO: "falso", NODE_ENV: "test" }).modo).toBe("falso");
  });

  it("con demo exige ruta y token", () => {
    expect(() => proveedorDesdeEntorno({ NUBEFACT_MODO: "demo" })).toThrow("NUBEFACT_RUTA");
  });

  it("con demo, ruta y token usa Nubefact", () => {
    const r = proveedorDesdeEntorno({
      NUBEFACT_MODO: "demo",
      NUBEFACT_RUTA: "https://api.nubefact.com/api/v1/x",
      NUBEFACT_TOKEN: "t",
    });
    expect(r.modo).toBe("demo");
  });

  it("sin modo no elige ninguno", () => {
    expect(() =>
      proveedorDesdeEntorno({ NUBEFACT_RUTA: "https://x", NUBEFACT_TOKEN: "t" }),
    ).toThrow("NUBEFACT_MODO");
  });
});

describe("leerFacturacionDesde", () => {
  it("toma el inicio del día en Lima (05:00 UTC)", () => {
    expect(leerFacturacionDesde({ FACTURACION_DESDE: "2026-12-01" })).toEqual(
      new Date("2026-12-01T05:00:00Z"),
    );
  });

  it.each([undefined, "", "01/12/2026", "2026-13-01", "2026-12-01T00:00"])(
    "sin una fecha AAAA-MM-DD válida (%s) no se envía nada",
    (valor) => {
      expect(() => leerFacturacionDesde({ FACTURACION_DESDE: valor })).toThrow("FACTURACION_DESDE");
    },
  );
});
