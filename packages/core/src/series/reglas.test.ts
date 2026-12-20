// Casos aprobados de número de serie (docs/modulos/garantias.md, secciones 4 y 13.1–13.2;
// aprobada 2026-12-19). Reloj «Pulso X2» (marca Kova, controla serie). Solo la parte de regla
// pura: el kardex, los candados y la persistencia se prueban en la integración de la 10.5c.
import { describe, expect, it } from "vitest";
import {
  compararToma,
  cuadreDeSeries,
  normalizarSerie,
  recibirSeriesDeTransferencia,
  siguienteEstadoSerie,
  validarActivacionSerie,
  validarAprobacionToma,
  validarDesactivacionSerie,
  validarDespacho,
  validarSeriesDeDevolucion,
  validarSeriesDeMovimiento,
  validarSeriesDeSalida,
  validarSeriesNuevas,
  type UbicacionSerie,
} from "./reglas";

function codigoDe(f: () => unknown): string | undefined {
  try {
    f();
  } catch (e) {
    return (e as { codigo?: string }).codigo;
  }
  return undefined;
}

const PULSO = "producto-pulso-x2";
const OTRO_RELOJ = "producto-otro-reloj";
const CEN = "almacen-cen";
const TDA1 = "almacen-tda1";

const ubicaciones = (datos: Record<string, UbicacionSerie>): ReadonlyMap<string, UbicacionSerie> =>
  new Map(Object.entries(datos));

describe("4.1 Normalización", () => {
  it("GS-01: «sn-0001 » se guarda como SN-0001; quita espacios y guiones de los bordes", () => {
    expect(normalizarSerie("sn-0001 ")).toBe("SN-0001");
    expect(normalizarSerie("  -sn-0002- ")).toBe("SN-0002");
    expect(normalizarSerie("SN-0003")).toBe("SN-0003");
    expect(normalizarSerie("ab/12-cd")).toBe("AB/12-CD");
  });
  it("GS-05: «AB» (2 caracteres) o con «#» es SERIE_INVALIDA", () => {
    expect(codigoDe(() => normalizarSerie("AB"))).toBe("SERIE_INVALIDA");
    expect(codigoDe(() => normalizarSerie("SN#0001"))).toBe("SERIE_INVALIDA");
    expect(codigoDe(() => normalizarSerie(" -- "))).toBe("SERIE_INVALIDA");
    expect(codigoDe(() => normalizarSerie("SN 0001"))).toBe("SERIE_INVALIDA");
  });
  it("de 4 a 40 caracteres", () => {
    expect(normalizarSerie("ABCD")).toBe("ABCD");
    expect(codigoDe(() => normalizarSerie("ABC"))).toBe("SERIE_INVALIDA");
    expect(normalizarSerie("A".repeat(40))).toBe("A".repeat(40));
    expect(codigoDe(() => normalizarSerie("A".repeat(41)))).toBe("SERIE_INVALIDA");
  });
});

describe("4.2 Tantas series como unidades", () => {
  it("GS-01: recepción de 3 con 3 series: las devuelve normalizadas", () => {
    expect(validarSeriesDeMovimiento(3, ["sn-0001 ", "SN-0002", "SN-0003"])).toEqual([
      "SN-0001",
      "SN-0002",
      "SN-0003",
    ]);
  });
  it("GS-02: recepción de 3 escaneando solo 2: SERIES_INCOMPLETAS", () => {
    expect(codigoDe(() => validarSeriesDeMovimiento(3, ["SN-0001", "SN-0002"]))).toBe(
      "SERIES_INCOMPLETAS",
    );
    expect(codigoDe(() => validarSeriesDeMovimiento(1, ["SN-0001", "SN-0002"]))).toBe(
      "SERIES_INCOMPLETAS",
    );
  });
  it("GS-16: ajuste dañado de 1 sin elegir serie: SERIES_INCOMPLETAS", () => {
    expect(codigoDe(() => validarSeriesDeMovimiento(1, []))).toBe("SERIES_INCOMPLETAS");
  });
  it("la misma serie dos veces en un movimiento (ya normalizada): SERIE_DUPLICADA", () => {
    expect(codigoDe(() => validarSeriesDeMovimiento(2, ["sn-0001", "SN-0001 "]))).toBe(
      "SERIE_DUPLICADA",
    );
  });
});

