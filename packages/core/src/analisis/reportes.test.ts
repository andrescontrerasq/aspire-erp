// Casos aprobados de docs/modulos/analisis.md, sección 7b (2026-12-11).
import { describe, expect, it } from "vitest";
import {
  curvaTallas,
  margenPorGrupo,
  stockParado,
  tipoParaMargen,
  type LineaMargen,
  type SkuEnAlmacen,
} from "./reportes";

const lima = (fechaHora: string) => new Date(`${fechaHora}-05:00`);
const HOY = lima("2026-12-10T15:00:00");
const haceDias = (n: number) => new Date(HOY.getTime() - n * 24 * 3600 * 1000);

function item(p: Partial<SkuEnAlmacen>): SkuEnAlmacen {
  return {
    skuId: "A",
    almacenId: "TDA1",
    existencia: 3,
    costoPromedio: "33.333333",
    primerIngreso: lima("2026-08-01T10:00:00"),
    ultimaVenta: null,
    ...p,
  };
}

describe("stock parado (N = 90)", () => {
  it("SP-01 con 90 días justos ya es parado", () => {
    const r = stockParado([item({ ultimaVenta: lima("2026-09-11T18:00:00") })], HOY, 90);
    expect(r.parados).toEqual([
      expect.objectContaining({
        skuId: "A",
        almacenId: "TDA1",
        diasSinVenta: 90,
        valor: "100.00",
        demandaEn: [],
      }),
    ]);
  });

  it("SP-02 con 89 días no", () => {
    expect(
      stockParado([item({ ultimaVenta: lima("2026-09-12T09:00:00") })], HOY, 90).parados,
    ).toEqual([]);
  });

  it("SP-03 nunca vendió: cuenta desde el primer ingreso", () => {
    const r = stockParado(
      [item({ existencia: 5, costoPromedio: "40.000000", primerIngreso: haceDias(120) })],
      HOY,
      90,
    );
    expect(r.parados[0]).toMatchObject({ diasSinVenta: 120, valor: "200.00" });
  });

  it("SP-04 recién llegado no aparece", () => {
    expect(stockParado([item({ primerIngreso: haceDias(30) })], HOY, 90).parados).toEqual([]);
  });

  it("SP-05 vendió en la otra tienda: parado aquí con la sugerencia", () => {
    const r = stockParado(
      [
        item({ almacenId: "TDA1", ultimaVenta: haceDias(100), primerIngreso: haceDias(200) }),
        item({ almacenId: "TDA2", ultimaVenta: haceDias(10), primerIngreso: haceDias(200) }),
      ],
      HOY,
      90,
    );
    expect(r.parados).toHaveLength(1);
    expect(r.parados[0]).toMatchObject({ almacenId: "TDA1", demandaEn: ["TDA2"] });
  });

  it("SP-06 una transferencia no es venta (la entrada solo trae la última venta)", () => {
    const r = stockParado(
      [item({ ultimaVenta: haceDias(100), primerIngreso: haceDias(200) })],
      HOY,
      90,
    );
    expect(r.parados).toHaveLength(1);
  });

  it("SP-07 existencia 0 no aparece ni suma al inventario; una negativa es error de datos", () => {
    const r = stockParado(
      [item({ existencia: 0, primerIngreso: haceDias(200) }), item({ skuId: "B", existencia: -1 })],
      HOY,
      90,
    );
    expect(r.parados).toEqual([]);
    expect(r.totalInventario).toBe("0.00");
    expect(r.erroresDeDatos).toEqual([{ skuId: "B", almacenId: "TDA1", existencia: -1 }]);
  });

  it("SP-08 llegó por transferencia hace 20 días: en ese almacén no está parado", () => {
    expect(
      stockParado([item({ almacenId: "TDA2", primerIngreso: haceDias(20) })], HOY, 90).parados,
    ).toEqual([]);
  });

  it("SP-09 total parado y porcentaje del inventario", () => {
    const r = stockParado(
      [
        item({
          skuId: "A",
          existencia: 10,
          costoPromedio: "30.000000",
          primerIngreso: haceDias(200),
        }),
        item({ skuId: "B", existencia: 30, costoPromedio: "30.000000", ultimaVenta: haceDias(3) }),
      ],
      HOY,
      90,
    );
    expect(r).toMatchObject({
      totalParado: "300.00",
      totalInventario: "1200.00",
      porcentaje: "25.0",
    });
  });

  it("sin inventario no hay porcentaje", () => {
    expect(stockParado([], HOY, 90).porcentaje).toBeNull();
  });
});

