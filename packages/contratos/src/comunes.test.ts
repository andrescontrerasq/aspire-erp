import { describe, expect, it } from "vitest";
import { ClaveIdempotencia, Monto, NivelDisponibilidad } from ".";

describe("Monto (texto con 2 decimales, sección 13)", () => {
  it.each(["59.90", "0.00", "1234567.05"])("acepta %s", (m) => {
    expect(Monto.safeParse(m).success).toBe(true);
  });

  it("rechaza un número, aunque sea 59.90", () => {
    expect(Monto.safeParse(59.9).success).toBe(false);
  });

  it.each(["59.9", "59", "59.901", "-1.00", " 59.90", "59,90", "", "1e3"])(
    "rechaza el texto %j",
    (m) => {
      expect(Monto.safeParse(m).success).toBe(false);
    },
  );
});

describe("NivelDisponibilidad", () => {
  it.each(["disponible", "ultimas", "agotado"])("acepta %s", (n) => {
    expect(NivelDisponibilidad.safeParse(n).success).toBe(true);
  });

  it("rechaza una cantidad y un nivel inventado", () => {
    expect(NivelDisponibilidad.safeParse(3).success).toBe(false);
    expect(NivelDisponibilidad.safeParse("poco").success).toBe(false);
  });
});

describe("ClaveIdempotencia", () => {
  it("acepta un UUID y rechaza otro texto", () => {
    expect(ClaveIdempotencia.safeParse("3f2b8c1e-5d4a-4b7e-9a10-2c6d8e0f1a23").success).toBe(true);
    expect(ClaveIdempotencia.safeParse("clave-1").success).toBe(false);
  });
});
