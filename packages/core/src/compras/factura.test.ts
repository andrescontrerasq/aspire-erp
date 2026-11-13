import { describe, expect, it } from "vitest";
import { cuadrarFactura, diferenciasDeCosto } from ".";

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
