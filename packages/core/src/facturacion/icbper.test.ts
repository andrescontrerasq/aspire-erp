import { describe, expect, it } from "vitest";
import { calcularLineaBolsa, ICBPER_POR_BOLSA } from ".";

// docs/modulos/facturacion.md, sección 4 («Bolsas de plástico»). El precio de la etiqueta incluye
// todo: primero se separa el ICBPER (cantidad × monto por bolsa); del resto salen la base
// (÷ 1.18, a 2 decimales) y el IGV (la resta). El ICBPER no lleva IGV.

describe("calcularLineaBolsa", () => {
  it("una bolsa a S/ 1.00: ICBPER 0.50, base 0.42, IGV 0.08", () => {
    expect(
      calcularLineaBolsa({ cantidad: 1, precioUnitario: "1.00", icbperPorBolsa: ICBPER_POR_BOLSA }),
    ).toEqual({
      total: "1.00",
      icbper: "0.50",
      baseImponible: "0.42",
      igv: "0.08",
      valorUnitario: "0.423729",
    });
  });

  it("tres bolsas: el ICBPER es por bolsa y la base sale del resto de la línea (no de 3 × 0.42)", () => {
    // 3.00 − 1.50 = 1.50 → 1.50 ÷ 1.18 = 1.2711… → 1.27; IGV 0.23
    expect(
      calcularLineaBolsa({ cantidad: 3, precioUnitario: "1.00", icbperPorBolsa: "0.50" }),
    ).toEqual({
      total: "3.00",
      icbper: "1.50",
      baseImponible: "1.27",
      igv: "0.23",
      valorUnitario: "0.423729",
    });
  });

  it("bolsa a S/ 0.80: queda S/ 0.30 para base e IGV", () => {
    expect(
      calcularLineaBolsa({ cantidad: 1, precioUnitario: "0.80", icbperPorBolsa: "0.50" }),
    ).toMatchObject({ icbper: "0.50", baseImponible: "0.25", igv: "0.05" });
  });

  it("el monto por bolsa es un dato: si SUNAT lo cambia, no se toca el código", () => {
    // 2.00 − 0.60 = 1.40 → 1.40 ÷ 1.18 = 1.1864… → 1.19; IGV 0.21
    expect(
      calcularLineaBolsa({ cantidad: 2, precioUnitario: "1.00", icbperPorBolsa: "0.30" }),
    ).toMatchObject({ total: "2.00", icbper: "0.60", baseImponible: "1.19", igv: "0.21" });
  });

  it("el precio tiene que ser mayor que el ICBPER (S/ 0.50 o menos no alcanza)", () => {
    for (const precioUnitario of ["0.50", "0.40"]) {
      expect(() =>
        calcularLineaBolsa({ cantidad: 1, precioUnitario, icbperPorBolsa: "0.50" }),
      ).toThrow(expect.objectContaining({ codigo: "PRECIO_BOLSA_INVALIDO" }));
    }
  });

  it("el precio es múltiplo de S/ 0.10, como el resto de la tienda", () => {
    expect(() =>
      calcularLineaBolsa({ cantidad: 1, precioUnitario: "0.95", icbperPorBolsa: "0.50" }),
    ).toThrow(expect.objectContaining({ codigo: "PRECIO_INVALIDO" }));
  });

  it("cantidad entera mayor que cero", () => {
    for (const cantidad of [0, -1, 1.5]) {
      expect(() =>
        calcularLineaBolsa({ cantidad, precioUnitario: "1.00", icbperPorBolsa: "0.50" }),
      ).toThrow(expect.objectContaining({ codigo: "CANTIDAD_INVALIDA" }));
    }
  });
});
