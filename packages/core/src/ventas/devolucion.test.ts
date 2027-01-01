import { describe, expect, it } from "vitest";
import { aTexto, monto, sumar } from "../dinero";
import { calcularDevolucion, type LineaVendida } from ".";

// docs/modulos/pos.md, sección 9. Lima es UTC−5 todo el año.
const NADA_DEVUELTO = { cantidad: 0, total: "0.00", baseImponible: "0.00", igv: "0.00" };

/** 3 medias a S/ 12.90 con 10 %: total 34.90 (sección 5). */
const MEDIAS: LineaVendida = {
  ventaLineaId: "vl-medias",
  cantidad: 3,
  total: "34.90",
  baseImponible: "29.58",
  igv: "5.32",
  afectacionIgv: "10",
  costoUnitario: "6.500000",
  admiteCambio: true,
  esBolsa: false,
  descuentoMotivo: "cliente_frecuente",
  devuelto: NADA_DEVUELTO,
};

/** 7 camisetas a S/ 59.90, sin descuento. */
const CAMISETAS: LineaVendida = {
  ventaLineaId: "vl-camisetas",
  cantidad: 7,
  total: "419.30",
  baseImponible: "355.34",
  igv: "63.96",
  afectacionIgv: "10",
  costoUnitario: "20.000000",
  admiteCambio: true,
  esBolsa: false,
  descuentoMotivo: null,
  devuelto: NADA_DEVUELTO,
};

/** 1 de noviembre, 10:00 en Lima. */
const FECHA_VENTA = new Date("2026-11-01T15:00:00Z");
/** 16 de noviembre, 15:00 en Lima: el día 15 desde la venta. */
const DIA_15 = new Date("2026-11-16T20:00:00Z");

function devolver(
  pedido: { ventaLineaId: string; cantidad: number }[],
  cambios: Partial<Parameters<typeof calcularDevolucion>[0]> = {},
) {
  return calcularDevolucion({
    fechaVenta: FECHA_VENTA,
    lineasVendidas: [MEDIAS, CAMISETAS],
    pedido,
    motivo: "cambio",
    condicionesConfirmadas: true,
    ahora: DIA_15,
    ...cambios,
  });
}

describe("calcularDevolucion · cantidades y montos", () => {
  it("parcial sin descuento: la parte proporcional exacta, al costo de la venta", () => {
    expect(devolver([{ ventaLineaId: "vl-camisetas", cantidad: 2 }])).toMatchObject({
      tipo: "parcial",
      motivoNota: "07",
      total: "119.80",
      baseImponible: "101.53",
      igv: "18.27",
      lineas: [
        {
          ventaLineaId: "vl-camisetas",
          cantidad: 2,
          total: "119.80",
          baseImponible: "101.53",
          igv: "18.27",
          costoUnitario: "20.000000",
        },
      ],
    });
  });

  it("parcial de una línea con descuento: baja a múltiplo de S/ 0.10 (34.90 ÷ 3 = 11.633 → 11.60)", () => {
    expect(devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }]).lineas).toEqual([
      {
        ventaLineaId: "vl-medias",
        cantidad: 1,
        total: "11.60",
        baseImponible: "9.83",
        igv: "1.77",
        costoUnitario: "6.500000",
      },
    ]);
  });

  it("la segunda parcial que completa la línea lleva el resto", () => {
    const yaDevuelta: LineaVendida = {
      ...MEDIAS,
      devuelto: { cantidad: 1, total: "11.60", baseImponible: "9.83", igv: "1.77" },
    };
    expect(
      devolver([{ ventaLineaId: "vl-medias", cantidad: 2 }], {
        lineasVendidas: [yaDevuelta, CAMISETAS],
      }).lineas,
    ).toEqual([
      {
        ventaLineaId: "vl-medias",
        cantidad: 2,
        total: "23.30",
        baseImponible: "19.75",
        igv: "3.55",
        costoUnitario: "6.500000",
      },
    ]);
  });

  it("total: toda la venta de una vez, motivo SUNAT 06", () => {
    expect(
      devolver([
        { ventaLineaId: "vl-medias", cantidad: 3 },
        { ventaLineaId: "vl-camisetas", cantidad: 7 },
      ]),
    ).toMatchObject({
      tipo: "total",
      motivoNota: "06",
      total: "454.20",
      baseImponible: "384.92",
      igv: "69.28",
    });
  });

  it("más de lo vendido, o de lo que queda tras otra devolución: rechazada", () => {
    expect(() => devolver([{ ventaLineaId: "vl-medias", cantidad: 4 }])).toThrow(
      expect.objectContaining({ codigo: "CANTIDAD_EXCEDE" }),
    );
    const yaDevuelta: LineaVendida = {
      ...MEDIAS,
      devuelto: { cantidad: 2, total: "23.20", baseImponible: "19.66", igv: "3.54" },
    };
    expect(() =>
      devolver([{ ventaLineaId: "vl-medias", cantidad: 2 }], { lineasVendidas: [yaDevuelta] }),
    ).toThrow(expect.objectContaining({ codigo: "CANTIDAD_EXCEDE" }));
  });

  it("sin líneas, con cantidad inválida o con una línea que no es de la venta: rechazada", () => {
    expect(() => devolver([])).toThrow(expect.objectContaining({ codigo: "SIN_LINEAS" }));
    for (const cantidad of [0, -1, 1.5]) {
      expect(() => devolver([{ ventaLineaId: "vl-medias", cantidad }])).toThrow(
        expect.objectContaining({ codigo: "CANTIDAD_INVALIDA" }),
      );
    }
    expect(() => devolver([{ ventaLineaId: "vl-otra-venta", cantidad: 1 }])).toThrow(
      expect.objectContaining({ codigo: "LINEA_INVALIDA" }),
    );
  });
});