describe("4.1 Unicidad por producto (GS-P3)", () => {
  const existentes = [
    { productoId: PULSO, serie: "SN-0001" },
    { productoId: PULSO, serie: "SN-0002" },
  ];
  it("GS-03: un Pulso X2 con SN-0002, que ya existe: SERIE_DUPLICADA", () => {
    expect(codigoDe(() => validarSeriesNuevas(PULSO, ["sn-0002"], existentes))).toBe(
      "SERIE_DUPLICADA",
    );
  });
  it("GS-04: otro modelo con SN-0002 entra", () => {
    expect(validarSeriesNuevas(OTRO_RELOJ, ["SN-0002"], existentes)).toEqual(["SN-0002"]);
  });
});

describe("4.3 Salidas: la serie debe estar en_stock en ese almacén", () => {
  const series = ubicaciones({
    "SN-0001": { estado: "en_stock", almacenId: TDA1 },
    "SN-0003": { estado: "en_stock", almacenId: CEN },
    "SN-0004": { estado: "vendida", almacenId: null },
  });
  it("GS-08: venta de SN-0001 en TDA1 pasa", () => {
    expect(validarSeriesDeSalida(TDA1, 1, ["sn-0001"], series)).toEqual(["SN-0001"]);
  });
  it("GS-09: venta en TDA1 de SN-0003, que está en CEN: SERIE_NO_DISPONIBLE", () => {
    expect(codigoDe(() => validarSeriesDeSalida(TDA1, 1, ["SN-0003"], series))).toBe(
      "SERIE_NO_DISPONIBLE",
    );
  });
  it("GS-10: la segunda caja ve SN-0004 ya vendida: SERIE_NO_DISPONIBLE", () => {
    expect(codigoDe(() => validarSeriesDeSalida(TDA1, 1, ["SN-0004"], series))).toBe(
      "SERIE_NO_DISPONIBLE",
    );
  });
  it("una serie que no existe: SERIE_NO_DISPONIBLE", () => {
    expect(codigoDe(() => validarSeriesDeSalida(TDA1, 1, ["SN-9999"], series))).toBe(
      "SERIE_NO_DISPONIBLE",
    );
  });
  it("GS-16: ajuste dañado sin elegir serie: SERIES_INCOMPLETAS", () => {
    expect(codigoDe(() => validarSeriesDeSalida(TDA1, 1, [], series))).toBe("SERIES_INCOMPLETAS");
  });
});

describe("4.2 Estados de una serie", () => {
  it("GS-01: un ingreso crea la serie en_stock", () => {
    expect(siguienteEstadoSerie(null, "ingreso")).toBe("en_stock");
  });
  it("GS-06: enviar la pasa a en_transito; recibir, a en_stock", () => {
    expect(siguienteEstadoSerie("en_stock", "envio_transferencia")).toBe("en_transito");
    expect(siguienteEstadoSerie("en_transito", "recepcion_transferencia")).toBe("en_stock");
  });
  it("GS-08 y GS-13: la venta y el despacho la dejan vendida", () => {
    expect(siguienteEstadoSerie("en_stock", "venta")).toBe("vendida");
  });
  it("GS-15: la anulación la devuelve en_stock", () => {
    expect(siguienteEstadoSerie("vendida", "anulacion")).toBe("en_stock");
  });
  it("devolución a la venta: en_stock; devolución a garantía: en_garantia", () => {
    expect(siguienteEstadoSerie("vendida", "devolucion")).toBe("en_stock");
    expect(siguienteEstadoSerie("vendida", "ingreso_garantia")).toBe("en_garantia");
  });
  it("GS-16: el ajuste de salida la deja baja; también desde el almacén de garantía", () => {
    expect(siguienteEstadoSerie("en_stock", "ajuste_salida")).toBe("baja");
    expect(siguienteEstadoSerie("en_garantia", "ajuste_salida")).toBe("baja");
  });
  it("GS-33: el proveedor se la lleva: devuelta_proveedor", () => {
    expect(siguienteEstadoSerie("en_garantia", "salida_garantia_proveedor")).toBe(
      "devuelta_proveedor",
    );
  });
  it("una transición imposible es SERIE_NO_DISPONIBLE (vender una vendida)", () => {
    expect(codigoDe(() => siguienteEstadoSerie("vendida", "venta"))).toBe("SERIE_NO_DISPONIBLE");
    expect(codigoDe(() => siguienteEstadoSerie("baja", "envio_transferencia"))).toBe(
      "SERIE_NO_DISPONIBLE",
    );
    expect(codigoDe(() => siguienteEstadoSerie("en_stock", "ingreso"))).toBe("SERIE_DUPLICADA");
  });
});

