import { describe, expect, it } from "vitest";
import {
  cargoDeGasto,
  cargosDeLaDua,
  costear,
  costoProvisional,
  diferenciaDeCambio,
  fobLineaEnSoles,
  frenteACompraLocal,
  indicadoresImportacion,
  liquidarSku,
  margenAlPrecioDeLista,
  montoAlCosto,
  recibirContraExpediente,
  repartirEntreAlmacenes,
  repartirMayorResiduo,
  validarGastoNuevo,
  validarLiquidacion,
  type Cargo,
  type DuaImportacion,
  type ExpedienteParaLiquidar,
  type GastoImportacion,
  type LineaParaCosteo,
  type SaldoAlmacen,
} from ".";
import { aplicarMovimiento } from "../inventario";
import { aTexto, dividir, monto, restar, sumar } from "../dinero";

// docs/modulos/importaciones.md, sección 12 (aprobada por Andrés el 2026-12-19).
// Ejemplo base IM-000001: Fábrica Ningbo, USD, tipo de cambio de la DUA 3.750.
const TC_DUA = "3.750";
const A = "sku-a-pelota";
const B = "sku-b-guantes";
const C = "sku-c-tobillera";

const LINEAS: LineaParaCosteo[] = [
  { skuId: A, cantidad: 200, cantidadRecibida: 200, fobUnitario: "4.00" },
  { skuId: B, cantidad: 100, cantidadRecibida: 100, fobUnitario: "9.00" },
  { skuId: C, cantidad: 300, cantidadRecibida: 300, fobUnitario: "1.00" },
];

function gasto(datos: Partial<GastoImportacion> & Pick<GastoImportacion, "concepto">) {
  const base = datos.base ?? "0.00";
  return {
    id: `g-${datos.concepto}`,
    comprobante: "factura",
    moneda: "PEN",
    tipoCambio: null,
    igv: "0.00",
    total: base,
    metodo: "fob",
    estimado: false,
    ...datos,
    base,
  } satisfies GastoImportacion;
}

const FLETE = gasto({ concepto: "flete", moneda: "USD", tipoCambio: TC_DUA, base: "400.00" });
const SEGURO = gasto({ concepto: "seguro", moneda: "USD", tipoCambio: TC_DUA, base: "20.00" });
const AGENTE = gasto({
  concepto: "agente_aduanas",
  base: "500.00",
  igv: "90.00",
  total: "590.00",
});
const ALMACEN = gasto({ concepto: "almacen", base: "380.00", igv: "68.40", total: "448.40" });
const TRANSPORTE = gasto({
  concepto: "transporte_local",
  base: "300.00",
  igv: "54.00",
  total: "354.00",
  metodo: "cantidad",
});

const DUA: DuaImportacion = {
  tipoCambio: TC_DUA,
  series: [{ numero: 1, adValorem: "544.50", skuIds: null }],
  tasaDespacho: "0.00",
  igv: "1539.12",
  ipm: "192.39",
  percepcion: "397.29",
};

function cargos(dua: DuaImportacion, gastos: GastoImportacion[]): Cargo[] {
  return [...cargosDeLaDua(dua), ...gastos.map(cargoDeGasto).filter((c): c is Cargo => c !== null)];
}

const porSku = <T extends { skuId: string }>(filas: readonly T[], sku: string): T => {
  const fila = filas.find((f) => f.skuId === sku);
  if (!fila) throw new Error(`sin ${sku}`);
  return fila;
};

const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });

