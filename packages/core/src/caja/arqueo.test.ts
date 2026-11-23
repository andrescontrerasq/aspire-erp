import { describe, expect, it } from "vitest";
import {
  calcularArqueo,
  calcularEsperado,
  ErrorDiferenciaArqueo,
  resumirTurno,
  type DatosTurno,
} from ".";

// docs/modulos/pos.md, sección 10 («Cierre y arqueo»).
const TURNO: DatosTurno = {
  fondoInicial: "100.00",
  pagos: [
    { medio: "efectivo", monto: "34.90", ventaAnulada: false },
    { medio: "efectivo", monto: "57.00", ventaAnulada: false },
    { medio: "efectivo", monto: "20.00", ventaAnulada: true },
    { medio: "yape", monto: "120.00", ventaAnulada: false },
    { medio: "yape", monto: "45.00", ventaAnulada: true },
    { medio: "plin", monto: "30.00", ventaAnulada: false },
    { medio: "tarjeta", monto: "200.00", ventaAnulada: false },
    { medio: "transferencia", monto: "500.00", ventaAnulada: false },
    { medio: "nota_credito", monto: "60.00", ventaAnulada: false },
  ],
  movimientos: [
    { tipo: "ingreso", monto: "50.00" }, // sencillo
    { tipo: "egreso", monto: "15.00" }, // pago menor
  ],
  reembolsos: [
    { medio: "efectivo", monto: "25.00" },
    { medio: "yape", monto: "30.00" },
  ],
};

describe("calcularEsperado", () => {
  it("con movimientos, reembolsos y anulaciones", () => {
    // Efectivo: 100 + 34.90 + 57.00 + 50 − 15 − 25 = 201.90 (la anulada de 20 no cuenta)
    // Yape: 120 − 30 = 90 (la anulada de 45 no cuenta)
    expect(calcularEsperado(TURNO)).toEqual({
      esperado: {
        efectivo: "201.90",
        yape: "90.00",
        plin: "30.00",
        tarjeta: "200.00",
        transferencia: "500.00",
      },
      pagadoConNotas: "60.00",
    });
  });

  it("turno sin ventas: en efectivo se espera el fondo y los movimientos", () => {
    expect(
      calcularEsperado({
        fondoInicial: "100.00",
        pagos: [],
        movimientos: [{ tipo: "egreso", monto: "40.00" }],
        reembolsos: [],
      }),
    ).toEqual({
      esperado: {
        efectivo: "60.00",
        yape: "0.00",
        plin: "0.00",
        tarjeta: "0.00",
        transferencia: "0.00",
      },
      pagadoConNotas: "0.00",
    });
  });
});