describe("4.3 Transferencias", () => {
  it("GS-06: se enviaron SN-0001 y SN-0002 y llegó SN-0001: SN-0002 queda en tránsito", () => {
    expect(recibirSeriesDeTransferencia(["SN-0001", "SN-0002"], ["sn-0001"])).toEqual({
      reciben: ["SN-0001"],
      faltantes: ["SN-0002"],
      sobrantes: [],
    });
  });
  it("GS-07: SN-0003, que no venía, no entra (sobrante)", () => {
    expect(
      recibirSeriesDeTransferencia(["SN-0001", "SN-0002"], ["SN-0001", "SN-0002", "SN-0003"]),
    ).toEqual({ reciben: ["SN-0001", "SN-0002"], faltantes: [], sobrantes: ["SN-0003"] });
  });
});

describe("4.3 Devolución", () => {
  it("GS-14: escanear SN-0007 (de otra venta) al devolver SN-0001: SERIE_NO_ES_DE_LA_VENTA", () => {
    expect(codigoDe(() => validarSeriesDeDevolucion(1, ["SN-0007"], ["SN-0001"]))).toBe(
      "SERIE_NO_ES_DE_LA_VENTA",
    );
  });
  it("la serie de la venta vuelve", () => {
    expect(validarSeriesDeDevolucion(1, ["sn-0001"], ["SN-0001", "SN-0002"])).toEqual(["SN-0001"]);
  });
  it("devolver 1 sin escanear: SERIES_INCOMPLETAS", () => {
    expect(codigoDe(() => validarSeriesDeDevolucion(1, [], ["SN-0001"]))).toBe(
      "SERIES_INCOMPLETAS",
    );
  });
});

describe("4.2 y 4.4 Cuadre y pedidos por chat o web", () => {
  it("GS-11: pagado desde CEN (2 series, existencia 1, 1 por asignar): cuadra", () => {
    expect(cuadreDeSeries({ seriesEnStock: 2, existencia: 1, porAsignar: 1 })).toEqual({
      cuadra: true,
      diferencia: 0,
    });
  });
  it("GS-13: despachado con SN-0005: 1 = 1 + 0", () => {
    expect(cuadreDeSeries({ seriesEnStock: 1, existencia: 1, porAsignar: 0 })).toEqual({
      cuadra: true,
      diferencia: 0,
    });
  });
  it("una serie de más o de menos no cuadra y dice cuánto", () => {
    expect(cuadreDeSeries({ seriesEnStock: 3, existencia: 1, porAsignar: 1 })).toEqual({
      cuadra: false,
      diferencia: 1,
    });
    expect(cuadreDeSeries({ seriesEnStock: 1, existencia: 1, porAsignar: 1 }).diferencia).toBe(-1);
  });
  it("GS-12: despachar sin escanear la serie: SERIES_INCOMPLETAS", () => {
    expect(
      codigoDe(() => validarDespacho([{ controlaSerie: true, cantidad: 1, series: [] }])),
    ).toBe("SERIES_INCOMPLETAS");
  });
  it("GS-13: despachar con SN-0005 pasa; una línea sin serie no pide nada", () => {
    expect(() =>
      validarDespacho([
        { controlaSerie: true, cantidad: 1, series: ["SN-0005"] },
        { controlaSerie: false, cantidad: 3, series: [] },
      ]),
    ).not.toThrow();
  });
});

