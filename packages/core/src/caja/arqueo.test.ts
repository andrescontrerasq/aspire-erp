import { describe, expect, it } from "vitest";
import { calcularArqueo, calcularEsperado, type DatosTurno } from ".";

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