describe("12.1 · conversión y qué entra al costo", () => {
  it("IM-01: 200 × USD 4.00 con TC 3.750 → USD 800.00 → S/ 3,000.00", () => {
    expect(fobLineaEnSoles(200, "4.00", "USD", "3.750")).toEqual({
      enMoneda: "800.00",
      soles: "3000.00",
    });
  });

  it("IM-02: 7 × USD 1.33 con TC 3.751 → USD 9.31 → S/ 34.92", () => {
    expect(fobLineaEnSoles(7, "1.33", "USD", "3.751")).toEqual({
      enMoneda: "9.31",
      soles: "34.92",
    });
  });

  it("en soles no se convierte", () => {
    expect(fobLineaEnSoles(3, "10.005", "PEN", null)).toEqual({
      enMoneda: "30.02",
      soles: "30.02",
    });
  });

  it("en dólares sin tipo de cambio no se convierte", () => {
    expect(() => fobLineaEnSoles(1, "1.00", "USD", null)).toThrow(codigo("TIPO_CAMBIO_INVALIDO"));
  });

  it("IM-03: flete de USD 400.00 con el TC de su comprobante (3.760), no el de la DUA", () => {
    expect(montoAlCosto({ ...FLETE, tipoCambio: "3.760" })).toBe("1504.00");
  });

  it("IM-04: IGV, IPM y percepción de la DUA no entran al costo", () => {
    const deLaDua = cargosDeLaDua(DUA);
    expect(deLaDua.map((c) => c.monto)).toEqual(["544.50", "0.00"]);
    expect(aTexto(sumar(...deLaDua.map((c) => monto(c.monto))))).toBe("544.50");
  });

  it("IM-05: agente con factura, S/ 500.00 + IGV 90.00 → al costo 500.00", () => {
    expect(montoAlCosto(AGENTE)).toBe("500.00");
  });

  it("IM-06: estiba de S/ 50.00 sin comprobante → al costo todo lo pagado", () => {
    expect(
      montoAlCosto(gasto({ concepto: "estiba", comprobante: "ninguno", total: "50.00" })),
    ).toBe("50.00");
  });

  it("gasto local con boleta: al costo el total pagado", () => {
    expect(
      montoAlCosto(gasto({ concepto: "transporte_local", comprobante: "boleta", total: "118.00" })),
    ).toBe("118.00");
  });

  it("IM-07: la comisión bancaria de USD 35.00 no entra al costo", () => {
    const comision = gasto({
      concepto: "comision_bancaria",
      moneda: "USD",
      tipoCambio: TC_DUA,
      base: "35.00",
    });
    expect(montoAlCosto(comision)).toBeNull();
    expect(cargoDeGasto(comision)).toBeNull();
  });

  it("IM-08: pagar con TC 3.780 no cambia el costo; S/ 60.00 de pérdida de cambio", () => {
    expect(
      diferenciaDeCambio({
        fobEnMoneda: "2000.00",
        moneda: "USD",
        tipoCambioDua: "3.750",
        tipoCambioPago: "3.780",
      }),
    ).toEqual({
      fobSoles: "7500.00",
      pagadoSoles: "7560.00",
      monto: "60.00",
      resultado: "perdida",
    });
  });

  it("IM-08 al revés: pagar con un TC menor es ganancia", () => {
    expect(
      diferenciaDeCambio({
        fobEnMoneda: "2000.00",
        moneda: "USD",
        tipoCambioDua: "3.750",
        tipoCambioPago: "3.740",
      }),
    ).toMatchObject({ monto: "20.00", resultado: "ganancia" });
  });
});