function linea(p: Partial<LineaMargen>): LineaMargen {
  return {
    grupo: "Camisetas",
    tipo: "producto",
    documento: "venta",
    cantidad: 2,
    precioLista: "59.90",
    total: "119.80",
    base: "101.53",
    descuento: "0.00",
    costo: "50.00",
    ...p,
  };
}

describe("margen real", () => {
  it("MR-01 sin descuento", () => {
    expect(margenPorGrupo([linea({})]).get("Camisetas")).toMatchObject({
      unidades: 2,
      ventaNeta: "101.53",
      costo: "50.00",
      margen: "51.53",
      margenPct: "50.8",
      descuento: "0.00",
      descuentoPct: "0.0",
    });
  });

  it("MR-02 con descuento de 11.90", () => {
    const g = margenPorGrupo([linea({ total: "107.90", base: "91.44", descuento: "11.90" })]).get(
      "Camisetas",
    );
    expect(g).toMatchObject({
      ventaNeta: "91.44",
      margen: "41.44",
      margenPct: "45.3",
      descuento: "10.08",
      descuentoPct: "9.9",
    });
  });

  it("MR-03 la nota resta en su periodo, al costo original", () => {
    const g = margenPorGrupo([
      linea({
        documento: "nota",
        cantidad: 1,
        total: "53.95",
        base: "45.72",
        costo: "25.00",
        descuento: "0.00",
      }),
    ]).get("Camisetas");
    expect(g).toMatchObject({
      unidades: -1,
      ventaNeta: "-45.72",
      costo: "-25.00",
      margen: "-20.72",
    });
  });

  it("MR-04 costo 0: fuera del margen, listado aparte", () => {
    const g = margenPorGrupo([
      linea({}),
      linea({ costo: "0.00", base: "50.76", total: "59.90", cantidad: 1 }),
    ]).get("Camisetas");
    expect(g).toMatchObject({
      ventaNeta: "101.53",
      margen: "51.53",
      sinCosto: { unidades: 1, ventaNeta: "50.76" },
    });
  });

  it("MR-05 venta neta 0: margen sin porcentaje", () => {
    const g = margenPorGrupo([
      linea({}),
      linea({ documento: "nota", base: "101.53", costo: "50.00", total: "119.80" }),
    ]).get("Camisetas");
    expect(g).toMatchObject({ ventaNeta: "0.00", margen: "0.00", margenPct: null });
  });

  it("MR-06 una venta anulada no llega (la consulta la filtra); una lista vacía no tiene grupos", () => {
    expect(margenPorGrupo([]).size).toBe(0);
  });

  it("MR-07 el envío va aparte, como ingreso por envío", () => {
    const g = margenPorGrupo([
      linea({}),
      linea({
        tipo: "servicio",
        cantidad: 1,
        precioLista: "15.00",
        total: "15.00",
        base: "12.71",
        costo: "0.00",
      }),
    ]).get("Camisetas");
    expect(g).toMatchObject({
      ventaNeta: "101.53",
      ingresoEnvio: "12.71",
      sinCosto: { unidades: 0, ventaNeta: "0.00" },
    });
  });

  it("MR-08 cambio de talla: nota y venta nueva el mismo día", () => {
    const g = margenPorGrupo([
      linea({ documento: "nota", cantidad: 1, total: "59.90", base: "50.76", costo: "25.00" }),
      linea({ cantidad: 1, total: "59.90", base: "50.76", costo: "25.00" }),
    ]).get("Camisetas");
    expect(g).toMatchObject({ unidades: 0, ventaNeta: "0.00", margen: "0.00" });
  });

  it("MR-09 venta bajo costo: margen negativo", () => {
    const g = margenPorGrupo([
      linea({ cantidad: 1, total: "23.60", base: "20.00", costo: "25.00" }),
    ]).get("Camisetas");
    expect(g).toMatchObject({ margen: "-5.00", margenPct: "-25.0" });
  });

  it("IM-32 el ajuste por costeo de importación suma solo al costo, en su mes", () => {
    const ajuste = linea({
      documento: "ajuste_importacion",
      cantidad: 0,
      precioLista: "0.00",
      total: "0.00",
      base: "0.00",
      descuento: "0.00",
      costo: "100.80",
    });
    expect(margenPorGrupo([linea({}), ajuste]).get("Camisetas")).toMatchObject({
      unidades: 2,
      ventaNeta: "101.53",
      costo: "150.80",
      margen: "-49.27",
      ajusteImportacion: "100.80",
      descuento: "0.00",
      sinCosto: { unidades: 0, ventaNeta: "0.00" },
    });
    // Un mes sin ventas del SKU: solo el ajuste, sin porcentaje.
    expect(margenPorGrupo([ajuste]).get("Camisetas")).toMatchObject({
      unidades: 0,
      ventaNeta: "0.00",
      costo: "100.80",
      margen: "-100.80",
      margenPct: null,
    });
    // Un ajuste a la baja resta costo.
    expect(
      margenPorGrupo([linea({}), { ...ajuste, costo: "-16.00" }]).get("Camisetas"),
    ).toMatchObject({ costo: "34.00", ajusteImportacion: "-16.00" });
  });

  it("agrupa por la clave que se le dé y suma sin volver a redondear", () => {
    const m = margenPorGrupo([
      linea({}),
      linea({ grupo: "Zapatillas", base: "254.15", total: "299.90", cantidad: 1, costo: "150.00" }),
    ]);
    expect([...m.keys()].sort()).toEqual(["Camisetas", "Zapatillas"]);
  });
});

