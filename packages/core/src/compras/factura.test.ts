import { describe, expect, it } from "vitest";
import {
  costoFacturado,
  cuadrarFactura,
  diferenciasDeCantidad,
  diferenciasDeCosto,
  proponerLineasFactura,
} from ".";

// docs/modulos/compras.md, sección 7.
const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });

describe("cuadrarFactura (suma de líneas frente al total impreso)", () => {
  const SUMA = "276.98";

  it("cuadra exacto", () => {
    expect(cuadrarFactura({ sumaLineas: SUMA, totalImpreso: "276.98" })).toEqual({
      diferencia: "0.00",
      porRedondeo: false,
      totalAPagar: "276.98",
    });
  });

  it.each([
    ["277.08", "0.10"],
    ["276.88", "-0.10"],
    ["276.99", "0.01"],
  ])("acepta el total impreso %s (diferencia %s) y la deja anotada", (impreso, diferencia) => {
    expect(cuadrarFactura({ sumaLineas: SUMA, totalImpreso: impreso })).toMatchObject({
      diferencia,
      porRedondeo: true,
    });
  });

  it.each(["277.09", "276.87", "300.00"])(
    "rechaza el total impreso %s: difiere en más de S/ 0.10",
    (impreso) => {
      expect(() => cuadrarFactura({ sumaLineas: SUMA, totalImpreso: impreso })).toThrow(
        codigo("FACTURA_NO_CUADRA"),
      );
    },
  );

  it("la percepción no entra al cuadre: se suma a lo que hay que pagar", () => {
    expect(
      cuadrarFactura({ sumaLineas: SUMA, totalImpreso: "276.98", percepcion: "5.54" }),
    ).toEqual({ diferencia: "0.00", porRedondeo: false, totalAPagar: "282.52" });
  });

  it("rechaza una percepción negativa", () => {
    expect(() =>
      cuadrarFactura({ sumaLineas: SUMA, totalImpreso: "276.98", percepcion: "-1.00" }),
    ).toThrow(codigo("PERCEPCION_INVALIDA"));
  });
});

describe("diferenciasDeCosto (lo recibido frente a lo facturado)", () => {
  const CAMISETA_M = "sku-camiseta-m";
  const SHORT_M = "sku-short-m";

  it("avisa cuando la factura trae otro costo; no corrige nada", () => {
    expect(
      diferenciasDeCosto({
        recibido: [{ skuId: CAMISETA_M, costoUnitario: "21.500000" }],
        facturado: [{ skuId: CAMISETA_M, costoUnitario: "22.000000" }],
      }),
    ).toEqual([
      {
        skuId: CAMISETA_M,
        costoRecibido: "21.500000",
        costoFacturado: "22.000000",
        diferencia: "0.500000",
      },
    ]);
  });

  it("no avisa si el costo coincide", () => {
    expect(
      diferenciasDeCosto({
        recibido: [{ skuId: CAMISETA_M, costoUnitario: "21.500000" }],
        facturado: [{ skuId: CAMISETA_M, costoUnitario: "21.500000" }],
      }),
    ).toEqual([]);
  });

  it("ignora diferencias de menos de un céntimo por unidad (redondeo)", () => {
    expect(
      diferenciasDeCosto({
        recibido: [{ skuId: CAMISETA_M, costoUnitario: "18.333333" }],
        facturado: [{ skuId: CAMISETA_M, costoUnitario: "18.330000" }],
      }),
    ).toEqual([]);
  });

  it("la factura salió más barata: diferencia negativa", () => {
    expect(
      diferenciasDeCosto({
        recibido: [{ skuId: SHORT_M, costoUnitario: "15.000000" }],
        facturado: [{ skuId: SHORT_M, costoUnitario: "14.500000" }],
      }),
    ).toMatchObject([{ skuId: SHORT_M, diferencia: "-0.500000" }]);
  });

  it("ignora las líneas de gasto (sin SKU) y los SKUs que no están en las recepciones", () => {
    expect(
      diferenciasDeCosto({
        recibido: [{ skuId: CAMISETA_M, costoUnitario: "21.500000" }],
        facturado: [
          { skuId: null, costoUnitario: "35.000000" },
          { skuId: SHORT_M, costoUnitario: "14.500000" },
          { skuId: CAMISETA_M, costoUnitario: "21.500000" },
        ],
      }),
    ).toEqual([]);
  });
});

