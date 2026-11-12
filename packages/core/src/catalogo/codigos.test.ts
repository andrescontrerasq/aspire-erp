import { describe, expect, it } from "vitest";
import { codigoInternoEan13, codigoSku, digitoControlEan13, esEan13Valido } from ".";

describe("EAN-13", () => {
  it("calcula el dígito de control", () => {
    expect(digitoControlEan13("400638133393")).toBe(1);
    expect(digitoControlEan13("775018200001")).toBe(7);
    expect(digitoControlEan13("290000000001")).toBe(8);
  });

  it("valida códigos completos de 13 dígitos", () => {
    expect(esEan13Valido("4006381333931")).toBe(true);
    expect(esEan13Valido("7750182000017")).toBe(true);
    expect(esEan13Valido("4006381333932")).toBe(false); // dígito de control errado
    expect(esEan13Valido("400638133393")).toBe(false); // 12 dígitos
    expect(esEan13Valido("40063813339311")).toBe(false); // 14 dígitos
    expect(esEan13Valido("400638133393A")).toBe(false);
  });

  it("el dígito de control exige exactamente 12 dígitos", () => {
    expect(() => digitoControlEan13("12345")).toThrow();
  });
});

describe("codigoInternoEan13 (prefijo 29, circulación restringida)", () => {
  it("arma 29 + correlativo de 10 dígitos + dígito de control", () => {
    expect(codigoInternoEan13(1)).toBe("2900000000018");
    expect(codigoInternoEan13(2)).toBe("2900000000025");
    expect(codigoInternoEan13(9_999_999_999)).toBe("2999999999991");
  });

  it("el código generado es un EAN-13 válido", () => {
    expect(esEan13Valido(codigoInternoEan13(123_456))).toBe(true);
  });

  it("el correlativo es un entero entre 1 y 9 999 999 999", () => {
    expect(() => codigoInternoEan13(0)).toThrow();
    expect(() => codigoInternoEan13(10_000_000_000)).toThrow();
    expect(() => codigoInternoEan13(1.5)).toThrow();
  });
});

describe("codigoSku", () => {
  it("producto-talla-color", () => {
    expect(codigoSku("CAM014", "M", "AZU")).toBe("CAM014-M-AZU");
  });

  it("omite la talla o el color cuando no aplican", () => {
    expect(codigoSku("PEL005", "5", null)).toBe("PEL005-5");
    expect(codigoSku("TOB001", null, "NEG")).toBe("TOB001-NEG");
    expect(codigoSku("BOT001", null, null)).toBe("BOT001");
  });

  it("pasa todo a mayúsculas y conserva medias tallas", () => {
    expect(codigoSku("zap010", "42.5", "bla")).toBe("ZAP010-42.5-BLA");
    expect(codigoSku("GUA002", "12oz", "roj")).toBe("GUA002-12OZ-ROJ");
  });
});
