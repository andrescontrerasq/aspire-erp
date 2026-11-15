import { describe, expect, it } from "vitest";
import { calcularLineaVenta, techoADecimos, totalesVenta } from ".";

// docs/modulos/pos.md, sección 5 («Montos de la línea»). Los precios incluyen IGV y son
// múltiplos de S/ 0.10. Montos como texto: 2 decimales; valor unitario, 6.

describe("techoADecimos", () => {
  it("sube al siguiente múltiplo de S/ 0.10", () => {
    expect(techoADecimos("34.83")).toBe("34.90");
    expect(techoADecimos("34.81")).toBe("34.90");
    expect(techoADecimos("56.905")).toBe("57.00");
  });

  it("un múltiplo de S/ 0.10 queda igual", () => {
    expect(techoADecimos("34.80")).toBe("34.80");
    expect(techoADecimos("200")).toBe("200.00");
  });
});

describe("calcularLineaVenta · sin descuento", () => {
  it("no redondea: el total es el bruto y de ahí salen la base y el IGV", () => {
    // 7 camisetas a S/ 59.90: 419.30 ÷ 1.18 = 355.338… → 355.34; IGV 63.96
    expect(
      calcularLineaVenta({
        cantidad: 7,
        precioUnitario: "59.90",
        afectacionIgv: "10",
        descuento: null,
      }),
    ).toEqual({
      bruto: "419.30",
      descuento: "0.00",
      total: "419.30",
      baseImponible: "355.34",
      igv: "63.96",
      valorUnitario: "50.762712",
    });
  });

  it("valor unitario = base exacta ÷ cantidad, con 6 decimales (igual que en compras)", () => {
    expect(
      calcularLineaVenta({
        cantidad: 1,
        precioUnitario: "23.60",
        afectacionIgv: "10",
        descuento: null,
      }),
    ).toMatchObject({ baseImponible: "20.00", igv: "3.60", valorUnitario: "20.000000" });
  });

  it("línea exonerada o inafecta: IGV 0 y la base es el total", () => {
    for (const afectacionIgv of ["20", "30"] as const) {
      expect(
        calcularLineaVenta({
          cantidad: 2,
          precioUnitario: "59.90",
          afectacionIgv,
          descuento: null,
        }),
      ).toEqual({
        bruto: "119.80",
        descuento: "0.00",
        total: "119.80",
        baseImponible: "119.80",
        igv: "0.00",
        valorUnitario: "59.900000",
      });
    }
  });
});