describe("proponerLineasFactura (líneas sugeridas desde las recepciones)", () => {
  const CAMISETA_M = "sku-camiseta-m";
  const SHORT_M = "sku-short-m";

  it("junta el mismo SKU de dos recepciones: cantidades y montos suman lo de la orden", () => {
    // Orden: 7 camisetas con total S/ 100.00; llegaron 3 y luego 4 (sección 14, punto 24).
    expect(
      proponerLineasFactura([
        {
          skuId: CAMISETA_M,
          afectacionIgv: "10",
          cantidad: 3,
          baseImponible: "36.32",
          igv: "6.54",
          total: "42.86",
        },
        {
          skuId: CAMISETA_M,
          afectacionIgv: "10",
          cantidad: 4,
          baseImponible: "48.43",
          igv: "8.71",
          total: "57.14",
        },
      ]),
    ).toEqual([
      {
        skuId: CAMISETA_M,
        afectacionIgv: "10",
        cantidad: 7,
        precio: { tipo: "total_linea", monto: "100.00" },
        baseImponible: "84.75",
        igv: "15.25",
        total: "100.00",
      },
    ]);
  });

  it("deja separados los SKUs y, del mismo SKU, las afectaciones distintas, en el orden en que aparecen", () => {
    const lineas = proponerLineasFactura([
      {
        skuId: SHORT_M,
        afectacionIgv: "10",
        cantidad: 2,
        baseImponible: "20.00",
        igv: "3.60",
        total: "23.60",
      },
      {
        skuId: CAMISETA_M,
        afectacionIgv: "10",
        cantidad: 1,
        baseImponible: "10.00",
        igv: "1.80",
        total: "11.80",
      },
      {
        skuId: SHORT_M,
        afectacionIgv: "20",
        cantidad: 1,
        baseImponible: "15.00",
        igv: "0.00",
        total: "15.00",
      },
    ]);
    expect(lineas.map((l) => [l.skuId, l.afectacionIgv, l.cantidad, l.total])).toEqual([
      [SHORT_M, "10", 2, "23.60"],
      [CAMISETA_M, "10", 1, "11.80"],
      [SHORT_M, "20", 1, "15.00"],
    ]);
  });

  it("sin recepciones no propone nada", () => {
    expect(proponerLineasFactura([])).toEqual([]);
  });
});

describe("costoFacturado (el costo según el documento que llegó)", () => {
  // 10 pelotas a S/ 23.60 con IGV: valor sin IGV 20.00 (sección 4).
  const PELOTAS = { cantidad: 10, valorUnitario: "20.000000", total: "236.00" };

  it("con factura (01): el valor sin IGV", () => {
    expect(costoFacturado(PELOTAS, "01")).toBe("20.000000");
  });

  it("con boleta (03): todo lo pagado entre la cantidad", () => {
    expect(costoFacturado(PELOTAS, "03")).toBe("23.600000");
  });

  it("se recibió «con factura» a S/ 20.00 y llegó boleta: la diferencia sale en el reporte", () => {
    expect(
      diferenciasDeCosto({
        recibido: [{ skuId: "sku-pelota", costoUnitario: "20.000000" }],
        facturado: [{ skuId: "sku-pelota", costoUnitario: costoFacturado(PELOTAS, "03") }],
      }),
    ).toMatchObject([
      { costoRecibido: "20.000000", costoFacturado: "23.600000", diferencia: "3.600000" },
    ]);
  });
});

describe("diferenciasDeCantidad (lo facturado frente a lo que falta facturar)", () => {
  const CAMISETA_M = "sku-camiseta-m";
  const SHORT_M = "sku-short-m";

  it("coincide: no avisa", () => {
    expect(
      diferenciasDeCantidad({
        recibido: [{ skuId: CAMISETA_M, cantidad: 10 }],
        facturadoEnOtras: [],
        facturado: [{ skuId: CAMISETA_M, cantidad: 10 }],
      }),
    ).toEqual([]);
  });

  it("facturado de más: llegaron 10 y la factura dice 12", () => {
    expect(
      diferenciasDeCantidad({
        recibido: [{ skuId: CAMISETA_M, cantidad: 10 }],
        facturadoEnOtras: [],
        facturado: [{ skuId: CAMISETA_M, cantidad: 12 }],
      }),
    ).toEqual([{ skuId: CAMISETA_M, porFacturar: 10, facturado: 12, diferencia: 2 }]);
  });

  it("facturado de menos: llegaron 10 y la factura dice 6", () => {
    expect(
      diferenciasDeCantidad({
        recibido: [{ skuId: CAMISETA_M, cantidad: 10 }],
        facturadoEnOtras: [],
        facturado: [{ skuId: CAMISETA_M, cantidad: 6 }],
      }),
    ).toEqual([{ skuId: CAMISETA_M, porFacturar: 10, facturado: 6, diferencia: -4 }]);
  });

  it("un SKU que no llegó: se facturó sin recepción", () => {
    expect(
      diferenciasDeCantidad({
        recibido: [{ skuId: CAMISETA_M, cantidad: 10 }],
        facturadoEnOtras: [],
        facturado: [
          { skuId: CAMISETA_M, cantidad: 10 },
          { skuId: SHORT_M, cantidad: 3 },
        ],
      }),
    ).toEqual([{ skuId: SHORT_M, porFacturar: 0, facturado: 3, diferencia: 3 }]);
  });

  it("una entrega con dos facturas: la segunda completa y ya no hay diferencia", () => {
    expect(
      diferenciasDeCantidad({
        recibido: [{ skuId: CAMISETA_M, cantidad: 10 }],
        facturadoEnOtras: [{ skuId: CAMISETA_M, cantidad: 6 }],
        facturado: [{ skuId: CAMISETA_M, cantidad: 4 }],
      }),
    ).toEqual([]);
  });

  it("suma el mismo SKU repetido e ignora las líneas de gasto", () => {
    expect(
      diferenciasDeCantidad({
        recibido: [
          { skuId: CAMISETA_M, cantidad: 3 },
          { skuId: CAMISETA_M, cantidad: 4 },
        ],
        facturadoEnOtras: [],
        facturado: [
          { skuId: CAMISETA_M, cantidad: 7 },
          { skuId: null, cantidad: 1 },
        ],
      }),
    ).toEqual([]);
  });
});
