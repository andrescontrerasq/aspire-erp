import { describe, expect, it } from "vitest";
import { esRucValido, esSerieValida } from ".";

describe("esRucValido", () => {
  // Dígito verificador: módulo 11 con pesos 5,4,3,2,7,6,5,4,3,2.
  it.each([
    "20100047218", // persona jurídica
    "10467793549", // persona natural con negocio
    "20131312955",
  ])("acepta %s", (ruc) => {
    expect(esRucValido(ruc)).toBe(true);
  });

  it("rechaza un dígito verificador incorrecto", () => {
    expect(esRucValido("20100047219")).toBe(false);
  });

  it.each(["2010004721", "201000472188", "2010004721A", " 20100047218", ""])(
    "rechaza formato inválido: %j",
    (ruc) => {
      expect(esRucValido(ruc)).toBe(false);
    },
  );

  it("rechaza prefijos que SUNAT no usa", () => {
    // 30 no es un tipo de contribuyente válido; mismo cuerpo con dígito correcto para 30.
    expect(esRucValido("30100047213")).toBe(false);
  });
});

describe("esSerieValida", () => {
  it.each([
    ["01", "F001"],
    ["03", "B001"],
    ["07", "F001"],
    ["07", "B002"],
    ["09", "T001"],
    ["01", "FA01"],
  ] as const)("acepta tipo %s con serie %s", (tipo, serie) => {
    expect(esSerieValida(tipo, serie)).toBe(true);
  });

  it.each([
    ["01", "B001"], // factura con letra de boleta
    ["03", "F001"],
    ["07", "T001"], // nota de crédito solo F o B
    ["09", "F001"],
    ["01", "F01"], // 3 caracteres
    ["01", "F0001"], // 5 caracteres
    ["01", "f001"], // minúscula
  ] as const)("rechaza tipo %s con serie %s", (tipo, serie) => {
    expect(esSerieValida(tipo, serie)).toBe(false);
  });
});
