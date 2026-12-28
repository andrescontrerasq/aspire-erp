import { describe, expect, it } from "vitest";
import {
  calcularDevolucion,
  calcularLineaBolsa,
  calcularLineaVenta,
  repartirDescuentoTotal,
  repartirSinBolsas,
  resumenBolsas,
  sinBolsas,
  tarifaIcbperVigente,
  totalesVentaConBolsas,
  validarAnulacion,
  validarClienteComprobante,
  type ClienteDeVenta,
  type LineaVendida,
  type TarifaIcbper,
} from ".";
import { lineaComisionable } from "../comisiones";
import { aplicarCupon, type LineaParaCupon } from "../cupones";
import {
  PARAMETROS_PUNTOS_POR_DEFECTO as PUNTOS,
  puntosGanados,
  repartirCanje,
  topeCanje,
} from "../puntos";

// docs/modulos/bolsas.md, sección 4: casos BO-01 a BO-11 (aprobados por Andrés el 2026-12-28).
// Bolsa plástica a S/ 0.20 con IGV; ICBPER S/ 0.50 por bolsa.

const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });

const bolsas = (cantidad: number) =>
  calcularLineaBolsa({ cantidad, precioUnitario: "0.20", tarifaIcbper: "0.50" });

const producto = (precioUnitario: string, porcentaje?: string) =>
  calcularLineaVenta({
    cantidad: 1,
    precioUnitario,
    afectacionIgv: "10",
    descuento: porcentaje ? { tipo: "porcentaje", valor: porcentaje } : null,
  });

describe("línea de bolsa y totales de la venta", () => {
  it("BO-01: polo de S/ 59.90 y 1 bolsa; el ICBPER va aparte de la base y del IGV", () => {
    expect(bolsas(1)).toEqual({
      bruto: "0.20",
      descuento: "0.00",
      baseImponible: "0.17",
      igv: "0.03",
      impuestoBolsas: "0.50",
      total: "0.70",
      valorUnitario: "0.169492",
    });
    expect(totalesVentaConBolsas([producto("59.90"), bolsas(1)])).toEqual({
      bruto: "60.10",
      descuento: "0.00",
      baseImponible: "50.93",
      igv: "9.17",
      impuestoBolsas: "0.50",
      total: "60.60",
    });
  });

  it("BO-02: 3 bolsas en una venta", () => {
    expect(bolsas(3)).toMatchObject({
      baseImponible: "0.51",
      igv: "0.09",
      impuestoBolsas: "1.50",
      total: "2.10",
    });
  });

  it("BO-03: sin bolsa plástica (o con bolsa de papel, que no es línea) no hay ICBPER", () => {
    expect(totalesVentaConBolsas([producto("59.90")])).toMatchObject({
      impuestoBolsas: "0.00",
      total: "59.90",
    });
  });

  it("rechaza una cantidad, un precio o una tarifa que no valen", () => {
    expect(() => bolsas(0)).toThrow(codigo("CANTIDAD_INVALIDA"));
    expect(() =>
      calcularLineaBolsa({ cantidad: 1, precioUnitario: "0.00", tarifaIcbper: "0.50" }),
    ).toThrow(codigo("PRECIO_INVALIDO"));
    for (const tarifaIcbper of ["0.00", "-0.50", "0.505"]) {
      expect(() =>
        calcularLineaBolsa({ cantidad: 1, precioUnitario: "0.20", tarifaIcbper }),
      ).toThrow(codigo("TARIFA_ICBPER_INVALIDA"));
    }
  });
});

describe("tarifa del ICBPER por fecha (regla 4)", () => {
  // La segunda tarifa es inventada: solo prueba el cambio de vigencia.
  const historial: TarifaIcbper[] = [
    { vigenteDesde: "2027-02-01", monto: "0.60" },
    { vigenteDesde: "2026-01-01", monto: "0.50" },
  ];

  it("usa la que rige el día de la venta en Lima", () => {
    // 31 de enero, 23:59:59 en Lima; un segundo después ya es 1 de febrero.
    expect(tarifaIcbperVigente(historial, new Date("2027-02-01T04:59:59Z"))).toBe("0.50");
    expect(tarifaIcbperVigente(historial, new Date("2027-02-01T05:00:00Z"))).toBe("0.60");
  });

  it("sin tarifa vigente no se vende la bolsa", () => {
    expect(() => tarifaIcbperVigente(historial, new Date("2025-12-31T15:00:00Z"))).toThrow(
      codigo("SIN_TARIFA_ICBPER"),
    );
  });
});

