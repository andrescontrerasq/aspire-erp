import { describe, expect, it } from "vitest";
import { estadoSaldoNota } from ".";

// docs/modulos/pos.md, sección 9 y pantalla 12 («Saldos de notas de crédito»: vigentes, usados
// y vencidos). El saldo vale mientras `ahora < venceEn` (inicio de un día en Lima). Una venta
// pagada con nota no se anula ni se le corrige el pago, así que una nota usada no vuelve a
// quedar libre.

// Devolución del 2026-11-17: vence al empezar el 2026-12-03 en Lima (05:00 UTC).
const VENCE = new Date("2026-12-03T05:00:00Z");

describe("estadoSaldoNota", () => {
  it("sin usar y antes de vencer: vigente", () => {
    expect(
      estadoSaldoNota({ venceEn: VENCE, usada: false }, new Date("2026-11-20T15:00:00Z")),
    ).toBe("vigente");
  });

  it("un milisegundo antes del vencimiento: todavía vigente", () => {
    expect(estadoSaldoNota({ venceEn: VENCE, usada: false }, new Date(VENCE.getTime() - 1))).toBe(
      "vigente",
    );
  });

  it("en el instante del vencimiento (medianoche en Lima): vencida", () => {
    expect(estadoSaldoNota({ venceEn: VENCE, usada: false }, VENCE)).toBe("vencida");
  });

  it("sin usar y pasado el vencimiento: vencida", () => {
    expect(
      estadoSaldoNota({ venceEn: VENCE, usada: false }, new Date("2026-12-10T15:00:00Z")),
    ).toBe("vencida");
  });

  it("usada: sigue usada aunque ya pasó la fecha de vencimiento", () => {
    expect(estadoSaldoNota({ venceEn: VENCE, usada: true }, new Date("2026-12-10T15:00:00Z"))).toBe(
      "usada",
    );
  });

  it("liquidación: el saldo vence al terminar el mismo día de la devolución", () => {
    // Devolución el 2026-11-20 a las 10:00 en Lima: vence al empezar el 2026-11-21 en Lima.
    const venceLiquidacion = new Date("2026-11-21T05:00:00Z");
    expect(
      estadoSaldoNota(
        { venceEn: venceLiquidacion, usada: false },
        new Date("2026-11-21T04:59:00Z"), // 23:59 del 20 en Lima
      ),
    ).toBe("vigente");
    expect(
      estadoSaldoNota(
        { venceEn: venceLiquidacion, usada: false },
        new Date("2026-11-21T05:00:00Z"), // 00:00 del 21 en Lima
      ),
    ).toBe("vencida");
  });

  it("reembolsada por falla (sin fecha de vencimiento): no dejó saldo", () => {
    expect(estadoSaldoNota({ venceEn: null, usada: false }, new Date("2026-11-20T15:00:00Z"))).toBe(
      "sin_saldo",
    );
  });
});

// docs/modulos/facturacion.md, sección 6: una nota que SUNAT rechazó o que se dio de baja no vale
// como pago. Mientras SUNAT no responde (pendiente o enviada) se puede usar.
describe("estadoSaldoNota · estado ante SUNAT", () => {
  const ANTES = new Date("2026-11-20T15:00:00Z");

  it("pendiente, enviada, aceptada u observada: como siempre", () => {
    for (const estadoSunat of ["pendiente", "enviado", "aceptado", "observado"] as const) {
      expect(estadoSaldoNota({ venceEn: VENCE, usada: false, estadoSunat }, ANTES)).toBe("vigente");
    }
  });

  it("rechazada o de baja, sin usar: sin validez (no se puede pagar con ella)", () => {
    for (const estadoSunat of ["rechazado", "de_baja"] as const) {
      expect(estadoSaldoNota({ venceEn: VENCE, usada: false, estadoSunat }, ANTES)).toBe(
        "sin_validez",
      );
    }
  });

  it("rechazada después de usarse: sigue usada (el aviso a admin y contador va aparte)", () => {
    expect(estadoSaldoNota({ venceEn: VENCE, usada: true, estadoSunat: "rechazado" }, ANTES)).toBe(
      "usada",
    );
  });

  it("rechazada y además vencida: sin validez (pesa más que el vencimiento)", () => {
    expect(
      estadoSaldoNota(
        { venceEn: VENCE, usada: false, estadoSunat: "rechazado" },
        new Date("2026-12-10T15:00:00Z"),
      ),
    ).toBe("sin_validez");
  });
});
