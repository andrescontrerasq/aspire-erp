import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import {
  anularMovimiento,
  cuadroDeCuenta,
  movimientosDelErp,
  saldoDeCuentaDinero,
  sustentarMovimiento,
  trasladoEntreCuentas,
  validarMovimientoManual,
  type AsignacionCuentas,
  type FuentesCuadro,
  type MovimientoCuadro,
} from "./reglas";

// docs/modulos/contabilidad.md §12.6: casos CB-01 a CB-17 (aprobados por Andrés el 2026-12-30)
// y CB-18 a CB-23 (agregados al programar).

const CAJA = "caja-tda1";
const LOCAL = "tda1";
const ASIGNACION: AsignacionCuentas = {
  porMedio: {
    yape: "banco",
    plin: "banco",
    transferencia: "banco",
    tarjeta: "tarjeta-por-liquidar",
    pasarela: "izipay-por-liquidar",
  },
  cajas: { [CAJA]: "cuenta-caja-tda1" },
  bovedas: { [LOCAL]: "cuenta-boveda-tda1" },
};
const F = new Date("2027-01-10T15:00:00Z");

function fuentes(extra: Partial<FuentesCuadro> = {}): FuentesCuadro {
  return {
    cobros: [],
    reembolsos: [],
    movimientosCaja: [],
    cierres: [],
    diferenciasArqueo: [],
    aperturas: [],
    ...extra,
  };
}
function cobro(extra: Partial<FuentesCuadro["cobros"][number]>): FuentesCuadro["cobros"][number] {
  return {
    id: "p1",
    fecha: F,
    medio: "efectivo",
    monto: "59.90",
    numeroOperacion: null,
    cajaId: CAJA,
    ventaAnulada: false,
    comprobante: "B001-123",
    ...extra,
  };
}
function manual(extra: Partial<MovimientoCuadro>): MovimientoCuadro {
  return {
    origen: "manual",
    origenId: "m1",
    cuentaId: "banco",
    fecha: F,
    sentido: "salida",
    monto: "1.00",
    numeroOperacion: null,
    descripcion: "x",
    comprobante: null,
    sustento: "sustentado",
    nota: null,
    anulado: false,
    ...extra,
  };
}
const solo = (f: Partial<FuentesCuadro>) => movimientosDelErp(fuentes(f), ASIGNACION);

