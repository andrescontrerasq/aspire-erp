import { describe, expect, it } from "vitest";
import { calcularLineaCompra, montosRecepcionDeOrden } from ".";

// docs/modulos/compras.md, sección 14, punto 24. Montos y costo de lo que se recibe de una
// línea de la orden, en una o en varias entregas.

/** 7 unidades con total de línea S/ 100.00: base 84.75, IGV 15.25, valor unitario 12.106538. */
const SIETE_POR_CIEN = {
  cantidad: 7,
  afectacionIgv: "10" as const,
  ...calcularLineaCompra({
    cantidad: 7,
    afectacionIgv: "10",
    entrada: { tipo: "total_linea", monto: "100.00" },
  }),
};

const NADA_ANTES = { cantidad: 0, baseImponible: "0.00", igv: "0.00", total: "0.00" };

describe("montosRecepcionDeOrden", () => {
  it("la línea de ejemplo sale como en la spec", () => {
    expect(SIETE_POR_CIEN).toMatchObject({
      valorUnitario: "12.106538",
      baseImponible: "84.75",
      igv: "15.25",
      total: "100.00",
    });
  });

  it("llega todo de una vez: los montos son los de la línea de la orden, sin recalcular", () => {
    expect(
      montosRecepcionDeOrden({
        linea: SIETE_POR_CIEN,
        recibidoAntes: NADA_ANTES,
        cantidad: 7,
        conCreditoFiscal: true,
      }),
    ).toEqual({
      valorUnitario: "12.106538",
      baseImponible: "84.75",
      igv: "15.25",
      total: "100.00",
      costoUnitario: "12.106538",
    });
  });

  it("llega una parte: valor unitario por la cantidad recibida", () => {
    // 3 × 12.106538 = 36.319614 → 36.32; 18 % = 6.5376 → 6.54
    expect(
      montosRecepcionDeOrden({
        linea: SIETE_POR_CIEN,
        recibidoAntes: NADA_ANTES,
        cantidad: 3,
        conCreditoFiscal: true,
      }),
    ).toEqual({
      valorUnitario: "12.106538",
      baseImponible: "36.32",
      igv: "6.54",
      total: "42.86",
      costoUnitario: "12.106538",
    });
  });

  it("la entrega que completa la línea lleva el saldo: las recepciones suman lo de la orden", () => {
    // Por valor unitario saldría 48.43 + 8.72 = 57.15 y la suma daría S/ 100.01.
    expect(
      montosRecepcionDeOrden({
        linea: SIETE_POR_CIEN,
        recibidoAntes: { cantidad: 3, baseImponible: "36.32", igv: "6.54", total: "42.86" },
        cantidad: 4,
        conCreditoFiscal: true,
      }),
    ).toEqual({
      valorUnitario: "12.106538",
      baseImponible: "48.43",
      igv: "8.71",
      total: "57.14",
      costoUnitario: "12.106538",
    });
  });

  it("tres entregas de una unidad: el céntimo de diferencia cae en la última", () => {
    // 3 unidades a S/ 25.00 con IGV: base 63.56, IGV 11.44, valor unitario 21.186441.
    const linea = {
      cantidad: 3,
      afectacionIgv: "10" as const,
      ...calcularLineaCompra({
        cantidad: 3,
        afectacionIgv: "10",
        entrada: { tipo: "precio_unitario", monto: "25.00" },
      }),
    };
    const una = { valorUnitario: "21.186441", baseImponible: "21.19", igv: "3.81", total: "25.00" };
    expect(
      montosRecepcionDeOrden({
        linea,
        recibidoAntes: NADA_ANTES,
        cantidad: 1,
        conCreditoFiscal: true,
      }),
    ).toMatchObject(una);
    expect(
      montosRecepcionDeOrden({
        linea,
        recibidoAntes: { cantidad: 1, baseImponible: "21.19", igv: "3.81", total: "25.00" },
        cantidad: 1,
        conCreditoFiscal: true,
      }),
    ).toMatchObject(una);
    expect(
      montosRecepcionDeOrden({
        linea,
        recibidoAntes: { cantidad: 2, baseImponible: "42.38", igv: "7.62", total: "50.00" },
        cantidad: 1,
        conCreditoFiscal: true,
      }),
    ).toMatchObject({ baseImponible: "21.18", igv: "3.82", total: "25.00" });
  });

  it("sin crédito fiscal: todas las entregas entran al costo de la orden (total ÷ cantidad)", () => {
    // 100.00 ÷ 7 = 14.285714, y no 42.86 ÷ 3 = 14.286667.
    const primera = montosRecepcionDeOrden({
      linea: SIETE_POR_CIEN,
      recibidoAntes: NADA_ANTES,
      cantidad: 3,
      conCreditoFiscal: false,
    });
    const segunda = montosRecepcionDeOrden({
      linea: SIETE_POR_CIEN,
      recibidoAntes: { cantidad: 3, baseImponible: "36.32", igv: "6.54", total: "42.86" },
      cantidad: 4,
      conCreditoFiscal: false,
    });
    expect(primera.costoUnitario).toBe("14.285714");
    expect(segunda.costoUnitario).toBe("14.285714");
    expect(primera.total).toBe("42.86");
  });

  it("línea exonerada: la entrega parcial tampoco lleva IGV", () => {
    const linea = {
      cantidad: 10,
      afectacionIgv: "20" as const,
      ...calcularLineaCompra({
        cantidad: 10,
        afectacionIgv: "20",
        entrada: { tipo: "valor_unitario", monto: "15.00" },
      }),
    };
    expect(
      montosRecepcionDeOrden({
        linea,
        recibidoAntes: NADA_ANTES,
        cantidad: 4,
        conCreditoFiscal: true,
      }),
    ).toEqual({
      valorUnitario: "15.000000",
      baseImponible: "60.00",
      igv: "0.00",
      total: "60.00",
      costoUnitario: "15.000000",
    });
  });

  it("más de lo pendiente es un error de programación (la recepción ya lo separó antes)", () => {
    expect(() =>
      montosRecepcionDeOrden({
        linea: SIETE_POR_CIEN,
        recibidoAntes: { cantidad: 3, baseImponible: "36.32", igv: "6.54", total: "42.86" },
        cantidad: 5,
        conCreditoFiscal: true,
      }),
    ).toThrow();
  });
});
