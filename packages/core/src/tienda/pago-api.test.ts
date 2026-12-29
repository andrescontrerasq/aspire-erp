import { describe, expect, it } from "vitest";
import { decidirFormularioPago, numeroComprobanteWeb } from "./pago-api";

// Casos PG-01, PG-02 y PG-15 de docs/modulos/pago-web.md, sección 5.1 (aprobada el 2026-12-12).
// La reserva de PW-01 vence a las 10:30:00 de Lima (30 minutos, pedido-web.md).

const lima = (texto: string) => new Date(`${texto}-05:00`);
const VENCE = lima("2026-12-14T10:30:00");

describe("decidirFormularioPago (PG-01, PG-02)", () => {
  it("PG-01: un pedido esperando el pago con la reserva vigente pide el formulario", () => {
    expect(
      decidirFormularioPago(
        { estado: "esperando_pago", venceEn: VENCE, cobros: [] },
        lima("2026-12-14T10:29:59"),
      ),
    ).toEqual({ tipo: "pedir" });
  });

  it("PG-02: la reserva vence a las 10:30:00 exactas, aunque la tarea aún no lo marcó", () => {
    expect(
      decidirFormularioPago(
        { estado: "esperando_pago", venceEn: VENCE, cobros: [] },
        lima("2026-12-14T10:30:00"),
      ),
    ).toEqual({ tipo: "rechazar", error: "pedido_vencido" });
  });

  it.each([
    ["vencido", "pedido_vencido"],
    ["cancelado", "pedido_cancelado"],
    ["pagado", "pedido_pagado"],
    ["despachado", "pedido_pagado"],
  ] as const)("PG-02: un pedido %s responde %s", (estado, error) => {
    expect(
      decidirFormularioPago({ estado, venceEn: VENCE, cobros: [] }, lima("2026-12-14T10:00:00")),
    ).toEqual({
      tipo: "rechazar",
      error,
    });
  });
});

describe("numeroComprobanteWeb (PG-15)", () => {
  it("serie y correlativo con 8 dígitos", () => {
    expect(numeroComprobanteWeb("B004", 1)).toBe("B004-00000001");
    expect(numeroComprobanteWeb("F004", 12345678)).toBe("F004-12345678");
  });
});