/** 20 cordones a S/ 0.05 cada uno: la línea vale S/ 1.00. */
const CORDONES: LineaVendida = {
  ventaLineaId: "vl-cordones",
  cantidad: 20,
  total: "1.00",
  baseImponible: "0.85",
  igv: "0.15",
  afectacionIgv: "10",
  costoUnitario: "0.020000",
  admiteCambio: true,
  esBolsa: false,
  descuentoMotivo: null,
  devuelto: NADA_DEVUELTO,
};

/** Decisión del 2026-11-27 (opción A): una devolución parcial cuya línea sale en S/ 0.00 se rechaza.
 *  La parte proporcional baja a múltiplo de S/ 0.10; si queda en cero, la nota de crédito sería de
 *  S/ 0.00 y SUNAT no la admite. Se pide devolver más unidades o la línea completa. */
describe("calcularDevolucion · monto mínimo de S/ 0.10 por línea", () => {
  const devolverCordones = (cantidad: number, linea: LineaVendida = CORDONES) =>
    devolver([{ ventaLineaId: linea.ventaLineaId, cantidad }], { lineasVendidas: [linea] });

  it("1 de 20 cordones (S/ 0.05) sale en S/ 0.00: rechazada, y el mensaje dice cómo seguir", () => {
    expect(() => devolverCordones(1)).toThrow(
      expect.objectContaining({
        codigo: "DEVOLUCION_BAJO_MINIMO",
        message: expect.stringContaining("S/ 0.10") as unknown,
      }),
    );
  });

  it("en el borde: 2 de 20 cordones valen justo S/ 0.10 y pasan", () => {
    expect(devolverCordones(2).lineas).toMatchObject([{ cantidad: 2, total: "0.10" }]);
  });

  it("un céntimo por debajo del borde: 1 de 10 unidades de una línea de S/ 0.99 (0.099) se rechaza", () => {
    const linea: LineaVendida = { ...CORDONES, cantidad: 10, total: "0.99" };
    expect(() => devolverCordones(1, linea)).toThrow(
      expect.objectContaining({ codigo: "DEVOLUCION_BAJO_MINIMO" }),
    );
  });

  it("en el borde: 1 de 10 unidades de una línea de S/ 1.00 vale justo S/ 0.10 y pasa", () => {
    const linea: LineaVendida = { ...CORDONES, cantidad: 10, total: "1.00" };
    expect(devolverCordones(1, linea).lineas).toMatchObject([{ cantidad: 1, total: "0.10" }]);
  });

  it("devolver la línea completa siempre pasa: lleva el total, aunque sea chico (S/ 0.10)", () => {
    const linea: LineaVendida = {
      ...CORDONES,
      cantidad: 9,
      total: "0.10",
      baseImponible: "0.08",
      igv: "0.02",
    };
    expect(() => devolverCordones(1, linea)).toThrow(
      expect.objectContaining({ codigo: "DEVOLUCION_BAJO_MINIMO" }),
    );
    expect(devolverCordones(9, linea).lineas).toMatchObject([{ cantidad: 9, total: "0.10" }]);
  });

  it("la devolución que completa una línea ya devuelta en parte también pasa", () => {
    const yaDevuelta: LineaVendida = {
      ...CORDONES,
      devuelto: { cantidad: 19, total: "0.90", baseImponible: "0.76", igv: "0.14" },
    };
    expect(devolverCordones(1, yaDevuelta).lineas).toMatchObject([{ cantidad: 1, total: "0.10" }]);
  });

  it("si una sola línea del pedido queda bajo el mínimo, se rechaza todo el pedido", () => {
    expect(() =>
      devolver(
        [
          { ventaLineaId: "vl-camisetas", cantidad: 2 },
          { ventaLineaId: "vl-cordones", cantidad: 1 },
        ],
        { lineasVendidas: [CAMISETAS, CORDONES] },
      ),
    ).toThrow(expect.objectContaining({ codigo: "DEVOLUCION_BAJO_MINIMO" }));
  });

  it("no cambia lo ya aprobado: una parcial normal sigue igual", () => {
    expect(devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }]).lineas).toMatchObject([
      { total: "11.60" },
    ]);
  });
});