describe("curva de tallas", () => {
  const t = (talla: string, vendidas: number, existencia: number, costo = "30.000000") => ({
    talla,
    vendidas,
    existencia,
    costoPromedio: costo,
  });

  it("CT-01 menos de 10 unidades: pocos datos", () => {
    expect(curvaTallas([t("S", 4, 1), t("M", 5, 1)]).estado).toBe("pocos_datos");
  });

  it("CT-02 porcentajes y desajuste", () => {
    const c = curvaTallas([t("S", 2, 6), t("M", 5, 2), t("L", 3, 2)]);
    expect(c.estado).toBe("ok");
    expect(c.tallas.map((x) => [x.talla, x.pctVenta, x.pctStock, x.desajuste])).toEqual([
      ["S", "20.0", "60.0", "40.0"],
      ["M", "50.0", "20.0", "-30.0"],
      ["L", "30.0", "20.0", "-10.0"],
    ]);
  });

  it("CT-03 talla agotada con demanda", () => {
    const c = curvaTallas([t("S", 2, 6), t("M", 5, 2), t("L", 3, 0)]);
    expect(c.tallas.find((x) => x.talla === "L")?.agotadaConDemanda).toBe(true);
    expect(c.tallas.find((x) => x.talla === "S")?.agotadaConDemanda).toBe(false);
  });

  it("CT-04 todas las ventas en una talla", () => {
    const c = curvaTallas([t("S", 0, 3), t("M", 12, 3), t("L", 0, 3)]);
    expect(c.tallas.map((x) => x.pctVenta)).toEqual(["0.0", "100.0", "0.0"]);
  });

  it("CT-05 talla única no entra", () => {
    expect(curvaTallas([t("ÚNICA", 20, 5)]).estado).toBe("talla_unica");
  });

  it("CT-06 dinero en tallas que casi no se venden", () => {
    const c = curvaTallas([t("S", 10, 8), t("M", 10, 8), t("XL", 0, 4, "30.000000")]);
    expect(c.dineroEnTallasLentas).toBe("120.00");
  });

  it("sin stock del producto: % de stock nulo", () => {
    const c = curvaTallas([t("S", 5, 0), t("M", 5, 0)]);
    expect(c.tallas.map((x) => x.pctStock)).toEqual([null, null]);
  });
});

describe("margen con servicio de personalización (personalizacion.md, PZ-18)", () => {
  const linea = (l: Partial<LineaMargen>): LineaMargen => ({
    grupo: "g",
    tipo: "producto",
    documento: "venta",
    cantidad: 1,
    precioLista: "0",
    total: "0",
    base: "0",
    descuento: "0",
    costo: "0",
    ...l,
  });

  it("el servicio de una venta que regulariza un adelanto cuenta como producto; el envío no", () => {
    expect(tipoParaMargen("servicio", true)).toBe("producto");
    expect(tipoParaMargen("servicio", false)).toBe("servicio");
    expect(tipoParaMargen("producto", true)).toBe("producto");
  });

  it("PZ-18: 67.71 − prenda 25.00 − sublimado 8.00 = S/ 34.71", () => {
    const m = margenPorGrupo([
      linea({ precioLista: "59.90", total: "59.90", base: "50.76", costo: "25.00" }),
      linea({
        tipo: tipoParaMargen("servicio", true),
        precioLista: "20.00",
        total: "20.00",
        base: "16.95",
        costo: "8.00",
      }),
    ]).get("g");
    expect(m?.ventaNeta).toBe("67.71");
    expect(m?.costo).toBe("33.00");
    expect(m?.margen).toBe("34.71");
    expect(m?.ingresoEnvio).toBe("0.00");
  });
});
