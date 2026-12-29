import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import {
  aCentimos,
  cancelacionRecojoEn,
  decidirAviso,
  desdeCentimos,
  recojoVencido,
  recordatorioRecojoEn,
  type AvisoParaDecidir,
  type PedidoParaAviso,
} from "./pago-web";

// Casos de docs/modulos/pago-web.md, secciones 4, 5.1 y 5.3 (aprobada por Andrés el 2026-12-12).
// PW-01 de pedido-web.md: total 289.80, reserva de 30 minutos que vence a las 10:30:00 de Lima.

const lima = (texto: string) => new Date(`${texto}-05:00`);

const VENCE = lima("2026-12-14T10:30:00");

const pedido = (extra: Partial<PedidoParaAviso> = {}): PedidoParaAviso => ({
  estado: "esperando_pago",
  motivoCancelacion: null,
  total: "289.80",
  venceEn: VENCE,
  anonimizado: false,
  transaccionesRegistradas: [],
  ...extra,
});

const aviso = (extra: Partial<AvisoParaDecidir> = {}): AvisoParaDecidir => ({
  estado: "aprobado",
  transaccionId: "tx-1",
  montoCentimos: 28980,
  moneda: "PEN",
  ...extra,
});

const ANTES = lima("2026-12-14T10:10:00");

function codigoDe(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof ErrorDeNegocio ? error.codigo : "otro";
  }
  return undefined;
}