// Regla y casos aprobados por Andrés el 2027-01-01 (pos.md, sección 9).
describe("calcularDevolucion · el IGV al devolver de una en una", () => {
  /** Devuelve la línea entera, de una unidad por vez, y da los montos de cada devolución. */
  function deUnaEnUna(venta: { cantidad: number; total: string; base: string; igv: string }) {
    let devuelto: LineaVendida["devuelto"] = NADA_DEVUELTO;
    const montos: { total: string; baseImponible: string; igv: string }[] = [];
    for (let i = 0; i < venta.cantidad; i++) {
      const linea: LineaVendida = {
        ...CAMISETAS,
        cantidad: venta.cantidad,
        total: venta.total,
        baseImponible: venta.base,
        igv: venta.igv,
        devuelto,
      };
      const r = devolver([{ ventaLineaId: linea.ventaLineaId, cantidad: 1 }], {
        lineasVendidas: [linea],
      });
      montos.push({ total: r.total, baseImponible: r.baseImponible, igv: r.igv });
      const suma = (campo: "total" | "baseImponible" | "igv") =>
        aTexto(sumar(monto(devuelto[campo]), monto(r[campo])));
      devuelto = {
        cantidad: i + 1,
        total: suma("total"),
        baseImponible: suma("baseImponible"),
        igv: suma("igv"),
      };
    }
    // Todas las devoluciones juntas dan lo vendido.
    expect(devuelto).toEqual({
      cantidad: venta.cantidad,
      total: venta.total,
      baseImponible: venta.base,
      igv: venta.igv,
    });
    return montos;
  }

  it("10 unidades por S/ 1.00: 0.02 y 0.01 alternados, nunca negativo", () => {
    const montos = deUnaEnUna({ cantidad: 10, total: "1.00", base: "0.85", igv: "0.15" });
    expect(montos.map((m) => m.igv)).toEqual([
      ...["0.02", "0.01", "0.02", "0.01", "0.02"],
      ...["0.01", "0.02", "0.01", "0.02", "0.01"],
    ]);
    expect(montos.every((m) => m.total === "0.10")).toBe(true);
  });

  it("4 unidades por S/ 0.40: la última ya no sale con IGV 0.00", () => {
    const montos = deUnaEnUna({ cantidad: 4, total: "0.40", base: "0.34", igv: "0.06" });
    expect(montos.map((m) => m.igv)).toEqual(["0.02", "0.01", "0.02", "0.01"]);
  });

  it("3 prendas por S/ 179.70: el céntimo de redondeo pasa a la segunda", () => {
    const montos = deUnaEnUna({ cantidad: 3, total: "179.70", base: "152.29", igv: "27.41" });
    expect(montos).toEqual([
      { total: "59.90", baseImponible: "50.76", igv: "9.14" },
      { total: "59.90", baseImponible: "50.77", igv: "9.13" },
      { total: "59.90", baseImponible: "50.76", igv: "9.14" },
    ]);
  });

  it("3 medias por S/ 34.90: igual que antes", () => {
    const montos = deUnaEnUna({ cantidad: 3, total: "34.90", base: "29.58", igv: "5.32" });
    expect(montos).toEqual([
      { total: "11.60", baseImponible: "9.83", igv: "1.77" },
      { total: "11.60", baseImponible: "9.83", igv: "1.77" },
      { total: "11.70", baseImponible: "9.92", igv: "1.78" },
    ]);
  });
});