describe("lo que el ERP ya sabe (regla 2)", () => {
  it("CB-01 venta en efectivo: ingreso en la caja, sustentado con su boleta", () => {
    expect(solo({ cobros: [cobro({})] })).toEqual([
      expect.objectContaining({
        origen: "venta",
        cuentaId: "cuenta-caja-tda1",
        sentido: "ingreso",
        monto: "59.90",
        comprobante: "B001-123",
        sustento: "sustentado",
      }),
    ]);
  });

  it("CB-02 cobro por Yape: va a la cuenta asignada, con su número de operación", () => {
    const [m] = solo({
      cobros: [cobro({ medio: "yape", monto: "50.00", numeroOperacion: "123456", cajaId: null })],
    });
    expect(m).toMatchObject({
      cuentaId: "banco",
      sentido: "ingreso",
      monto: "50.00",
      numeroOperacion: "123456",
    });
  });

  it("CB-03 cobro con tarjeta: tarjeta por liquidar", () => {
    const [m] = solo({
      cobros: [cobro({ medio: "tarjeta", monto: "100.00", numeroOperacion: "9" })],
    });
    expect(m).toMatchObject({ cuentaId: "tarjeta-por-liquidar", monto: "100.00" });
  });

  it("CB-04 venta web por Izipay: Izipay por liquidar", () => {
    const [m] = solo({
      cobros: [cobro({ medio: "pasarela", monto: "200.00", numeroOperacion: "IZ1", cajaId: null })],
    });
    expect(m).toMatchObject({ cuentaId: "izipay-por-liquidar", monto: "200.00" });
  });

  it("CB-06 pago menor sin comprobante: salida de la caja por sustentar", () => {
    const [m] = solo({
      movimientosCaja: [
        {
          id: "mc1",
          fecha: F,
          cajaId: CAJA,
          localId: LOCAL,
          tipo: "egreso",
          monto: "8.00",
          motivo: "taxi",
          aBoveda: false,
        },
      ],
    });
    expect(m).toMatchObject({
      origen: "caja",
      cuentaId: "cuenta-caja-tda1",
      sentido: "salida",
      monto: "8.00",
      descripcion: "taxi",
      sustento: "por_sustentar",
    });
  });

  it("ingreso de sencillo: ingreso en la caja por sustentar", () => {
    const [m] = solo({
      movimientosCaja: [
        {
          id: "mc2",
          fecha: F,
          cajaId: CAJA,
          localId: LOCAL,
          tipo: "ingreso",
          monto: "20.00",
          motivo: "sencillo",
          aBoveda: false,
        },
      ],
    });
    expect(m).toMatchObject({ sentido: "ingreso", monto: "20.00", sustento: "por_sustentar" });
  });

  it("CB-07 reembolso por falla en efectivo: salida de la caja con su nota de crédito", () => {
    const [m] = solo({
      reembolsos: [
        {
          id: "d1",
          fecha: F,
          medio: "efectivo",
          monto: "150.00",
          numeroOperacion: null,
          cajaId: CAJA,
          notaCredito: "BC01-7",
        },
      ],
    });
    expect(m).toMatchObject({
      origen: "devolucion",
      cuentaId: "cuenta-caja-tda1",
      sentido: "salida",
      monto: "150.00",
      comprobante: "BC01-7",
      sustento: "sustentado",
    });
  });

  it("reembolso por Yape sin caja: salida de la cuenta de Yape", () => {
    const [m] = solo({
      reembolsos: [
        {
          id: "d2",
          fecha: F,
          medio: "yape",
          monto: "80.00",
          numeroOperacion: "77",
          cajaId: null,
          notaCredito: "BC01-8",
        },
      ],
    });
    expect(m).toMatchObject({ cuentaId: "banco", sentido: "salida", monto: "80.00" });
  });

  it("CB-08 faltante de arqueo en efectivo: salida por sustentar", () => {
    const [m] = solo({
      diferenciasArqueo: [
        { turnoId: "t1", fecha: F, cajaId: CAJA, medio: "efectivo", diferencia: "-5.00" },
      ],
    });
    expect(m).toMatchObject({
      origen: "arqueo",
      cuentaId: "cuenta-caja-tda1",
      sentido: "salida",
      monto: "5.00",
      descripcion: "Faltante de arqueo",
      sustento: "por_sustentar",
    });
  });

  it("CB-15 pago con saldo de nota de crédito: no aparece", () => {
    expect(solo({ cobros: [cobro({ medio: "nota_credito" })] })).toEqual([]);
  });

  it("CB-16 venta anulada en el mismo turno: no aparece su cobro", () => {
    expect(solo({ cobros: [cobro({ ventaAnulada: true })] })).toEqual([]);
  });

  it("CB-18 egreso marcado «retiro a bóveda»: sale de la caja y entra en la bóveda", () => {
    const movs = solo({
      movimientosCaja: [
        {
          id: "mc3",
          fecha: F,
          cajaId: CAJA,
          localId: LOCAL,
          tipo: "egreso",
          monto: "300.00",
          motivo: "retiro",
          aBoveda: true,
        },
      ],
    });
    expect(movs).toEqual([
      expect.objectContaining({
        cuentaId: "cuenta-caja-tda1",
        sentido: "salida",
        monto: "300.00",
        sustento: "sustentado",
      }),
      expect.objectContaining({
        cuentaId: "cuenta-boveda-tda1",
        sentido: "ingreso",
        monto: "300.00",
        sustento: "sustentado",
      }),
    ]);
  });

  it("CB-05 y CB-19 retiro del cierre: el total de dinero no cambia", () => {
    const movs = solo({
      cierres: [{ turnoId: "t1", fecha: F, cajaId: CAJA, localId: LOCAL, retiroBoveda: "1000.00" }],
    });
    expect(movs).toEqual([
      expect.objectContaining({
        origen: "cierre",
        cuentaId: "cuenta-caja-tda1",
        sentido: "salida",
        monto: "1000.00",
      }),
      expect.objectContaining({
        origen: "cierre",
        cuentaId: "cuenta-boveda-tda1",
        sentido: "ingreso",
        monto: "1000.00",
      }),
    ]);
  });

  it("cierre sin retiro (no alcanzó para el fondo): no aparece", () => {
    expect(
      solo({
        cierres: [{ turnoId: "t1", fecha: F, cajaId: CAJA, localId: LOCAL, retiroBoveda: "0.00" }],
      }),
    ).toEqual([]);
  });

  it("CB-20 diferencia de arqueo en Yape, Plin, tarjeta o transferencia: no entra", () => {
    const medios = ["yape", "plin", "tarjeta", "transferencia"] as const;
    expect(
      solo({
        diferenciasArqueo: medios.map((medio) => ({
          turnoId: "t1",
          fecha: F,
          cajaId: CAJA,
          medio,
          diferencia: "-3.00",
        })),
      }),
    ).toEqual([]);
  });

  it("CB-21 sobrante de arqueo en efectivo: ingreso por sustentar", () => {
    const [m] = solo({
      diferenciasArqueo: [
        { turnoId: "t1", fecha: F, cajaId: CAJA, medio: "efectivo", diferencia: "2.00" },
      ],
    });
    expect(m).toMatchObject({
      sentido: "ingreso",
      monto: "2.00",
      descripcion: "Sobrante de arqueo",
      sustento: "por_sustentar",
    });
  });

  it("arqueo sin diferencia: no aparece", () => {
    expect(
      solo({
        diferenciasArqueo: [
          { turnoId: "t1", fecha: F, cajaId: CAJA, medio: "efectivo", diferencia: "0.00" },
        ],
      }),
    ).toEqual([]);
  });

  it("CB-22 diferencia al abrir: salida por sustentar", () => {
    const [m] = solo({
      aperturas: [{ turnoId: "t2", fecha: F, cajaId: CAJA, diferencia: "-5.00" }],
    });
    expect(m).toMatchObject({
      origen: "apertura",
      cuentaId: "cuenta-caja-tda1",
      sentido: "salida",
      monto: "5.00",
      descripcion: "Diferencia al abrir",
      sustento: "por_sustentar",
    });
  });

  it("CB-23 medio sin cuenta asignada: sale sin cuenta, no se pierde", () => {
    const sinYape: AsignacionCuentas = {
      ...ASIGNACION,
      porMedio: { ...ASIGNACION.porMedio, yape: undefined },
    };
    const movs = movimientosDelErp(
      fuentes({ cobros: [cobro({ medio: "yape", numeroOperacion: "1", cajaId: null })] }),
      sinYape,
    );
    expect(movs).toEqual([expect.objectContaining({ cuentaId: null, monto: "59.90" })]);
  });

  it("los movimientos salen en orden de fecha", () => {
    const antes = new Date("2027-01-09T15:00:00Z");
    const movs = solo({ cobros: [cobro({ id: "b", fecha: F }), cobro({ id: "a", fecha: antes })] });
    expect(movs.map((m) => m.origenId)).toEqual(["a", "b"]);
  });
});