describe("12.2 · prorrateo y redondeo", () => {
  const FOB = ["3000.00", "3375.00", "1125.00"];

  it("IM-09: flete S/ 1,500.00 por FOB → 600.00 · 675.00 · 225.00", () => {
    expect(repartirMayorResiduo("1500.00", FOB)).toEqual(["600.00", "675.00", "225.00"]);
  });

  it("IM-10: ad valorem 544.50 por FOB → el céntimo va a la mayor base (B)", () => {
    expect(repartirMayorResiduo("544.50", FOB)).toEqual(["217.80", "245.03", "81.67"]);
  });

  it("IM-11: transporte S/ 300.00 por cantidad → 100.00 · 50.00 · 150.00", () => {
    expect(repartirMayorResiduo("300.00", ["200", "100", "300"])).toEqual([
      "100.00",
      "50.00",
      "150.00",
    ]);
  });

  it("IM-12: S/ 100.00 entre tres bases iguales → el céntimo va a la primera línea", () => {
    expect(repartirMayorResiduo("100.00", ["5", "5", "5"])).toEqual(["33.34", "33.33", "33.33"]);
  });

  it("un monto negativo se reparte con el mismo cuadre", () => {
    expect(repartirMayorResiduo("-100.00", ["1", "1", "1"])).toEqual([
      "-33.34",
      "-33.33",
      "-33.33",
    ]);
  });

  it("sin base no se puede prorratear", () => {
    expect(() => repartirMayorResiduo("10.00", ["0", "0"])).toThrow(
      codigo("SIN_BASE_DE_PRORRATEO"),
    );
  });

  it("IM-13: liquidación con los seis gastos (S/ 3,299.50 al costo)", () => {
    const lineas = costear({
      moneda: "USD",
      tipoCambioDua: TC_DUA,
      lineas: LINEAS,
      cargos: cargos(DUA, [FLETE, SEGURO, AGENTE, ALMACEN, TRANSPORTE]),
    });
    expect(lineas.map((l) => [l.skuId, l.costoLinea, l.costoUnitario])).toEqual([
      [A, "4299.80", "21.499000"],
      [B, "4774.78", "47.747800"],
      [C, "1724.92", "5.749733"],
    ]);
    const total = sumar(...lineas.map((l) => monto(l.costoLinea)));
    expect(aTexto(total)).toBe("10799.50");
  });

  it("IM-14: 300 × 5.749733 redondea a 1,724.92: cuadra con el costo de la línea", () => {
    const [, , c] = costear({
      moneda: "USD",
      tipoCambioDua: TC_DUA,
      lineas: LINEAS,
      cargos: cargos(DUA, [FLETE, SEGURO, AGENTE, ALMACEN, TRANSPORTE]),
    });
    const ingreso = aplicarMovimiento(
      { almacenId: "central", skuId: C, cantidad: 0, costoPromedio: null },
      { tipo: "ingreso_compra", cantidad: 300, costoUnitario: c!.costoUnitario },
    );
    expect(ingreso.movimiento.costoTotal).toBe("1724.92");
  });

  it("IM-15: dos series; el ad valorem de la serie 1 solo entre A y B", () => {
    const dua: DuaImportacion = {
      ...DUA,
      series: [
        { numero: 1, adValorem: "459.00", skuIds: [A, B] },
        { numero: 2, adValorem: "0.00", skuIds: [C] },
      ],
    };
    const lineas = costear({
      moneda: "USD",
      tipoCambioDua: TC_DUA,
      lineas: LINEAS,
      cargos: cargosDeLaDua(dua),
    });
    expect(lineas.map((l) => l.partes[0])).toEqual(["216.00", "243.00", "0.00"]);
    expect(lineas.map((l) => l.costoLinea)).toEqual(["3216.00", "3618.00", "1125.00"]);
  });

  it("una serie con un SKU que no es del expediente es un error", () => {
    const dua: DuaImportacion = {
      ...DUA,
      series: [{ numero: 1, adValorem: "10.00", skuIds: ["otro"] }],
    };
    expect(() =>
      costear({ moneda: "USD", tipoCambioDua: TC_DUA, lineas: LINEAS, cargos: cargosDeLaDua(dua) }),
    ).toThrow(codigo("SKU_AJENO_AL_EXPEDIENTE"));
  });

  it("IM-16: la multa de aduana se registra pero no se prorratea ni entra al costo", () => {
    const multa = gasto({ concepto: "multa", base: "200.00" });
    expect(montoAlCosto(multa)).toBeNull();
    expect(cargoDeGasto(multa)).toBeNull();
  });
});

