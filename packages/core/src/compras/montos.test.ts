import { describe, expect, it } from "vitest";
import { calcularLineaCompra, costoUnitarioCompra, totalesCompra } from ".";

// docs/modulos/compras.md, sección 4. Montos como texto: 2 decimales; valor unitario y costo, 6.

describe("calcularLineaCompra · precio sin IGV", () => {
  it("base = cantidad × valor unitario; IGV = 18 % de la base; total = base + IGV", () => {
    expect(
      calcularLineaCompra({
        cantidad: 10,
        afectacionIgv: "10",
        entrada: { tipo: "valor_unitario", monto: "20.00" },
      }),
    ).toEqual({
      valorUnitario: "20.000000",
      baseImponible: "200.00",
      igv: "36.00",
      total: "236.00",
    });
  });

  it("redondea la base y el IGV a 2 decimales cuando no dividen exacto", () => {
    // 7 × 12.345678 = 86.419746 → 86.42; 18 % = 15.5556 → 15.56
    expect(
      calcularLineaCompra({
        cantidad: 7,
        afectacionIgv: "10",
        entrada: { tipo: "valor_unitario", monto: "12.345678" },
      }),
    ).toEqual({
      valorUnitario: "12.345678",
      baseImponible: "86.42",
      igv: "15.56",
      total: "101.98",
    });
  });

  it("redondea hacia arriba el medio céntimo (half up)", () => {
    // 18 % de 0.25 = 0.045 → 0.05
    expect(
      calcularLineaCompra({
        cantidad: 1,
        afectacionIgv: "10",
        entrada: { tipo: "valor_unitario", monto: "0.25" },
      }),
    ).toMatchObject({ baseImponible: "0.25", igv: "0.05", total: "0.30" });
  });
});

describe("calcularLineaCompra · precio con IGV y total de la línea", () => {
  it("precio con IGV: el total es lo que se paga y de ahí salen la base y el IGV", () => {
    // 10 pelotas a S/ 23.60 con IGV
    expect(
      calcularLineaCompra({
        cantidad: 10,
        afectacionIgv: "10",
        entrada: { tipo: "precio_unitario", monto: "23.60" },
      }),
    ).toEqual({
      valorUnitario: "20.000000",
      baseImponible: "200.00",
      igv: "36.00",
      total: "236.00",
    });
  });

  it("precio con IGV que no divide exacto: el total no cambia ni un céntimo", () => {
    // 3 × 25.00 = 75.00; base = 75 / 1.18 = 63.5593… → 63.56; IGV = 75.00 − 63.56
    expect(
      calcularLineaCompra({
        cantidad: 3,
        afectacionIgv: "10",
        entrada: { tipo: "precio_unitario", monto: "25.00" },
      }),
    ).toEqual({
      valorUnitario: "21.186441",
      baseImponible: "63.56",
      igv: "11.44",
      total: "75.00",
    });
  });

  it("promoción «12 al precio de 11»: se escribe el total de la línea", () => {
    // 11 × 23.60 = 259.60 por 12 unidades
    expect(
      calcularLineaCompra({
        cantidad: 12,
        afectacionIgv: "10",
        entrada: { tipo: "total_linea", monto: "259.60" },
      }),
    ).toEqual({
      valorUnitario: "18.333333",
      baseImponible: "220.00",
      igv: "39.60",
      total: "259.60",
    });
  });
});

describe("calcularLineaCompra · sin IGV y entradas inválidas", () => {
  it.each(["20", "30"] as const)("afectación %s (exonerado o inafecto): no lleva IGV", (af) => {
    expect(
      calcularLineaCompra({
        cantidad: 5,
        afectacionIgv: af,
        entrada: { tipo: "total_linea", monto: "100.00" },
      }),
    ).toEqual({
      valorUnitario: "20.000000",
      baseImponible: "100.00",
      igv: "0.00",
      total: "100.00",
    });
  });

  it.each([0, -1, 1.5])("rechaza la cantidad %s", (cantidad) => {
    expect(() =>
      calcularLineaCompra({
        cantidad,
        afectacionIgv: "10",
        entrada: { tipo: "valor_unitario", monto: "20.00" },
      }),
    ).toThrow(expect.objectContaining({ codigo: "CANTIDAD_INVALIDA" }));
  });

  it.each(["0", "0.00", "-5.00"])("rechaza el precio %s (debe ser mayor que cero)", (monto) => {
    expect(() =>
      calcularLineaCompra({
        cantidad: 1,
        afectacionIgv: "10",
        entrada: { tipo: "precio_unitario", monto },
      }),
    ).toThrow(expect.objectContaining({ codigo: "PRECIO_INVALIDO" }));
  });

  it("rechaza un monto que no es un número", () => {
    expect(() =>
      calcularLineaCompra({
        cantidad: 1,
        afectacionIgv: "10",
        entrada: { tipo: "valor_unitario", monto: "20,50" },
      }),
    ).toThrow(expect.objectContaining({ codigo: "MONTO_INVALIDO" }));
  });
});

describe("totalesCompra", () => {
  it("los totales del documento son la suma de sus líneas", () => {
    expect(
      totalesCompra([
        { baseImponible: "86.42", igv: "15.56", total: "101.98" },
        { baseImponible: "63.56", igv: "11.44", total: "75.00" },
        { baseImponible: "100.00", igv: "0.00", total: "100.00" },
      ]),
    ).toEqual({ baseImponible: "249.98", igv: "27.00", total: "276.98" });
  });

  it("no recalcula el IGV sobre la base total: suma el de cada línea", () => {
    // Tres líneas de base 0.25 e IGV 0.05. Recalcular daría 18 % de 0.75 = 0.14.
    const linea = { baseImponible: "0.25", igv: "0.05", total: "0.30" };
    expect(totalesCompra([linea, linea, linea])).toEqual({
      baseImponible: "0.75",
      igv: "0.15",
      total: "0.90",
    });
  });

  it("rechaza un documento sin líneas", () => {
    expect(() => totalesCompra([])).toThrow(expect.objectContaining({ codigo: "SIN_LINEAS" }));
  });
});

describe("costoUnitarioCompra (lo que entra al kardex)", () => {
  const pelotas = { cantidad: 10, valorUnitario: "20.000000", total: "236.00" };
  const promocion = { cantidad: 12, valorUnitario: "18.333333", total: "259.60" };

  it("con factura: el valor unitario sin IGV (el IGV es crédito fiscal)", () => {
    expect(costoUnitarioCompra(pelotas, { conCreditoFiscal: true })).toBe("20.000000");
    expect(costoUnitarioCompra(promocion, { conCreditoFiscal: true })).toBe("18.333333");
  });

  it("con boleta o sin comprobante: todo lo pagado entre la cantidad", () => {
    expect(costoUnitarioCompra(pelotas, { conCreditoFiscal: false })).toBe("23.600000");
    // 259.60 / 12 = 21.6333…
    expect(costoUnitarioCompra(promocion, { conCreditoFiscal: false })).toBe("21.633333");
  });

  it("línea sin IGV: el costo es el mismo con o sin crédito fiscal", () => {
    const exonerada = { cantidad: 5, valorUnitario: "20.000000", total: "100.00" };
    expect(costoUnitarioCompra(exonerada, { conCreditoFiscal: true })).toBe("20.000000");
    expect(costoUnitarioCompra(exonerada, { conCreditoFiscal: false })).toBe("20.000000");
  });
});