describe("movimientos manuales (reglas 3 a 6)", () => {
  it("CB-09 alquiler con factura: salida sustentada", () => {
    const m = validarMovimientoManual({
      cuentaId: "banco",
      fecha: F,
      sentido: "salida",
      monto: "2000",
      numeroOperacion: "OP-1",
      descripcion: "Alquiler",
      comprobante: "F001-55",
      nota: null,
    });
    expect(m).toMatchObject({ monto: "2000.00", sustento: "sustentado", comprobante: "F001-55" });
  });

  it("CB-10 comisión sin comprobante: por sustentar", () => {
    const m = validarMovimientoManual({
      cuentaId: "banco",
      fecha: F,
      sentido: "salida",
      monto: "5.90",
      numeroOperacion: null,
      descripcion: "Comisión",
      comprobante: null,
      nota: "pedir constancia al banco",
    });
    expect(m).toMatchObject({ sustento: "por_sustentar", nota: "pedir constancia al banco" });
  });

  it.each(["0", "0.00", "-5"])("CB-17 monto %s: se rechaza", (valor) => {
    expect(() =>
      validarMovimientoManual({
        cuentaId: "banco",
        fecha: F,
        sentido: "salida",
        monto: valor,
        numeroOperacion: null,
        descripcion: "x",
        comprobante: null,
        nota: null,
      }),
    ).toThrow(ErrorDeNegocio);
  });

  it("monto con más de dos decimales: se rechaza", () => {
    expect(() =>
      validarMovimientoManual({
        cuentaId: "banco",
        fecha: F,
        sentido: "ingreso",
        monto: "1.005",
        numeroOperacion: null,
        descripcion: "x",
        comprobante: null,
        nota: null,
      }),
    ).toThrow(ErrorDeNegocio);
  });

  it("CB-12 depósito de bóveda al banco: sale de una y entra en la otra", () => {
    const [sale, entra] = trasladoEntreCuentas({
      desdeCuentaId: "cuenta-boveda-tda1",
      haciaCuentaId: "banco",
      fecha: F,
      monto: "1000",
      numeroOperacion: "DEP-1",
      descripcion: "Depósito",
    });
    expect(sale).toMatchObject({
      cuentaId: "cuenta-boveda-tda1",
      sentido: "salida",
      monto: "1000.00",
      sustento: "sustentado",
    });
    expect(entra).toMatchObject({
      cuentaId: "banco",
      sentido: "ingreso",
      monto: "1000.00",
      sustento: "sustentado",
    });
  });

  it("traslado a la misma cuenta: se rechaza", () => {
    expect(() =>
      trasladoEntreCuentas({
        desdeCuentaId: "banco",
        haciaCuentaId: "banco",
        fecha: F,
        monto: "10",
        numeroOperacion: null,
        descripcion: "x",
      }),
    ).toThrow(ErrorDeNegocio);
  });

  it("CB-13 ponerle el comprobante después: pasa a sustentado", () => {
    const m = manual({ sustento: "por_sustentar", nota: "pedir constancia" });
    expect(sustentarMovimiento(m, { comprobante: "Constancia 99", nota: null })).toEqual({
      sustento: "sustentado",
      comprobante: "Constancia 99",
      nota: null,
    });
  });

  it("sustentar uno ya sustentado o anulado: se rechaza", () => {
    expect(() => sustentarMovimiento(manual({}), { comprobante: "x", nota: null })).toThrow(
      ErrorDeNegocio,
    );
    expect(() =>
      sustentarMovimiento(manual({ sustento: "por_sustentar", anulado: true }), {
        comprobante: "x",
        nota: null,
      }),
    ).toThrow(ErrorDeNegocio);
  });

  it("sustentar sin comprobante: se rechaza", () => {
    expect(() =>
      sustentarMovimiento(manual({ sustento: "por_sustentar" }), { comprobante: "  ", nota: null }),
    ).toThrow(ErrorDeNegocio);
  });

  it("anular pide motivo, solo un manual y una sola vez", () => {
    expect(anularMovimiento(manual({}), "monto mal digitado")).toEqual({
      motivo: "monto mal digitado",
    });
    expect(() => anularMovimiento(manual({}), " ")).toThrow(ErrorDeNegocio);
    expect(() => anularMovimiento(manual({ anulado: true }), "x")).toThrow(ErrorDeNegocio);
    expect(() => anularMovimiento(manual({ origen: "venta" }), "x")).toThrow(ErrorDeNegocio);
  });
});