describe("12.3 · recepción y costo provisional", () => {
  const EMITIDO = { estado: "emitida" as const, tieneDua: true };
  const AVANCE = [
    { skuId: A, cantidad: 200, recibido: 0 },
    { skuId: B, cantidad: 100, recibido: 0 },
    { skuId: C, cantidad: 300, recibido: 0 },
  ];

  it("IM-17: no se recibe sin DUA registrada", () => {
    expect(() =>
      recibirContraExpediente({ ...EMITIDO, tieneDua: false }, AVANCE, [
        { skuId: A, cantidad: 10 },
      ]),
    ).toThrow(codigo("SIN_DUA"));
  });

  it("solo se recibe un expediente emitido o recibido en parte", () => {
    expect(() =>
      recibirContraExpediente({ estado: "por_liberar", tieneDua: true }, AVANCE, [
        { skuId: A, cantidad: 10 },
      ]),
    ).toThrow(codigo("EXPEDIENTE_NO_SE_RECIBE"));
  });

  it("IM-18: costo provisional con el agente estimado y sin almacén ni transporte", () => {
    const agenteEstimado = { ...AGENTE, estimado: true };
    const provisional = costoProvisional({
      moneda: "USD",
      tipoCambioDua: TC_DUA,
      lineas: LINEAS.map((l) => ({ ...l, cantidadRecibida: 0 })),
      cargos: cargos(DUA, [FLETE, SEGURO, agenteEstimado]),
    });
    const a = porSku(provisional, A);
    // (3,000.00 + 600.00 + 30.00 + 217.80 + 200.00) ÷ 200
    expect(a.costoLinea).toBe("4047.80");
    expect(a.costoUnitario).toBe("20.239000");
  });

  it("IM-19: llegan 120 de las 200 de A: entran a 20.239000 = 2,428.68; queda recibida_parcial", () => {
    const r = recibirContraExpediente(EMITIDO, AVANCE, [{ skuId: A, cantidad: 120 }]);
    expect(r.entra).toEqual([{ skuId: A, cantidad: 120 }]);
    expect(r.estadoOrden).toBe("recibida_parcial");
    const ingreso = aplicarMovimiento(
      { almacenId: "central", skuId: A, cantidad: 0, costoPromedio: null },
      { tipo: "ingreso_compra", cantidad: 120, costoUnitario: "20.239000" },
    );
    expect(ingreso.movimiento.costoTotal).toBe("2428.68");
  });

  it("IM-20: llegan 210 de A (la factura dice 200): entran 200; las 10 de más no", () => {
    const r = recibirContraExpediente(EMITIDO, AVANCE, [{ skuId: A, cantidad: 210 }]);
    expect(r.entra).toEqual([{ skuId: A, cantidad: 200 }]);
    expect(r.excedentes).toEqual([{ skuId: A, cantidad: 10 }]);
  });
});