describe("aCentimos y desdeCentimos (sección 3: S/ 289.80 → 28980, sin float)", () => {
  it.each([
    ["289.80", 28980],
    ["289.8", 28980],
    ["189.91", 18991],
    ["0.01", 1],
    ["10", 1000],
    ["0.00", 0],
    // 0.29 y 4.35 son de los que fallan con float (0.29 * 100 = 28.999999999999996).
    ["1.00", 100],
    ["0.29", 29],
    ["4.35", 435],
    ["99999999999.99", 9999999999999],
  ])("%s → %i", (texto, centimos) => {
    expect(aCentimos(texto)).toBe(centimos);
  });

  it.each(["1.234", "289.805", "-1.00", "-0.01", "abc", "", "1,00", "1e3", " 1.00"])(
    "rechaza %j (más de 2 decimales, negativo o no es un monto)",
    (texto) => {
      expect(codigoDe(() => aCentimos(texto))).toMatch(/^(CENTIMOS_INVALIDOS|MONTO_INVALIDO)$/);
    },
  );

  it.each([
    [28980, "289.80"],
    [18991, "189.91"],
    [5, "0.05"],
    [100, "1.00"],
    [0, "0.00"],
    [9999999999999, "99999999999.99"],
  ])("%i → %s", (centimos, texto) => {
    expect(desdeCentimos(centimos)).toBe(texto);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    "desdeCentimos rechaza %d",
    (n) => {
      expect(codigoDe(() => desdeCentimos(n))).toBe("CENTIMOS_INVALIDOS");
    },
  );

  it("ida y vuelta exacta", () => {
    for (const texto of ["0.01", "0.10", "0.29", "1.15", "289.80", "1234.56"]) {
      expect(desdeCentimos(aCentimos(texto))).toBe(texto);
    }
  });
});

describe("decidirAviso (sección 4 y casos PG)", () => {
  it("aprobado, monto y moneda exactos, reserva vigente: pagar (PG-03)", () => {
    expect(decidirAviso(pedido(), aviso(), ANTES)).toEqual({ accion: "pagar" });
  });

  it("PG-04: el mismo aviso otra vez (IPN repetida o respaldo del navegador) no hace nada", () => {
    const pagado = pedido({ estado: "pagado", transaccionesRegistradas: ["tx-1"] });
    expect(decidirAviso(pagado, aviso(), ANTES)).toEqual({ accion: "repetido" });
    // Aunque el pedido aún no se haya procesado, la transacción ya registrada es repetida.
    const registrado = pedido({ transaccionesRegistradas: ["tx-1"] });
    expect(decidirAviso(registrado, aviso(), ANTES)).toEqual({ accion: "repetido" });
  });

  it("PG-04: un rechazo repetido también es repetido", () => {
    const p = pedido({ transaccionesRegistradas: ["tx-1"] });
    expect(decidirAviso(p, aviso({ estado: "rechazado" }), ANTES)).toEqual({
      accion: "repetido",
    });
  });

  it("PG-06: rechazado se guarda y el pedido sigue esperando el pago", () => {
    expect(decidirAviso(pedido(), aviso({ estado: "rechazado" }), ANTES)).toEqual({
      accion: "rechazado",
    });
  });

  it("PG-06: tras un rechazo, un segundo intento aprobado dentro de los 30 min lo paga", () => {
    const p = pedido({ transaccionesRegistradas: ["tx-1"] });
    expect(decidirAviso(p, aviso({ transaccionId: "tx-2" }), lima("2026-12-14T10:29:59"))).toEqual({
      accion: "pagar",
    });
  });

  it("PG-07: 28970 céntimos en lugar de 28980 queda a revisar (ni se confirma ni se devuelve)", () => {
    expect(decidirAviso(pedido(), aviso({ montoCentimos: 28970 }), ANTES)).toEqual({
      accion: "a_revisar",
      motivo: "monto",
    });
  });

  it("PG-07: un céntimo de más también queda a revisar", () => {
    expect(decidirAviso(pedido(), aviso({ montoCentimos: 28981 }), ANTES)).toEqual({
      accion: "a_revisar",
      motivo: "monto",
    });
  });

  it("PG-07: 28980 en USD queda a revisar", () => {
    expect(decidirAviso(pedido(), aviso({ moneda: "USD" }), ANTES)).toEqual({
      accion: "a_revisar",
      motivo: "moneda",
    });
  });

  it("P5: el monto distinto manda sobre el pago tardío y el doble (no se mueve dinero solo)", () => {
    const pagado = pedido({ estado: "pagado", transaccionesRegistradas: ["tx-1"] });
    expect(
      decidirAviso(pagado, aviso({ transaccionId: "tx-2", montoCentimos: 100 }), ANTES),
    ).toEqual({ accion: "a_revisar", motivo: "monto" });
    const vencido = pedido({ estado: "vencido" });
    expect(decidirAviso(vencido, aviso({ moneda: "USD" }), ANTES)).toEqual({
      accion: "a_revisar",
      motivo: "moneda",
    });
  });

  it("PG-08: reserva vencida a las 10:30:00 y aviso a las 10:30:05 (aún sin vencer en la base): tardío", () => {
    expect(decidirAviso(pedido(), aviso(), lima("2026-12-14T10:30:05"))).toEqual({
      accion: "tardio",
    });
  });

  it("PG-08: en el segundo exacto del vencimiento ya es tardío (como vencerPedidosWeb, vence_en <= ahora)", () => {
    expect(decidirAviso(pedido(), aviso(), VENCE)).toEqual({ accion: "tardio" });
    expect(decidirAviso(pedido(), aviso(), lima("2026-12-14T10:29:59.999"))).toEqual({
      accion: "pagar",
    });
  });

  it("PG-08: pedido ya marcado vencido: tardío", () => {
    expect(
      decidirAviso(pedido({ estado: "vencido" }), aviso(), lima("2026-12-14T10:30:05")),
    ).toEqual({ accion: "tardio" });
  });

  it("PG-11: cancelado por la tienda con abandono o pago_rechazado: tardío", () => {
    for (const motivo of ["abandono", "pago_rechazado"]) {
      const p = pedido({ estado: "cancelado", motivoCancelacion: motivo });
      expect(decidirAviso(p, aviso(), ANTES)).toEqual({ accion: "tardio" });
    }
  });

  it("un rechazo para un pedido vencido o cancelado solo se guarda", () => {
    expect(
      decidirAviso(pedido({ estado: "vencido" }), aviso({ estado: "rechazado" }), ANTES),
    ).toEqual({ accion: "rechazado" });
  });

  it("PG-12: segundo aviso aprobado de otra transacción para un pedido pagado: doble (devolver completo)", () => {
    const pagado = pedido({ estado: "pagado", transaccionesRegistradas: ["tx-1"] });
    expect(decidirAviso(pagado, aviso({ transaccionId: "tx-2" }), ANTES)).toEqual({
      accion: "doble",
      devolverCentimos: 28980,
    });
  });

  it("PG-12: también si el pedido ya se despachó", () => {
    const despachado = pedido({ estado: "despachado", transaccionesRegistradas: ["tx-1"] });
    expect(decidirAviso(despachado, aviso({ transaccionId: "tx-2" }), ANTES)).toEqual({
      accion: "doble",
      devolverCentimos: 28980,
    });
  });

  // clientes.md 14.8, C21 (aprobada el 2026-12-29).
  describe("pago de un pedido anonimizado", () => {
    const A_REVISAR = { accion: "a_revisar", motivo: "anonimizado" };

    it("CA-26: vencido y anonimizado: a revisar, no tardío", () => {
      const p = pedido({ estado: "vencido", anonimizado: true });
      expect(decidirAviso(p, aviso(), ANTES)).toEqual(A_REVISAR);
    });

    it("CA-27: cancelado por la tienda y anonimizado: a revisar", () => {
      for (const motivoCancelacion of ["abandono", "pago_rechazado"]) {
        const p = pedido({ estado: "cancelado", motivoCancelacion, anonimizado: true });
        expect(decidirAviso(p, aviso(), ANTES)).toEqual(A_REVISAR);
      }
    });

    it("aún «esperando pago» en la base, con o sin la hora vencida: tampoco se confirma", () => {
      const p = pedido({ anonimizado: true });
      expect(decidirAviso(p, aviso(), ANTES)).toEqual(A_REVISAR);
      expect(decidirAviso(p, aviso(), VENCE)).toEqual(A_REVISAR);
    });

    it("CA-29: el mismo aviso otra vez es repetido; uno rechazado, rechazado", () => {
      const p = pedido({ estado: "vencido", anonimizado: true });
      expect(decidirAviso({ ...p, transaccionesRegistradas: ["tx-1"] }, aviso(), ANTES)).toEqual({
        accion: "repetido",
      });
      expect(decidirAviso(p, aviso({ estado: "rechazado" }), ANTES)).toEqual({
        accion: "rechazado",
      });
    });

    it("el monto y la moneda se miran antes", () => {
      const p = pedido({ estado: "vencido", anonimizado: true });
      expect(decidirAviso(p, aviso({ montoCentimos: 1 }), ANTES)).toMatchObject({
        motivo: "monto",
      });
      expect(decidirAviso(p, aviso({ moneda: "USD" }), ANTES)).toMatchObject({ motivo: "moneda" });
    });

    it("CA-30: un segundo cobro de un pedido pagado se devuelve, como hoy", () => {
      for (const estado of ["pagado", "despachado"] as const) {
        const p = pedido({ estado, anonimizado: true, transaccionesRegistradas: ["tx-1"] });
        expect(decidirAviso(p, aviso({ transaccionId: "tx-2" }), ANTES)).toEqual({
          accion: "doble",
          devolverCentimos: 28980,
        });
      }
    });
  });

  it("cancelado por otro motivo (no está en la spec): a revisar, sin mover dinero", () => {
    const p = pedido({ estado: "cancelado", motivoCancelacion: "cancelado_erp" });
    expect(decidirAviso(p, aviso(), ANTES)).toEqual({ accion: "a_revisar", motivo: "estado" });
  });

  it("un total del pedido con más de 2 decimales es un error, no una comparación", () => {
    expect(codigoDe(() => decidirAviso(pedido({ total: "289.801" }), aviso(), ANTES))).toBe(
      "CENTIMOS_INVALIDOS",
    );
  });
});

describe("plazos del recojo (P12; DW-05 a DW-07)", () => {
  const pagado = lima("2026-12-14T15:00:00"); // lunes

  it("DW-05: recordatorio el sábado 19/12 a las 10:00 (día 5)", () => {
    expect(recordatorioRecojoEn(pagado)).toEqual(lima("2026-12-19T10:00:00"));
  });

  it("DW-06: cancelación el lunes 21/12 a las 22:00 (día 7)", () => {
    expect(cancelacionRecojoEn(pagado)).toEqual(lima("2026-12-21T22:00:00"));
  });

  it("DW-07: entregado el lunes 21/12 a las 21:59 no se cancela; a las 22:00 sí", () => {
    expect(recojoVencido(pagado, lima("2026-12-21T21:59:00"))).toBe(false);
    expect(recojoVencido(pagado, lima("2026-12-21T21:59:59.999"))).toBe(false);
    expect(recojoVencido(pagado, lima("2026-12-21T22:00:00"))).toBe(true);
  });

  it("cuenta días calendario de Lima, no de UTC: pagado a las 23:30 de Lima (04:30 UTC del día siguiente)", () => {
    const tarde = lima("2026-12-14T23:30:00");
    expect(recordatorioRecojoEn(tarde)).toEqual(lima("2026-12-19T10:00:00"));
    expect(cancelacionRecojoEn(tarde)).toEqual(lima("2026-12-21T22:00:00"));
  });

  it("pagado a las 00:05 de Lima cuenta desde ese día", () => {
    const temprano = lima("2026-12-14T00:05:00");
    expect(cancelacionRecojoEn(temprano)).toEqual(lima("2026-12-21T22:00:00"));
  });

  it("cruza fin de mes y de año", () => {
    expect(recordatorioRecojoEn(lima("2026-12-29T12:00:00"))).toEqual(lima("2027-01-03T10:00:00"));
    expect(cancelacionRecojoEn(lima("2026-12-29T12:00:00"))).toEqual(lima("2027-01-05T22:00:00"));
  });
});