describe("descuentos, cupones, puntos y comisión", () => {
  const POLO = { id: "polo", bruto: "100.00", total: "100.00", esBolsa: false };
  const SHORT = { id: "short", bruto: "50.00", total: "50.00", esBolsa: false };
  const BOLSA = { id: "bolsa", bruto: "0.20", total: "0.70", esBolsa: true };

  it("BO-04: 10 % a la venta de un polo de S/ 100.00 con 1 bolsa", () => {
    const reparto = repartirSinBolsas(
      [BOLSA, POLO],
      (l) => repartirDescuentoTotal(l, "90.00").lineas,
    );
    expect(reparto).toEqual([null, { total: "90.00", descuento: "10.00" }]);
    expect(totalesVentaConBolsas([bolsas(1), producto("100.00", "10")])).toMatchObject({
      descuento: "10.00",
      impuestoBolsas: "0.50",
      total: "90.70",
    });
  });

  it("no hay nada que descontar si solo hay bolsas", () => {
    expect(() => repartirSinBolsas([BOLSA], () => [])).toThrow(codigo("SOLO_BOLSAS"));
  });

  const lineaCupon = (precioUnitario: string, esBolsa: boolean): LineaParaCupon => ({
    cantidad: 1,
    precioUnitario,
    afectacionIgv: "10",
    categorias: [],
    marcaId: null,
    enLiquidacion: false,
    descuentoManual: null,
    costoPromedio: "0.10",
    esBolsa,
  });
  const cupon = (compraMinima: string | null) => ({
    tipo: "monto_fijo" as const,
    valor: "15.00",
    alcance: "pedido" as const,
    categoriaId: null,
    marcaId: null,
    compraMinima,
    topeDescuento: null,
    aprobadoBajoCosto: false,
  });

  it("BO-05: el cupón se reparte solo entre los demás productos", () => {
    const r = aplicarCupon({
      cupon: cupon(null),
      canal: "tienda",
      lineas: [lineaCupon("100.00", false), lineaCupon("0.20", true), lineaCupon("50.00", false)],
      envio: null,
    });
    expect(r).toMatchObject({
      aplicado: true,
      descuentoTotal: "15.00",
      lineas: [
        { participa: true, montos: { total: "90.00" } },
        { participa: false, motivo: "bolsa" },
        { participa: true, montos: { total: "45.00" } },
      ],
    });
  });

  it("BO-05: la bolsa no ayuda a llegar a la compra mínima, y sola no usa cupón", () => {
    const usar = (lineas: LineaParaCupon[], minima: string | null) => () =>
      aplicarCupon({ cupon: cupon(minima), canal: "tienda", lineas, envio: null });
    expect(usar([lineaCupon("99.90", false), lineaCupon("0.20", true)], "100.00")).toThrow(
      codigo("CUPON_MINIMO"),
    );
    expect(usar([lineaCupon("0.20", true)], null)).toThrow(codigo("CUPON_SIN_ALCANCE"));
  });

  it("BO-05: el canje de puntos se topa y se reparte solo entre los demás productos", () => {
    const lineas = [POLO, BOLSA, SHORT];
    // 30 % de S/ 150.00, no de S/ 150.70.
    expect(
      topeCanje(
        sinBolsas(lineas).map((l) => l.total),
        PUNTOS,
      ),
    ).toEqual({ monto: "45.00", puntos: 2250 });
    expect(
      repartirSinBolsas(lineas, (l) =>
        repartirCanje(
          l.map((x) => x.total),
          "3.00",
        ),
      ),
    ).toEqual(["2.00", null, "1.00"]);
  });

  it("BO-06: un polo de S/ 59.90 y 1 bolsa ganan 59 puntos, no 60", () => {
    const lineas = [
      { total: "59.90", esBolsa: false },
      { total: "0.70", esBolsa: true },
    ];
    const venta = {
      tipoComprobante: "03",
      fecha: new Date("2026-12-28T15:00:00Z"),
      lineasProducto: sinBolsas(lineas).map((l) => l.total),
    };
    const cuenta = { inscritoEn: new Date("2026-12-01T15:00:00Z"), retiradoEn: null };
    expect(puntosGanados(venta, cuenta, PUNTOS)).toBe(59);
  });

  it("regla 5: la bolsa no da comisión", () => {
    const linea = {
      tipo: "producto" as const,
      canal: "tienda" as const,
      ventaAnulada: false,
      conVendedora: true,
      bajoCosto: false,
      enLiquidacion: false,
      base: "0.17",
    };
    expect(lineaComisionable({ ...linea, esBolsa: true })).toBeNull();
    expect(lineaComisionable({ ...linea, esBolsa: false })).not.toBeNull();
  });
});