describe("12.4 · liquidación y ajuste de costo", () => {
  // A entró completa (200) a 20.239000 = 4,047.80; costo final 4,299.80 (IM-13): D = +252.00.
  const saldo = (
    almacenId: string,
    cantidad: number,
    costoPromedio = "20.239000",
    esCentral = almacenId === "central",
  ): SaldoAlmacen => ({ almacenId, nombre: almacenId, esCentral, cantidad, costoPromedio });

  const skuA = (saldos: SaldoAlmacen[], costoFinal = "4299.80") => ({
    skuId: A,
    cantidadRecibida: 200,
    costoIngresado: "4047.80",
    costoFinal,
    saldos,
  });

  it("IM-21: sin ventas: +252.00 en el central, promedio → 21.499000; al costo de ventas 0.00", () => {
    const r = liquidarSku(skuA([saldo("central", 200)]));
    expect(r).toMatchObject({
      diferencia: "252.00",
      unidadesAplicadas: 200,
      parteStock: "252.00",
      parteCostoVentas: "0.00",
    });
    expect(r.ajustes).toEqual([
      {
        almacenId: "central",
        unidades: 200,
        monto: "252.00",
        promedioAnterior: "20.239000",
        promedioNuevo: "21.499000",
      },
    ]);
  });

  it("IM-22: vendidas 80, quedan 120: al stock 151.20 y al costo de ventas 100.80", () => {
    const r = liquidarSku(skuA([saldo("central", 120)]));
    expect(r.parteStock).toBe("151.20");
    expect(r.parteCostoVentas).toBe("100.80");
    expect(r.ajustes[0]?.promedioNuevo).toBe("21.499000");
  });

  it("IM-23: central 60, Tienda 1 40 y tránsito 30: 75.60 · 50.40 · 37.80; ventas 88.20", () => {
    const r = liquidarSku(
      skuA([saldo("central", 60), saldo("tienda-1", 40), saldo("transito", 30)]),
    );
    expect(r.unidadesAplicadas).toBe(130);
    expect(r.parteStock).toBe("163.80");
    expect(r.ajustes.map((a) => [a.almacenId, a.monto, a.promedioNuevo])).toEqual([
      ["central", "75.60", "21.499000"],
      ["tienda-1", "50.40", "21.499000"],
      ["transito", "37.80", "21.499000"],
    ]);
    expect(r.parteCostoVentas).toBe("88.20");
    expect(aTexto(sumar(monto(r.parteStock), monto(r.parteCostoVentas)))).toBe("252.00");
  });

  it("IM-24: stock previo; quedan 90 de 100 importadas: 135.00 al stock, 15.00 a ventas", () => {
    const r = liquidarSku({
      skuId: A,
      cantidadRecibida: 100,
      costoIngresado: "2000.00",
      costoFinal: "2150.00",
      saldos: [saldo("central", 90, "19.333333")],
    });
    expect(r).toMatchObject({
      unidadesAplicadas: 90,
      parteStock: "135.00",
      parteCostoVentas: "15.00",
    });
    expect(r.ajustes[0]?.promedioNuevo).toBe("20.833333");
  });

  it("IM-25: quedan 140 (más que las 100 importadas): se aplica a 100", () => {
    const r = liquidarSku({
      skuId: A,
      cantidadRecibida: 100,
      costoIngresado: "2000.00",
      costoFinal: "2150.00",
      saldos: [saldo("central", 140, "19.333333")],
    });
    expect(r).toMatchObject({
      unidadesAplicadas: 100,
      parteStock: "150.00",
      parteCostoVentas: "0.00",
    });
    expect(r.ajustes[0]?.promedioNuevo).toBe("20.404762");
  });

  it("IM-26: el agente real baja 40.00: −24.00 al stock y −16.00 a ventas", () => {
    const r = liquidarSku(skuA([saldo("central", 120)], "4007.80"));
    expect(r).toMatchObject({
      diferencia: "-40.00",
      parteStock: "-24.00",
      parteCostoVentas: "-16.00",
    });
    expect(r.ajustes[0]?.promedioNuevo).toBe("20.039000");
  });

  it("IM-27: se vendieron las 200: ningún ajuste de kardex; los 252.00 van a ventas", () => {
    const r = liquidarSku(skuA([saldo("central", 0)]));
    expect(r.ajustes).toEqual([]);
    expect(r.parteStock).toBe("0.00");
    expect(r.parteCostoVentas).toBe("252.00");
  });

  it("IM-28: −15.00 contra un valor en stock de 10.00: promedio 0; −5.00 pasa a ventas", () => {
    const r = liquidarSku({
      skuId: A,
      cantidadRecibida: 10,
      costoIngresado: "25.00",
      costoFinal: "10.00",
      saldos: [saldo("central", 10, "1.000000")],
    });
    expect(r.ajustes).toEqual([
      {
        almacenId: "central",
        unidades: 10,
        monto: "-10.00",
        promedioAnterior: "1.000000",
        promedioNuevo: "0.000000",
      },
    ]);
    expect(r.parteStock).toBe("-10.00");
    expect(r.parteCostoVentas).toBe("-5.00");
  });

  it("IM-29: +100.00 entre central, Tienda 1 y Tienda 2 con 1 u: el céntimo va al central", () => {
    const reparto = repartirEntreAlmacenes("100.00", [
      { almacenId: "t2", nombre: "Tienda 2", esCentral: false, cantidad: 1, costoPromedio: "1" },
      { almacenId: "t1", nombre: "Tienda 1", esCentral: false, cantidad: 1, costoPromedio: "1" },
      { almacenId: "c", nombre: "Central", esCentral: true, cantidad: 1, costoPromedio: "1" },
    ]);
    expect(reparto).toEqual([
      { almacenId: "c", monto: "33.34" },
      { almacenId: "t1", monto: "33.33" },
      { almacenId: "t2", monto: "33.33" },
    ]);
  });

  it("reparto: con empate de residuo gana el de más unidades, aunque no sea el central", () => {
    // 0.02 entre 1 u y 3 u: exactos 0.005 y 0.015; los dos con residuo de medio céntimo.
    const reparto = repartirEntreAlmacenes("0.02", [
      { almacenId: "c", nombre: "Central", esCentral: true, cantidad: 1, costoPromedio: "1" },
      { almacenId: "t2", nombre: "Tienda 2", esCentral: false, cantidad: 3, costoPromedio: "1" },
    ]);
    expect(reparto).toEqual([
      { almacenId: "c", monto: "0.00" },
      { almacenId: "t2", monto: "0.02" },
    ]);
  });

  it("IM-30: Tienda 1 con 3 u a 10.000000 recibe +100.00 → 43.333333", () => {
    const r = liquidarSku({
      skuId: A,
      cantidadRecibida: 3,
      costoIngresado: "30.00",
      costoFinal: "130.00",
      saldos: [saldo("tienda-1", 3, "10.000000")],
    });
    expect(r.ajustes[0]).toMatchObject({ monto: "100.00", promedioNuevo: "43.333333" });
  });

  it("la suma del stock y del costo de ventas es siempre exactamente D", () => {
    const r = liquidarSku(
      skuA([saldo("central", 7), saldo("tienda-1", 11), saldo("tienda-2", 13)], "4300.01"),
    );
    const suma = sumar(...r.ajustes.map((a) => monto(a.monto)), monto(r.parteCostoVentas));
    expect(aTexto(suma)).toBe(r.diferencia);
    expect(aTexto(sumar(...r.ajustes.map((a) => monto(a.monto))))).toBe(r.parteStock);
  });
});