describe("calcularArqueo", () => {
  // Lo esperado del turno de arriba (primera prueba), escrito aquí para no depender de ella.
  const esperado = {
    efectivo: "201.90",
    yape: "90.00",
    plin: "30.00",
    tarjeta: "200.00",
    transferencia: "500.00",
  };

  it("diferencia en cada medio de pago, con observación", () => {
    expect(
      calcularArqueo({
        esperado,
        contado: {
          efectivo: "200.00",
          yape: "85.00",
          plin: "40.00",
          tarjeta: "199.00",
          transferencia: "510.00",
        },
        observacion: "Se revisa con la vendedora",
      }),
    ).toEqual({
      hayDiferencia: true,
      filas: [
        { medio: "efectivo", esperado: "201.90", contado: "200.00", diferencia: "-1.90" },
        { medio: "yape", esperado: "90.00", contado: "85.00", diferencia: "-5.00" },
        { medio: "plin", esperado: "30.00", contado: "40.00", diferencia: "10.00" },
        { medio: "tarjeta", esperado: "200.00", contado: "199.00", diferencia: "-1.00" },
        { medio: "transferencia", esperado: "500.00", contado: "510.00", diferencia: "10.00" },
      ],
    });
  });

  it("con diferencia y sin observación: la pide", () => {
    expect(() =>
      calcularArqueo({ esperado, contado: { ...esperado, efectivo: "200.00" }, observacion: null }),
    ).toThrow(expect.objectContaining({ codigo: "OBSERVACION_REQUERIDA" }));
  });

  it("sin observación dice en qué medios hay diferencia, sin el monto (punto 46)", () => {
    let error: unknown;
    try {
      calcularArqueo({
        esperado,
        contado: { ...esperado, efectivo: "190.00", plin: "31.00" },
        observacion: "   ",
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ErrorDiferenciaArqueo);
    const diferencia = error as ErrorDiferenciaArqueo;
    expect(diferencia.codigo).toBe("OBSERVACION_REQUERIDA");
    expect(diferencia.medios).toEqual(["efectivo", "plin"]);
    expect(diferencia.message).toBe(
      "Hay una diferencia en Efectivo y Plin: cuenta de nuevo o anota qué pasó.",
    );
    // Ni lo esperado, ni la diferencia, ni si falta o sobra.
    expect(diferencia.message).not.toMatch(/\d|falta|sobra/i);
  });

  it("con diferencia en un solo medio, lo nombra", () => {
    expect(() =>
      calcularArqueo({ esperado, contado: { ...esperado, tarjeta: "0.00" }, observacion: null }),
    ).toThrow("Hay una diferencia en Tarjeta: cuenta de nuevo o anota qué pasó.");
  });

  it("con diferencia en tres medios, los nombra en orden", () => {
    expect(() =>
      calcularArqueo({
        esperado,
        contado: { ...esperado, yape: "0.00", tarjeta: "0.00", transferencia: "0.00" },
        observacion: null,
      }),
    ).toThrow(
      "Hay una diferencia en Yape, Tarjeta y Transferencia: cuenta de nuevo o anota qué pasó.",
    );
  });

  it("sin diferencias no pide observación", () => {
    expect(
      calcularArqueo({ esperado, contado: { ...esperado }, observacion: null }).hayDiferencia,
    ).toBe(false);
  });

  it("un contado negativo no es válido", () => {
    expect(() =>
      calcularArqueo({ esperado, contado: { ...esperado, plin: "-1.00" }, observacion: "x" }),
    ).toThrow(expect.objectContaining({ codigo: "MONTO_INVALIDO" }));
  });
});

describe("resumirTurno (reporte de cierre)", () => {
  // Las mismas ventas del turno de arriba, agrupadas por venta. Solo los pagos vigentes
  // (sin `reemplazado_en`): eso lo filtra la consulta, no esta función.
  const RESUMEN = {
    ventas: [
      { total: "34.90", anulada: false, pagos: [{ medio: "efectivo", monto: "34.90" }] },
      {
        total: "177.00",
        anulada: false,
        pagos: [
          { medio: "efectivo", monto: "57.00" },
          { medio: "yape", monto: "120.00" },
        ],
      },
      { total: "20.00", anulada: true, pagos: [{ medio: "efectivo", monto: "20.00" }] },
      { total: "45.00", anulada: true, pagos: [{ medio: "yape", monto: "45.00" }] },
      { total: "30.00", anulada: false, pagos: [{ medio: "plin", monto: "30.00" }] },
      { total: "200.00", anulada: false, pagos: [{ medio: "tarjeta", monto: "200.00" }] },
      { total: "500.00", anulada: false, pagos: [{ medio: "transferencia", monto: "500.00" }] },
      { total: "60.00", anulada: false, pagos: [{ medio: "nota_credito", monto: "60.00" }] },
    ],
    movimientos: [
      { tipo: "ingreso", monto: "50.00" },
      { tipo: "egreso", monto: "15.00" },
      { tipo: "egreso", monto: "4.50" },
    ],
    reembolsos: [
      { medio: "efectivo", monto: "25.00" },
      { medio: "yape", monto: "30.00" },
      { medio: "efectivo", monto: "9.90" },
    ],
  } as const;

  it("ventas, anuladas, pagos por medio, movimientos y reembolsos", () => {
    expect(resumirTurno(RESUMEN)).toEqual({
      // 34.90 + 177.00 + 30.00 + 200.00 + 500.00 + 60.00
      ventas: { cantidad: 6, total: "1001.90" },
      anuladas: { cantidad: 2, total: "65.00" },
      // Una venta mixta cuenta un pago en cada medio. Las anuladas no entran.
      porMedio: {
        efectivo: { pagos: 2, total: "91.90" },
        yape: { pagos: 1, total: "120.00" },
        plin: { pagos: 1, total: "30.00" },
        tarjeta: { pagos: 1, total: "200.00" },
        transferencia: { pagos: 1, total: "500.00" },
        nota_credito: { pagos: 1, total: "60.00" },
      },
      ingresos: "50.00",
      egresos: "19.50",
      reembolsos: {
        efectivo: "34.90",
        yape: "30.00",
        plin: "0.00",
        tarjeta: "0.00",
        transferencia: "0.00",
      },
    });
  });

  it("turno sin ventas ni movimientos: todo en cero", () => {
    expect(resumirTurno({ ventas: [], movimientos: [], reembolsos: [] })).toEqual({
      ventas: { cantidad: 0, total: "0.00" },
      anuladas: { cantidad: 0, total: "0.00" },
      porMedio: {
        efectivo: { pagos: 0, total: "0.00" },
        yape: { pagos: 0, total: "0.00" },
        plin: { pagos: 0, total: "0.00" },
        tarjeta: { pagos: 0, total: "0.00" },
        transferencia: { pagos: 0, total: "0.00" },
        nota_credito: { pagos: 0, total: "0.00" },
      },
      ingresos: "0.00",
      egresos: "0.00",
      reembolsos: {
        efectivo: "0.00",
        yape: "0.00",
        plin: "0.00",
        tarjeta: "0.00",
        transferencia: "0.00",
      },
    });
  });

  it("una venta mixta anulada no suma en ningún medio", () => {
    const resumen = resumirTurno({
      ventas: [
        {
          total: "80.00",
          anulada: true,
          pagos: [
            { medio: "efectivo", monto: "30.00" },
            { medio: "tarjeta", monto: "50.00" },
          ],
        },
      ],
      movimientos: [],
      reembolsos: [],
    });
    expect(resumen.anuladas).toEqual({ cantidad: 1, total: "80.00" });
    expect(resumen.porMedio.efectivo).toEqual({ pagos: 0, total: "0.00" });
    expect(resumen.porMedio.tarjeta).toEqual({ pagos: 0, total: "0.00" });
  });

  it("cuadra con calcularEsperado: lo de efectivo del resumen da lo esperado", () => {
    const r = resumirTurno(RESUMEN);
    // 100 + 91.90 + 50.00 − 19.50 − 34.90 = 187.50
    const { esperado } = calcularEsperado({
      fondoInicial: "100.00",
      pagos: RESUMEN.ventas.flatMap((v) =>
        v.pagos.map((p) => ({ ...p, ventaAnulada: v.anulada })),
      ),
      movimientos: RESUMEN.movimientos,
      reembolsos: RESUMEN.reembolsos,
    });
    expect(r.porMedio.efectivo.total).toBe("91.90");
    expect(esperado.efectivo).toBe("187.50");
  });
});