describe("calcularDevolucion · plazo de 15 días", () => {
  it("el día 15 (hasta las 23:59 en Lima): permitida", () => {
    const dia15Noche = new Date("2026-11-17T04:59:00Z"); // 16 nov, 23:59 en Lima
    expect(() =>
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], { ahora: dia15Noche }),
    ).not.toThrow();
  });

  it("el día 16: rechazada", () => {
    const dia16 = new Date("2026-11-17T05:30:00Z"); // 17 nov, 00:30 en Lima
    expect(() => devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], { ahora: dia16 })).toThrow(
      expect.objectContaining({ codigo: "PLAZO_VENCIDO" }),
    );
  });
});

describe("calcularDevolucion · nota de crédito de un caso de garantía (garantias.md 6.1)", () => {
  const meses = new Date("2027-03-02T15:00:00Z");
  it("GS-31: el caso reemplaza los 15 días por el plazo de la garantía", () => {
    expect(() =>
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], { ahora: meses, motivo: "falla" }),
    ).toThrow(expect.objectContaining({ codigo: "PLAZO_VENCIDO" }));
    expect(
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], {
        ahora: meses,
        motivo: "falla",
        porGarantia: true,
      }).lineas,
    ).toHaveLength(1);
  });

  it("por garantía solo con motivo falla", () => {
    expect(() =>
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], { porGarantia: true }),
    ).toThrow(expect.objectContaining({ codigo: "MOTIVO_INVALIDO" }));
  });
});

describe("calcularDevolucion · condiciones, productos sin cambio y falla", () => {
  const sinCambio: LineaVendida = { ...MEDIAS, admiteCambio: false };

  it("producto sin cambio (medias, ropa interior): rechazada", () => {
    expect(() =>
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], { lineasVendidas: [sinCambio] }),
    ).toThrow(expect.objectContaining({ codigo: "PRODUCTO_SIN_CAMBIO" }));
  });

  it("el mismo producto con motivo falla: permitida", () => {
    expect(() =>
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], {
        lineasVendidas: [sinCambio],
        motivo: "falla",
      }),
    ).not.toThrow();
  });

  it("sin confirmar las condiciones: rechazada; con falla no hace falta", () => {
    expect(() =>
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], { condicionesConfirmadas: false }),
    ).toThrow(expect.objectContaining({ codigo: "CONDICIONES_NO_CONFIRMADAS" }));
    expect(() =>
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], {
        condicionesConfirmadas: false,
        motivo: "falla",
      }),
    ).not.toThrow();
  });
});

describe("calcularDevolucion · vencimiento del saldo", () => {
  const liquidacion: LineaVendida = { ...MEDIAS, descuentoMotivo: "liquidacion" };

  it("vence a los 15 días de la devolución: vale hasta el 1 de diciembre a las 23:59 en Lima", () => {
    expect(devolver([{ ventaLineaId: "vl-camisetas", cantidad: 1 }]).saldoVenceEn).toEqual(
      new Date("2026-12-02T05:00:00Z"),
    );
  });

  it("línea vendida en liquidación: el saldo vence ese mismo día", () => {
    expect(
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], { lineasVendidas: [liquidacion] })
        .saldoVenceEn,
    ).toEqual(new Date("2026-11-17T05:00:00Z"));
  });

  it("si la devolución mezcla liquidación con otra línea, vence ese mismo día", () => {
    expect(
      devolver(
        [
          { ventaLineaId: "vl-medias", cantidad: 1 },
          { ventaLineaId: "vl-camisetas", cantidad: 1 },
        ],
        { lineasVendidas: [liquidacion, CAMISETAS] },
      ).saldoVenceEn,
    ).toEqual(new Date("2026-11-17T05:00:00Z"));
  });

  it("liquidación con falla: no aplica la exclusión, vence a los 15 días", () => {
    expect(
      devolver([{ ventaLineaId: "vl-medias", cantidad: 1 }], {
        lineasVendidas: [liquidacion],
        motivo: "falla",
      }).saldoVenceEn,
    ).toEqual(new Date("2026-12-02T05:00:00Z"));
  });
});