describe("calcularLineaVenta · con descuento (total redondeado hacia arriba a S/ 0.10)", () => {
  it("ejemplo de la spec: 3 medias a S/ 12.90 con 10 % → total 34.90, descuento real 3.80", () => {
    // 38.70 − 3.87 = 34.83 → 34.90; base 34.90 ÷ 1.18 = 29.576… → 29.58; IGV 5.32
    expect(
      calcularLineaVenta({
        cantidad: 3,
        precioUnitario: "12.90",
        afectacionIgv: "10",
        descuento: { tipo: "porcentaje", valor: "10" },
      }),
    ).toEqual({
      bruto: "38.70",
      descuento: "3.80",
      total: "34.90",
      baseImponible: "29.58",
      igv: "5.32",
      valorUnitario: "9.858757",
    });
  });

  it("ejemplo de la spec: camiseta de S/ 59.90 con 5 % → total 57.00, descuento real 2.90", () => {
    // 59.90 − 2.995 = 56.905 → 57.00
    expect(
      calcularLineaVenta({
        cantidad: 1,
        precioUnitario: "59.90",
        afectacionIgv: "10",
        descuento: { tipo: "porcentaje", valor: "5" },
      }),
    ).toMatchObject({
      bruto: "59.90",
      descuento: "2.90",
      total: "57.00",
      baseImponible: "48.31",
      igv: "8.69",
    });
  });

  it("7 camisetas a S/ 59.90 con 10 %: 419.30 − 41.93 = 377.37 → 377.40", () => {
    expect(
      calcularLineaVenta({
        cantidad: 7,
        precioUnitario: "59.90",
        afectacionIgv: "10",
        descuento: { tipo: "porcentaje", valor: "10" },
      }),
    ).toEqual({
      bruto: "419.30",
      descuento: "41.90",
      total: "377.40",
      baseImponible: "319.83",
      igv: "57.57",
      valorUnitario: "45.690073",
    });
  });

  it("descuento en monto: S/ 3.87 pedidos → se aplican S/ 3.80", () => {
    expect(
      calcularLineaVenta({
        cantidad: 3,
        precioUnitario: "12.90",
        afectacionIgv: "10",
        descuento: { tipo: "monto", valor: "3.87" },
      }),
    ).toMatchObject({ descuento: "3.80", total: "34.90" });
  });

  it("total que ya es múltiplo de S/ 0.10 no cambia (34.80)", () => {
    expect(
      calcularLineaVenta({
        cantidad: 3,
        precioUnitario: "12.90",
        afectacionIgv: "10",
        descuento: { tipo: "monto", valor: "3.90" },
      }),
    ).toMatchObject({ descuento: "3.90", total: "34.80", baseImponible: "29.49", igv: "5.31" });
  });

  it("total 34.81 sube a 34.90", () => {
    expect(
      calcularLineaVenta({
        cantidad: 3,
        precioUnitario: "12.90",
        afectacionIgv: "10",
        descuento: { tipo: "monto", valor: "3.89" },
      }),
    ).toMatchObject({ descuento: "3.80", total: "34.90" });
  });

  it("un descuento menor a S/ 0.10 no cambia el total", () => {
    expect(
      calcularLineaVenta({
        cantidad: 3,
        precioUnitario: "12.90",
        afectacionIgv: "10",
        descuento: { tipo: "monto", valor: "0.05" },
      }),
    ).toMatchObject({ descuento: "0.00", total: "38.70" });
  });

  it("descuento en una línea exonerada: también redondea el total, IGV 0", () => {
    expect(
      calcularLineaVenta({
        cantidad: 3,
        precioUnitario: "12.90",
        afectacionIgv: "20",
        descuento: { tipo: "porcentaje", valor: "10" },
      }),
    ).toMatchObject({ descuento: "3.80", total: "34.90", baseImponible: "34.90", igv: "0.00" });
  });
});

describe("calcularLineaVenta · datos inválidos", () => {
  const base = { precioUnitario: "59.90", afectacionIgv: "10" as const, descuento: null };

  it("cantidad: solo enteros mayores que cero", () => {
    for (const cantidad of [0, -1, 1.5]) {
      expect(() => calcularLineaVenta({ ...base, cantidad })).toThrow(
        expect.objectContaining({ codigo: "CANTIDAD_INVALIDA" }),
      );
    }
  });

  it("precio que no es múltiplo de S/ 0.10 (el catálogo ya no lo permite)", () => {
    expect(() => calcularLineaVenta({ ...base, cantidad: 1, precioUnitario: "59.95" })).toThrow(
      expect.objectContaining({ codigo: "PRECIO_INVALIDO" }),
    );
  });

  it("descuento negativo, de 100 % o más, o que deja el total en cero", () => {
    const pedidos = [
      { tipo: "monto", valor: "-1.00" },
      { tipo: "porcentaje", valor: "100" },
      { tipo: "porcentaje", valor: "120" },
      { tipo: "monto", valor: "59.90" },
      { tipo: "monto", valor: "60.00" },
    ] as const;
    for (const descuento of pedidos) {
      expect(() => calcularLineaVenta({ ...base, cantidad: 1, descuento })).toThrow(
        expect.objectContaining({ codigo: "DESCUENTO_INVALIDO" }),
      );
    }
  });
});

describe("totalesVenta", () => {
  it("es la suma de las líneas, no el IGV recalculado sobre el total", () => {
    const medias = calcularLineaVenta({
      cantidad: 3,
      precioUnitario: "12.90",
      afectacionIgv: "10",
      descuento: { tipo: "porcentaje", valor: "10" },
    });
    const camiseta = calcularLineaVenta({
      cantidad: 1,
      precioUnitario: "59.90",
      afectacionIgv: "10",
      descuento: { tipo: "porcentaje", valor: "5" },
    });
    // 29.58 + 48.31 = 77.89 (91.90 ÷ 1.18 daría 77.88)
    expect(totalesVenta([medias, camiseta])).toEqual({
      bruto: "98.60",
      descuento: "6.70",
      baseImponible: "77.89",
      igv: "14.01",
      total: "91.90",
    });
  });

  it("una venta sin líneas no se puede cobrar", () => {
    expect(() => totalesVenta([])).toThrow(expect.objectContaining({ codigo: "SIN_LINEAS" }));
  });
});