describe("12.5 · requisitos para liquidar", () => {
  const CREADOR = "u-compras";
  const LISTO: ExpedienteParaLiquidar = {
    estado: "recibida",
    pendienteCerrado: false,
    tieneDua: true,
    creadoPor: CREADOR,
    gastos: [
      { estimado: false, reemplazadoPor: null },
      { estimado: true, reemplazadoPor: "g-real" },
    ],
  };

  it("un expediente recibido, con DUA y sin estimados vigentes se liquida", () => {
    expect(() => validarLiquidacion(LISTO, { id: "u-gerente" })).not.toThrow();
  });

  it("IM-33: con el agente aún estimado → GASTO_ESTIMADO_PENDIENTE", () => {
    expect(() =>
      validarLiquidacion(
        { ...LISTO, gastos: [{ estimado: true, reemplazadoPor: null }] },
        { id: "u-gerente" },
      ),
    ).toThrow(codigo("GASTO_ESTIMADO_PENDIENTE"));
  });

  it("IM-34: llegaron 190 de A y se cerró lo pendiente: base 190; el FOB de las 10 va al costo de A", () => {
    expect(() =>
      validarLiquidacion(
        { ...LISTO, estado: "recibida_parcial", pendienteCerrado: true },
        { id: "u-gerente" },
      ),
    ).not.toThrow();

    const lineas = costear({
      moneda: "USD",
      tipoCambioDua: TC_DUA,
      lineas: LINEAS.map((l) => (l.skuId === A ? { ...l, cantidadRecibida: 190 } : l)),
      cargos: cargos(DUA, [FLETE, TRANSPORTE]),
    });
    const a = porSku(lineas, A);
    expect(a.fobSoles).toBe("3000.00");
    expect(a.baseFobSoles).toBe("2850.00");
    expect(aTexto(restar(monto(a.fobSoles), monto(a.baseFobSoles)))).toBe("150.00");
    // El transporte por cantidad usa las 190 recibidas: 300 × 190 / 590.
    expect(a.partes[3]).toBe("96.61");
    expect(a.costoUnitario).toBe(aTexto(dividir(monto(a.costoLinea), monto("190")), 6));
  });

  it("recibido en parte sin cerrar lo pendiente no se liquida", () => {
    expect(() =>
      validarLiquidacion({ ...LISTO, estado: "recibida_parcial" }, { id: "u-gerente" }),
    ).toThrow(codigo("EXPEDIENTE_NO_RECIBIDO"));
  });

  it("sin DUA no se liquida", () => {
    expect(() => validarLiquidacion({ ...LISTO, tieneDua: false }, { id: "u-gerente" })).toThrow(
      codigo("SIN_DUA"),
    );
  });

  it("IM-45: de C no llegó nada: su FOB pagado (S/ 1,125.00) se reparte por FOB recibido entre A y B", () => {
    const lineas = costear({
      moneda: "USD",
      tipoCambioDua: TC_DUA,
      lineas: LINEAS.map((l) => (l.skuId === C ? { ...l, cantidadRecibida: 0 } : l)),
      cargos: [],
    });
    // 1,125.00 × 3,000 / 6,375 = 529.41176… y × 3,375 / 6,375 = 595.58823…: el céntimo va a B.
    expect(lineas.map((l) => [l.skuId, l.parteFaltantes, l.costoLinea, l.costoUnitario])).toEqual([
      [A, "529.41", "3529.41", "17.647050"],
      [B, "595.59", "3970.59", "39.705900"],
    ]);
    const total = sumar(...lineas.map((l) => monto(l.costoLinea)));
    expect(aTexto(total)).toBe("7500.00");
  });

  it("IM-45: la línea que no llegó no recibe cargos; se reparten entre las que llegaron", () => {
    const lineas = costear({
      moneda: "USD",
      tipoCambioDua: TC_DUA,
      lineas: LINEAS.map((l) => (l.skuId === C ? { ...l, cantidadRecibida: 0 } : l)),
      cargos: cargos(DUA, [FLETE]),
    });
    // Flete 1,500.00 por FOB recibido 3,000 / 3,375.
    expect(lineas.map((l) => l.partes[2])).toEqual(["705.88", "794.12"]);
    expect(porSku(lineas, A).parteFaltantes).toBe("529.41");
  });

  it("con lo recibido en parte no hay faltante que repartir (IM-34 sigue igual)", () => {
    const lineas = costear({ moneda: "USD", tipoCambioDua: TC_DUA, lineas: LINEAS, cargos: [] });
    expect(lineas.map((l) => l.parteFaltantes)).toEqual(["0.00", "0.00", "0.00"]);
  });

  it("si no llegó nada de todo el expediente, no se puede costear", () => {
    expect(() =>
      costear({
        moneda: "USD",
        tipoCambioDua: TC_DUA,
        lineas: LINEAS.map((l) => ({ ...l, cantidadRecibida: 0 })),
        cargos: [],
      }),
    ).toThrow(codigo("EXPEDIENTE_SIN_RECEPCION"));
  });

  it("IM-35: registrar un gasto o liquidar otra vez un expediente liquidado", () => {
    expect(() => validarGastoNuevo("liquidada")).toThrow(codigo("EXPEDIENTE_LIQUIDADO"));
    expect(() =>
      validarLiquidacion({ ...LISTO, estado: "liquidada" }, { id: "u-gerente" }),
    ).toThrow(codigo("EXPEDIENTE_LIQUIDADO"));
    expect(() => validarGastoNuevo("recibida")).not.toThrow();
  });

  it("un expediente anulado o rechazado no admite gastos", () => {
    expect(() => validarGastoNuevo("anulada")).toThrow(codigo("EXPEDIENTE_CERRADO"));
    expect(() => validarGastoNuevo("rechazada")).toThrow(codigo("EXPEDIENTE_CERRADO"));
  });

  it("IM-36: liquida quien creó el expediente → LIQUIDA_OTRA_PERSONA; otra persona sí", () => {
    expect(() => validarLiquidacion(LISTO, { id: CREADOR })).toThrow(
      codigo("LIQUIDA_OTRA_PERSONA"),
    );
    expect(() => validarLiquidacion(LISTO, { id: "u-admin" })).not.toThrow();
  });
});

describe("12.6 · lecturas", () => {
  it("IM-40: A: factor 4,299.80 ÷ 3,000.00 = 1.43; gastos sobre FOB 43.3 %", () => {
    expect(indicadoresImportacion({ costoFinal: "4299.80", fobSoles: "3000.00" })).toEqual({
      factor: "1.43",
      gastosSobreFob: "43.3",
    });
  });

  it("IM-41: frente a un costo local de 25.00: ahorro 3.50 por unidad, 14.0 %", () => {
    expect(frenteACompraLocal({ costoUnitario: "21.499000", referencia: "25.00" })).toEqual({
      ahorro: "3.50",
      porcentaje: "14.0",
    });
  });

  it("IM-42: precio de lista 49.90 con IGV: 42.29 − 21.499000 = 20.79, 49.2 %", () => {
    expect(
      margenAlPrecioDeLista({ costoUnitario: "21.499000", precioListaConIgv: "49.90" }),
    ).toEqual({ precioSinIgv: "42.29", margen: "20.79", porcentaje: "49.2" });
  });
});
