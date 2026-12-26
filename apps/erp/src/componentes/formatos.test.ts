import { describe, expect, it } from "vitest";
import { formatoCosto, formatoSoles, formatoKilos } from "./formatos";

describe("formatos de dinero", () => {
  it("soles con separador de miles y 2 decimales", () => {
    expect(formatoSoles("1234.5")).toBe("S/ 1,234.50");
    expect(formatoSoles("-0.1")).toBe("-S/ 0.10");
  });

  it("costo unitario: 2 decimales y hasta 4 cuando hacen falta", () => {
    expect(formatoCosto("20.000000")).toBe("S/ 20.00");
    expect(formatoCosto("21.500000")).toBe("S/ 21.50");
    expect(formatoCosto("31.583333")).toBe("S/ 31.5833");
    expect(formatoCosto("91.666667")).toBe("S/ 91.6667");
    expect(formatoCosto("1250.125000")).toBe("S/ 1,250.125");
  });
});

describe("formatoKilos", () => {
  it.each([
    ["8.500", "8.5"],
    ["10.000", "10"],
    ["0.125", "0.125"],
    ["100", "100"],
  ])("%s → %s", (kilos, esperado) => {
    expect(formatoKilos(kilos)).toBe(esperado);
  });
});