describe("4.5 Tomas", () => {
  it("GS-17: sistema SN-0010 y SN-0011; se escanean SN-0010 y SN-0099 (no existe)", () => {
    const r = compararToma({
      almacenId: TDA1,
      escaneadas: ["SN-0010", "sn-0099"],
      ubicaciones: ubicaciones({
        "SN-0010": { estado: "en_stock", almacenId: TDA1 },
        "SN-0011": { estado: "en_stock", almacenId: TDA1 },
      }),
    });
    expect(r).toEqual({
      faltantes: ["SN-0011"],
      sobrantes: ["SN-0099"],
      enOtroLugar: [],
      vendidas: [],
      cantidadFinal: 2,
    });
    expect(() => validarAprobacionToma(r)).not.toThrow();
  });
  it("GS-18: SN-0020 figura en CEN: no se ajusta y el ajuste no se aprueba", () => {
    const r = compararToma({
      almacenId: TDA1,
      escaneadas: ["SN-0020", "SN-0021"],
      ubicaciones: ubicaciones({
        "SN-0020": { estado: "en_stock", almacenId: CEN },
        "SN-0021": { estado: "en_transito", almacenId: "almacen-transito" },
      }),
    });
    expect(r.enOtroLugar).toEqual(["SN-0020", "SN-0021"]);
    expect(r.sobrantes).toEqual([]);
    expect(codigoDe(() => validarAprobacionToma(r))).toBe("SERIE_EN_OTRO_ALMACEN");
  });
  it("una serie vendida que aparece no se ajusta: se lista para revisar la venta", () => {
    const r = compararToma({
      almacenId: TDA1,
      escaneadas: ["SN-0030"],
      ubicaciones: ubicaciones({ "SN-0030": { estado: "vendida", almacenId: null } }),
    });
    expect(r).toEqual({
      faltantes: [],
      sobrantes: [],
      enOtroLugar: [],
      vendidas: ["SN-0030"],
      cantidadFinal: 0,
    });
  });
  it("escanear dos veces la misma serie cuenta 1", () => {
    const r = compararToma({
      almacenId: TDA1,
      escaneadas: ["SN-0010", "sn-0010 "],
      ubicaciones: ubicaciones({ "SN-0010": { estado: "en_stock", almacenId: TDA1 } }),
    });
    expect(r.cantidadFinal).toBe(1);
  });
});

