import { describe, expect, it } from "vitest";
import { validarPagos } from ".";

// docs/modulos/pos.md, sección 6. La suma de los pagos debe ser el total; el vuelto solo sale
// del efectivo; los demás medios llevan número de operación.

describe("validarPagos", () => {
  it("suma exacta con dos medios (S/ 50 en efectivo y el resto con Yape)", () => {
    expect(
      validarPagos("91.90", [
        { medio: "efectivo", monto: "50.00", numeroOperacion: null },
        { medio: "yape", monto: "41.90", numeroOperacion: "8812345" },
      ]),
    ).toEqual({
      vuelto: "0.00",
      pagos: [
        { medio: "efectivo", monto: "50.00", numeroOperacion: null },
        { medio: "yape", monto: "41.90", numeroOperacion: "8812345" },
      ],
    });
  });

  it("de más en efectivo: calcula el vuelto y registra el efectivo sin él", () => {
    expect(
      validarPagos("34.90", [{ medio: "efectivo", monto: "50.00", numeroOperacion: null }]),
    ).toEqual({
      vuelto: "15.10",
      pagos: [{ medio: "efectivo", monto: "34.90", numeroOperacion: null }],
    });
  });

  it("mixto con vuelto: el vuelto sale del efectivo, el Yape queda entero", () => {
    expect(
      validarPagos("100.00", [
        { medio: "yape", monto: "60.00", numeroOperacion: "8812345" },
        { medio: "efectivo", monto: "50.00", numeroOperacion: null },
      ]),
    ).toEqual({
      vuelto: "10.00",
      pagos: [
        { medio: "yape", monto: "60.00", numeroOperacion: "8812345" },
        { medio: "efectivo", monto: "40.00", numeroOperacion: null },
      ],
    });
  });

  it("de más con Yape (sin efectivo para el vuelto): rechazado", () => {
    expect(() =>
      validarPagos("100.00", [{ medio: "yape", monto: "110.00", numeroOperacion: "8812345" }]),
    ).toThrow(expect.objectContaining({ codigo: "PAGO_EXCEDE" }));
    // el exceso supera al efectivo entregado
    expect(() =>
      validarPagos("100.00", [
        { medio: "tarjeta", monto: "95.00", numeroOperacion: "004512" },
        { medio: "efectivo", monto: "4.00", numeroOperacion: null },
        { medio: "yape", monto: "10.00", numeroOperacion: "8812345" },
      ]),
    ).toThrow(expect.objectContaining({ codigo: "PAGO_EXCEDE" }));
  });

  it("falta plata: rechazado", () => {
    expect(() =>
      validarPagos("100.00", [{ medio: "efectivo", monto: "90.00", numeroOperacion: null }]),
    ).toThrow(expect.objectContaining({ codigo: "PAGO_INSUFICIENTE" }));
  });

  it("sin número de operación en Yape, Plin, tarjeta o transferencia: rechazado", () => {
    for (const medio of ["yape", "plin", "tarjeta", "transferencia"] as const) {
      for (const numeroOperacion of [null, "", "  "]) {
        expect(() => validarPagos("50.00", [{ medio, monto: "50.00", numeroOperacion }])).toThrow(
          expect.objectContaining({ codigo: "NUMERO_OPERACION_REQUERIDO" }),
        );
      }
    }
  });

  it("pago con nota de crédito: sin número de operación, pero con la nota", () => {
    expect(
      validarPagos("150.00", [
        { medio: "nota_credito", monto: "120.00", numeroOperacion: null, notaCreditoId: "nc-1" },
        { medio: "efectivo", monto: "30.00", numeroOperacion: null },
      ]).vuelto,
    ).toBe("0.00");
    expect(() =>
      validarPagos("120.00", [{ medio: "nota_credito", monto: "120.00", numeroOperacion: null }]),
    ).toThrow(expect.objectContaining({ codigo: "NOTA_CREDITO_REQUERIDA" }));
  });

  it("sin pagos, o con un pago en cero o negativo: rechazado", () => {
    expect(() => validarPagos("10.00", [])).toThrow(
      expect.objectContaining({ codigo: "SIN_PAGOS" }),
    );
    for (const monto of ["0", "-5.00"]) {
      expect(() =>
        validarPagos("10.00", [
          { medio: "efectivo", monto: "10.00", numeroOperacion: null },
          { medio: "efectivo", monto, numeroOperacion: null },
        ]),
      ).toThrow(expect.objectContaining({ codigo: "MONTO_INVALIDO" }));
    }
  });
});