describe("saldos (regla 7)", () => {
  const INICIO = new Date("2027-01-01T05:00:00Z");
  const yape = manual({ origenId: "yape", sentido: "ingreso", monto: "50.00" });
  const alquiler = manual({ origenId: "alq", sentido: "salida", monto: "2000.00" });
  const comision = manual({ origenId: "com", sentido: "salida", monto: "5.90" });
  const saldoInicial = { monto: "10000.00", fecha: INICIO };

  it("CB-11 saldo del banco", () => {
    expect(saldoDeCuentaDinero("banco", saldoInicial, [yape, alquiler, comision])).toBe("8044.10");
  });

  it("CB-14 el anulado no suma y el correcto sí", () => {
    const anulado = { ...alquiler, anulado: true };
    const correcto = manual({ origenId: "alq2", sentido: "salida", monto: "2100.00" });
    expect(saldoDeCuentaDinero("banco", saldoInicial, [yape, anulado, comision, correcto])).toBe(
      "7944.10",
    );
  });

  it("solo cuenta los de esa cuenta, desde el saldo inicial y hasta el día pedido", () => {
    const otra = { ...yape, cuentaId: "otra" };
    const antes = { ...yape, fecha: new Date("2026-12-31T15:00:00Z") };
    const despues = { ...yape, fecha: new Date("2027-02-01T15:00:00Z") };
    expect(
      saldoDeCuentaDinero(
        "banco",
        saldoInicial,
        [yape, otra, antes, despues],
        new Date("2027-01-31T23:59:59Z"),
      ),
    ).toBe("10050.00");
  });

  it("sin saldo inicial empieza en cero", () => {
    expect(saldoDeCuentaDinero("banco", null, [yape, comision])).toBe("44.10");
  });

  it("CB-05 un traslado no cambia el total de dinero", () => {
    const movs = solo({
      cierres: [{ turnoId: "t1", fecha: F, cajaId: CAJA, localId: LOCAL, retiroBoveda: "500.00" }],
    });
    const caja = saldoDeCuentaDinero("cuenta-caja-tda1", { monto: "600.00", fecha: INICIO }, movs);
    const boveda = saldoDeCuentaDinero("cuenta-boveda-tda1", null, movs);
    expect([caja, boveda]).toEqual(["100.00", "500.00"]);
  });

  it("el cuadro lleva el saldo renglón por renglón; el anulado no lo mueve", () => {
    const filas = cuadroDeCuenta("banco", saldoInicial, [
      comision,
      { ...alquiler, anulado: true },
      yape,
    ]);
    expect(filas.map((f) => [f.movimiento.origenId, f.saldo])).toEqual([
      ["com", "9994.10"],
      ["alq", "9994.10"],
      ["yape", "10044.10"],
    ]);
  });
});