describe("BO-07: el ICBPER cuenta para el límite de S/ 700.00", () => {
  const VARIOS: ClienteDeVenta = {
    tipoDocumento: "0",
    numeroDocumento: "",
    nombre: "VARIOS",
    direccion: null,
  };
  // S/ 699.29 no es un precio de caja (no es múltiplo de S/ 0.10): se prueba el total.
  const linea = (total: string) => ({ ...producto("699.30"), total });
  const cobrar = (totalProducto: string) => {
    const { total } = totalesVentaConBolsas([linea(totalProducto), bolsas(1)]);
    return {
      total,
      validar: () => validarClienteComprobante({ tipo: "03", total, cliente: VARIOS }),
    };
  };

  it("S/ 699.99 no pide documento", () => {
    const { total, validar } = cobrar("699.29");
    expect(total).toBe("699.99");
    expect(validar).not.toThrow();
  });

  it("S/ 700.00 lo pide", () => {
    const { total, validar } = cobrar("699.30");
    expect(total).toBe("700.00");
    expect(validar).toThrow(codigo("CLIENTE_REQUERIDO"));
  });
});

describe("devolución y anulación", () => {
  const FECHA = new Date("2026-12-28T15:00:00Z");
  const comun = {
    cantidad: 1,
    afectacionIgv: "10" as const,
    admiteCambio: true,
    descuentoMotivo: null,
    devuelto: { cantidad: 0, total: "0.00", baseImponible: "0.00", igv: "0.00" },
  };
  const VENTA: LineaVendida[] = [
    {
      ...comun,
      ventaLineaId: "polo",
      total: "59.90",
      baseImponible: "50.76",
      igv: "9.14",
      costoUnitario: "25.000000",
      esBolsa: false,
    },
    {
      ...comun,
      ventaLineaId: "bolsa",
      total: "0.70",
      baseImponible: "0.17",
      igv: "0.03",
      costoUnitario: "0.100000",
      esBolsa: true,
    },
  ];
  const devolver = (ids: string[], motivo: "cambio" | "falla") =>
    calcularDevolucion({
      fechaVenta: FECHA,
      lineasVendidas: VENTA,
      pedido: ids.map((ventaLineaId) => ({ ventaLineaId, cantidad: 1 })),
      motivo,
      condicionesConfirmadas: true,
      ahora: FECHA,
    });

  it("BO-08: devuelve el polo; nota 07 por S/ 59.90, sin la bolsa ni su impuesto", () => {
    const d = devolver(["polo"], "cambio");
    expect(d).toMatchObject({
      tipo: "parcial",
      motivoNota: "07",
      total: "59.90",
      baseImponible: "50.76",
      igv: "9.14",
    });
    expect(d.lineas.map((l) => l.ventaLineaId)).toEqual(["polo"]);
  });

  it("BO-10: devolver la bolsa se rechaza, sola o con lo demás, también por falla", () => {
    expect(() => devolver(["bolsa"], "cambio")).toThrow(codigo("BOLSA_SIN_DEVOLUCION"));
    expect(() => devolver(["polo", "bolsa"], "falla")).toThrow(codigo("BOLSA_SIN_DEVOLUCION"));
  });

  // El reingreso de la bolsa al kardex es del servicio: se prueba en integración en la B2.
  it("BO-09: la venta con bolsa se puede anular y su impuesto deja de contar", () => {
    expect(() =>
      validarAnulacion({
        venta: {
          estado: "completada",
          turnoCajaId: "turno",
          fecha: FECHA,
          pagadaConNota: false,
          conDevoluciones: false,
        },
        turnoAbiertoId: "turno",
        ahora: FECHA,
      }),
    ).not.toThrow();
    expect(resumenBolsas([{ cantidad: 1, impuestoBolsas: "0.50", ventaAnulada: true }])).toEqual({
      bolsas: 0,
      impuesto: "0.00",
    });
  });
});

describe("BO-11: reporte del mes", () => {
  it("120 bolsas vendidas y 2 en ventas anuladas: 118 bolsas y S/ 59.00", () => {
    const vendidas = Array.from({ length: 40 }, () => ({
      cantidad: 3,
      impuestoBolsas: "1.50",
      ventaAnulada: false,
    }));
    vendidas[0] = { cantidad: 1, impuestoBolsas: "0.50", ventaAnulada: false };
    const anuladas = [{ cantidad: 2, impuestoBolsas: "1.00", ventaAnulada: true }];
    expect(resumenBolsas([...vendidas, ...anuladas])).toEqual({ bolsas: 118, impuesto: "59.00" });
  });

  it("suma el impuesto guardado en cada línea, aunque la tarifa cambie", () => {
    expect(
      resumenBolsas([
        { cantidad: 1, impuestoBolsas: "0.50", ventaAnulada: false },
        { cantidad: 1, impuestoBolsas: "0.60", ventaAnulada: false },
      ]),
    ).toEqual({ bolsas: 2, impuesto: "1.10" });
  });

  it("un mes sin bolsas da cero", () => {
    expect(resumenBolsas([])).toEqual({ bolsas: 0, impuesto: "0.00" });
  });
});
