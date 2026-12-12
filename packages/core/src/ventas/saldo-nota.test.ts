import { describe, expect, it } from "vitest";
import { validarPagoConNota, validarReembolso, type NotaCreditoSaldo } from ".";

// docs/modulos/pos.md, sección 9, y la revisión (puntos 9, 11 y 12). La nota se usa entera,
// una sola vez, en la tienda de la venta original y en una compra de igual o mayor total.
// «Dos cajas a la vez (solo una)» es de integración (índice único en venta_pago), entrega B2.
const TIENDA = "local-tienda-1";
const AHORA = new Date("2026-11-20T15:00:00Z");
const NOTA: NotaCreditoSaldo = {
  id: "nc-1",
  total: "120.00",
  localId: TIENDA,
  venceEn: new Date("2026-12-02T05:00:00Z"),
  usada: false,
};

describe("validarPagoConNota", () => {
  it("compra igual al saldo: sin diferencia", () => {
    expect(
      validarPagoConNota({ nota: NOTA, totalVenta: "120.00", localId: TIENDA, ahora: AHORA }),
    ).toEqual({
      montoNota: "120.00",
      diferencia: "0.00",
    });
  });

  it("compra mayor: paga la diferencia con otro medio", () => {
    expect(
      validarPagoConNota({ nota: NOTA, totalVenta: "159.90", localId: TIENDA, ahora: AHORA }),
    ).toEqual({
      montoNota: "120.00",
      diferencia: "39.90",
    });
  });

  it("compra menor: rechazada, debe completar el saldo (devuelve S/ 120 y elige S/ 80)", () => {
    const pagar = () =>
      validarPagoConNota({ nota: NOTA, totalVenta: "80.00", localId: TIENDA, ahora: AHORA });
    expect(pagar).toThrow(expect.objectContaining({ codigo: "DEBE_COMPLETAR_SALDO" }));
    // el mensaje dice cuánto falta agregar
    expect(pagar).toThrow(/S\/ 40\.00/);
  });

  it("usada por segunda vez: rechazada", () => {
    expect(() =>
      validarPagoConNota({
        nota: { ...NOTA, usada: true },
        totalVenta: "120.00",
        localId: TIENDA,
        ahora: AHORA,
      }),
    ).toThrow(expect.objectContaining({ codigo: "NOTA_USADA" }));
  });

  it("vencida: rechazada (vale hasta un instante antes de venceEn)", () => {
    expect(() =>
      validarPagoConNota({
        nota: NOTA,
        totalVenta: "120.00",
        localId: TIENDA,
        ahora: new Date("2026-12-02T04:59:59Z"),
      }),
    ).not.toThrow();
    expect(() =>
      validarPagoConNota({
        nota: NOTA,
        totalVenta: "120.00",
        localId: TIENDA,
        ahora: NOTA.venceEn,
      }),
    ).toThrow(expect.objectContaining({ codigo: "NOTA_VENCIDA" }));
  });

  it("en otra tienda: rechazada", () => {
    expect(() =>
      validarPagoConNota({
        nota: NOTA,
        totalVenta: "120.00",
        localId: "local-tienda-2",
        ahora: AHORA,
      }),
    ).toThrow(expect.objectContaining({ codigo: "NOTA_OTRA_TIENDA" }));
  });

  it("la nota de una venta por chat (sin tienda) vale en cualquier tienda", () => {
    expect(
      validarPagoConNota({
        nota: { ...NOTA, localId: null },
        totalVenta: "120.00",
        localId: "local-tienda-2",
        ahora: AHORA,
      }),
    ).toMatchObject({ montoNota: NOTA.total });
  });
});

describe("validarReembolso", () => {
  // pago-web.md, DW-11 y P15: en una venta web la clienta elige la tarjeta (por la pasarela) o el
  // saldo de nota, también si es un cambio. La transacción la pone el servidor.
  it("DW-11: venta web, por la pasarela aunque sea un cambio y sin número de operación", () => {
    for (const motivo of ["cambio", "falla"] as const) {
      expect(() =>
        validarReembolso({
          motivo,
          medio: "pasarela",
          mediosDeLaVenta: ["pasarela"],
          numeroOperacion: null,
        }),
      ).not.toThrow();
    }
  });

  it("por la pasarela una venta que no se cobró por ella: rechazado", () => {
    expect(() =>
      validarReembolso({
        motivo: "falla",
        medio: "pasarela",
        mediosDeLaVenta: ["efectivo", "tarjeta"],
        numeroOperacion: "TX-1",
      }),
    ).toThrow(expect.objectContaining({ codigo: "MEDIO_REEMBOLSO_INVALIDO" }));
  });

  it("una venta web por falla no vuelve en efectivo del turno: solo por la pasarela", () => {
    expect(() =>
      validarReembolso({
        motivo: "falla",
        medio: "efectivo",
        mediosDeLaVenta: ["pasarela"],
        numeroOperacion: null,
      }),
    ).toThrow(expect.objectContaining({ codigo: "MEDIO_REEMBOLSO_INVALIDO" }));
  });

  it("en efectivo sin motivo falla: rechazado", () => {
    expect(() =>
      validarReembolso({
        motivo: "cambio",
        medio: "efectivo",
        mediosDeLaVenta: ["efectivo"],
        numeroOperacion: null,
      }),
    ).toThrow(expect.objectContaining({ codigo: "REEMBOLSO_SOLO_FALLA" }));
  });

  it("por falla: en efectivo, o por el medio de la venta con número de operación", () => {
    expect(() =>
      validarReembolso({
        motivo: "falla",
        medio: "efectivo",
        mediosDeLaVenta: ["yape"],
        numeroOperacion: null,
      }),
    ).not.toThrow();
    expect(() =>
      validarReembolso({
        motivo: "falla",
        medio: "yape",
        mediosDeLaVenta: ["yape"],
        numeroOperacion: "991234",
      }),
    ).not.toThrow();
  });

  it("por falla con un medio que la venta no usó, o con nota de crédito: rechazado", () => {
    expect(() =>
      validarReembolso({
        motivo: "falla",
        medio: "plin",
        mediosDeLaVenta: ["yape"],
        numeroOperacion: "991234",
      }),
    ).toThrow(expect.objectContaining({ codigo: "MEDIO_REEMBOLSO_INVALIDO" }));
    expect(() =>
      validarReembolso({
        motivo: "falla",
        medio: "nota_credito",
        mediosDeLaVenta: ["nota_credito"],
        numeroOperacion: null,
      }),
    ).toThrow(expect.objectContaining({ codigo: "MEDIO_REEMBOLSO_INVALIDO" }));
  });

  it("por falla por Yape sin número de operación: rechazado", () => {
    expect(() =>
      validarReembolso({
        motivo: "falla",
        medio: "yape",
        mediosDeLaVenta: ["yape"],
        numeroOperacion: null,
      }),
    ).toThrow(expect.objectContaining({ codigo: "NUMERO_OPERACION_REQUERIDO" }));
  });
});
