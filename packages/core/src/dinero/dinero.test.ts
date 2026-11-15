import { describe, expect, it } from "vitest";
import {
  aTexto,
  comparar,
  dividir,
  esCero,
  menor,
  monto,
  multiplicar,
  redondear,
  redondearHaciaAbajo,
  redondearHaciaArriba,
  restar,
  sumar,
} from ".";

// El dinero entra y sale como texto ("59.90"), igual que lo devuelve PostgreSQL para numeric.
// Nunca se construye desde un `number`: el tipo de `monto()` solo acepta texto o Monto.

describe("monto y aTexto", () => {
  it("lee texto y lo escribe con 2 decimales", () => {
    expect(aTexto(monto("59.9"))).toBe("59.90");
    expect(aTexto(monto("59.90"))).toBe("59.90");
    expect(aTexto(monto("0"))).toBe("0.00");
    expect(aTexto(monto("-12.5"))).toBe("-12.50");
  });

  it("escribe con los decimales pedidos (costos con 6)", () => {
    expect(aTexto(monto("50.7627118644"), 6)).toBe("50.762712");
  });

  it("rechaza texto que no es un número, y la coma decimal", () => {
    expect(() => monto("abc")).toThrow(/monto inválido/i);
    expect(() => monto("")).toThrow(/monto inválido/i);
    expect(() => monto("59,90")).toThrow(/monto inválido/i);
    expect(() => monto("1e3")).toThrow(/monto inválido/i);
  });
});

describe("aritmética exacta", () => {
  it("0.1 + 0.2 da exactamente 0.30 (con float daría 0.30000000000000004)", () => {
    expect(aTexto(sumar(monto("0.1"), monto("0.2")))).toBe("0.30");
    expect(sumar(monto("0.1"), monto("0.2")).equals(monto("0.3"))).toBe(true);
  });

  it("suma varios montos", () => {
    expect(aTexto(sumar(monto("59.90"), monto("52.00"), monto("47.00")))).toBe("158.90");
    expect(aTexto(sumar())).toBe("0.00");
  });

  it("resta, multiplica por cantidad y divide", () => {
    expect(aTexto(restar(monto("59.90"), monto("7.40")))).toBe("52.50");
    expect(aTexto(multiplicar(monto("59.90"), monto("3")))).toBe("179.70");
    // Valor sin IGV de S/ 59.90: 59.90 / 1.18
    expect(aTexto(dividir(monto("59.90"), monto("1.18")), 6)).toBe("50.762712");
  });

  it("no permite dividir entre cero", () => {
    expect(() => dividir(monto("10"), monto("0"))).toThrow(/cero/);
  });
});

describe("redondear (half up, como SUNAT)", () => {
  it("el 5 en el tercer decimal sube", () => {
    expect(aTexto(redondear(monto("2.345")))).toBe("2.35");
    expect(aTexto(redondear(monto("2.344")))).toBe("2.34");
    expect(aTexto(redondear(monto("0.005")))).toBe("0.01");
  });

  it("en negativos se aleja del cero (simétrico)", () => {
    expect(aTexto(redondear(monto("-2.345")))).toBe("-2.35");
  });

  it("aTexto también redondea half up", () => {
    expect(aTexto(monto("2.345"))).toBe("2.35");
  });
});

describe("comparar", () => {
  it("ordena montos y elige el menor", () => {
    expect(comparar(monto("47.00"), monto("50"))).toBe(-1);
    expect(comparar(monto("50.00"), monto("50"))).toBe(0);
    expect(comparar(monto("52"), monto("50"))).toBe(1);
    expect(aTexto(menor(monto("50.00"), monto("47.00")))).toBe("47.00");
  });

  it("reconoce el cero", () => {
    expect(esCero(monto("0.00"))).toBe(true);
    expect(esCero(monto("0.01"))).toBe(false);
  });
});

describe("redondearHaciaArriba y redondearHaciaAbajo", () => {
  it("a décimos: 34.83 sube a 34.90 y 11.633 baja a 11.60; un múltiplo no cambia", () => {
    expect(aTexto(redondearHaciaArriba(monto("34.83"), 1))).toBe("34.90");
    expect(aTexto(redondearHaciaArriba(monto("34.80"), 1))).toBe("34.80");
    expect(aTexto(redondearHaciaAbajo(monto("11.633"), 1))).toBe("11.60");
    expect(aTexto(redondearHaciaAbajo(monto("11.60"), 1))).toBe("11.60");
  });
});