describe("4.6 Activación y desactivación (GS-P4)", () => {
  const existencias = [
    { almacenId: TDA1, cantidad: 4 },
    { almacenId: CEN, cantidad: 2 },
  ];
  const series = (n: number, desde: number) =>
    Array.from({ length: n }, (_, i) => `SN-${String(desde + i).padStart(4, "0")}`);

  it("GS-19: 4 en TDA1 y 2 en CEN con 4 y 2 series: 6 series en_stock de origen inicial", () => {
    const r = validarActivacionSerie({
      existencias,
      seriesPorAlmacen: [
        { almacenId: TDA1, series: series(4, 1) },
        { almacenId: CEN, series: series(2, 5) },
      ],
      unidadesEnTransito: 0,
      pedidosSinDespachar: 0,
    });
    expect(r).toHaveLength(6);
    expect(r[0]).toEqual({
      almacenId: TDA1,
      serie: "SN-0001",
      estado: "en_stock",
      origen: "inicial",
    });
    expect(r.filter((s) => s.almacenId === CEN).map((s) => s.serie)).toEqual([
      "SN-0005",
      "SN-0006",
    ]);
  });
  it("producto sin stock: se activa sin series", () => {
    expect(
      validarActivacionSerie({
        existencias: [{ almacenId: TDA1, cantidad: 0 }],
        seriesPorAlmacen: [],
        unidadesEnTransito: 0,
        pedidosSinDespachar: 0,
      }),
    ).toEqual([]);
  });
  it("GS-20: 3 series en TDA1 (tiene 4): SERIES_NO_CUADRAN", () => {
    expect(
      codigoDe(() =>
        validarActivacionSerie({
          existencias,
          seriesPorAlmacen: [
            { almacenId: TDA1, series: series(3, 1) },
            { almacenId: CEN, series: series(2, 5) },
          ],
          unidadesEnTransito: 0,
          pedidosSinDespachar: 0,
        }),
      ),
    ).toBe("SERIES_NO_CUADRAN");
  });
  it("series en un almacén sin stock: SERIES_NO_CUADRAN", () => {
    expect(
      codigoDe(() =>
        validarActivacionSerie({
          existencias: [{ almacenId: TDA1, cantidad: 1 }],
          seriesPorAlmacen: [
            { almacenId: TDA1, series: ["SN-0001"] },
            { almacenId: CEN, series: ["SN-0002"] },
          ],
          unidadesEnTransito: 0,
          pedidosSinDespachar: 0,
        }),
      ),
    ).toBe("SERIES_NO_CUADRAN");
  });
  it("la misma serie en dos almacenes: SERIE_DUPLICADA", () => {
    expect(
      codigoDe(() =>
        validarActivacionSerie({
          existencias: [
            { almacenId: TDA1, cantidad: 1 },
            { almacenId: CEN, cantidad: 1 },
          ],
          seriesPorAlmacen: [
            { almacenId: TDA1, series: ["SN-0001"] },
            { almacenId: CEN, series: ["sn-0001"] },
          ],
          unidadesEnTransito: 0,
          pedidosSinDespachar: 0,
        }),
      ),
    ).toBe("SERIE_DUPLICADA");
  });
  it("GS-21: 1 en tránsito o un pedido pagado sin despachar: PRODUCTO_EN_MOVIMIENTO", () => {
    const base = {
      existencias,
      seriesPorAlmacen: [
        { almacenId: TDA1, series: series(4, 1) },
        { almacenId: CEN, series: series(2, 5) },
      ],
    };
    expect(
      codigoDe(() =>
        validarActivacionSerie({ ...base, unidadesEnTransito: 1, pedidosSinDespachar: 0 }),
      ),
    ).toBe("PRODUCTO_EN_MOVIMIENTO");
    expect(
      codigoDe(() =>
        validarActivacionSerie({ ...base, unidadesEnTransito: 0, pedidosSinDespachar: 1 }),
      ),
    ).toBe("PRODUCTO_EN_MOVIMIENTO");
  });
  it("GS-22: desactivar con 2 unidades en stock: PRODUCTO_CON_STOCK", () => {
    expect(
      codigoDe(() =>
        validarDesactivacionSerie({
          unidadesEnStock: 2,
          unidadesEnTransito: 0,
          casosAbiertos: 0,
          motivo: "Ya no se vende",
        }),
      ),
    ).toBe("PRODUCTO_CON_STOCK");
    expect(
      codigoDe(() =>
        validarDesactivacionSerie({
          unidadesEnStock: 0,
          unidadesEnTransito: 1,
          casosAbiertos: 0,
          motivo: "Ya no se vende",
        }),
      ),
    ).toBe("PRODUCTO_CON_STOCK");
  });
  it("desactivar con un caso abierto o sin motivo no se puede; sin stock ni casos, sí", () => {
    expect(
      codigoDe(() =>
        validarDesactivacionSerie({
          unidadesEnStock: 0,
          unidadesEnTransito: 0,
          casosAbiertos: 1,
          motivo: "Ya no se vende",
        }),
      ),
    ).toBe("GARANTIAS_ABIERTAS");
    expect(
      codigoDe(() =>
        validarDesactivacionSerie({
          unidadesEnStock: 0,
          unidadesEnTransito: 0,
          casosAbiertos: 0,
          motivo: "  ",
        }),
      ),
    ).toBe("MOTIVO_REQUERIDO");
    expect(() =>
      validarDesactivacionSerie({
        unidadesEnStock: 0,
        unidadesEnTransito: 0,
        casosAbiertos: 0,
        motivo: "Ya no se vende",
      }),
    ).not.toThrow();
  });
});
