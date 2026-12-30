import { armarCorreo } from "@aspire/correo";
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { ErrorDeNegocio } from "../errores";
import {
  datosCorreoCobro,
  estadoPagoParaTienda,
  hayDineroRetenido,
  leerResolucionCobro,
  type CobroDePedidoWeb,
} from "./cobro-a-revisar";
import { decidirFormularioPago } from "./pago-api";

// Casos RV de docs/modulos/pago-web.md, sección 12 (aprobada por Andrés el 2026-12-29).
// PW-000001 es de Rosa: total 289.80, creado a las 10:00, reserva hasta las 10:30 de Lima.

const lima = (hora: string) => new Date(`2026-12-14T${hora}-05:00`);
const VENCE = lima("10:30:00");

const cobro = (extra: Partial<CobroDePedidoWeb> = {}): CobroDePedidoWeb => ({
  estado: "aprobado",
  resultado: "a_revisar",
  resolucion: null,
  resueltoEn: null,
  ...extra,
});
const sinProcesar = cobro({ resultado: null });
const rechazado = cobro({ estado: "rechazado", resultado: "rechazado" });
const devuelto = cobro({ resolucion: "devuelto", resueltoEn: lima("10:20:00") });
const atendido = cobro({ resolucion: "atendido", resueltoEn: lima("10:20:00") });
const pagado = cobro({ resultado: "pagado" });

const pedir = (
  cobros: CobroDePedidoWeb[],
  hora: string,
  estado: Parameters<typeof decidirFormularioPago>[0]["estado"] = "esperando_pago",
) => decidirFormularioPago({ estado, venceEn: VENCE, cobros }, lima(hora));
const RECIBIDO = { tipo: "rechazar", error: "pago_recibido" };

describe("segundo cobro (regla 1)", () => {
  it("RV-01: un cobro aprobado que el worker aún no procesa bloquea el formulario", () => {
    expect(pedir([sinProcesar], "10:05:01")).toEqual(RECIBIDO);
  });

  it("RV-02: un cobro «a revisar» sin resolver lo bloquea", () => {
    expect(pedir([cobro()], "10:10:00")).toEqual(RECIBIDO);
  });

  it("RV-03: un cobro rechazado no lo bloquea, ni procesado ni recién recibido", () => {
    expect(pedir([rechazado], "10:10:00")).toEqual({ tipo: "pedir" });
    expect(pedir([{ ...rechazado, resultado: null }], "10:10:00")).toEqual({ tipo: "pedir" });
  });

  it("RV-04: resuelto como devuelto, se puede volver a pagar", () => {
    expect(pedir([devuelto], "10:25:00")).toEqual({ tipo: "pedir" });
  });

  it("RV-05: con el pedido vencido o cancelado manda el cobro, no el estado", () => {
    expect(pedir([cobro()], "10:40:00", "vencido")).toEqual(RECIBIDO);
    expect(pedir([cobro()], "10:40:00", "esperando_pago")).toEqual(RECIBIDO);
    expect(pedir([cobro()], "10:40:00", "cancelado")).toEqual(RECIBIDO);
  });

  it("RV-06: resuelto como atendido sigue bloqueado: el dinero no se devolvió", () => {
    expect(pedir([atendido], "10:25:00")).toEqual(RECIBIDO);
  });

  it("un pedido ya pagado responde pedido_pagado aunque tenga otro cobro a revisar (RV-07)", () => {
    for (const estado of ["pagado", "despachado"] as const) {
      expect(pedir([pagado, cobro()], "10:25:00", estado)).toEqual({
        tipo: "rechazar",
        error: "pedido_pagado",
      });
    }
  });

  it("un cobro devuelto después no libera el dinero de otro atendido", () => {
    const luego = { ...devuelto, resueltoEn: lima("10:22:00") };
    expect(estadoPagoParaTienda([atendido, luego])).toBe("atendido");
    expect(hayDineroRetenido([atendido, luego])).toBe(true);
    expect(pedir([atendido, luego], "10:25:00")).toEqual(RECIBIDO);
  });
});

describe("lo que lee la tienda (regla 8)", () => {
  it("RV-22: sin procesar es «procesando»", () => {
    expect(estadoPagoParaTienda([sinProcesar])).toBe("procesando");
  });

  it("RV-23: a revisar sin resolver es «en_revision»", () => {
    expect(estadoPagoParaTienda([cobro()])).toBe("en_revision");
  });

  it("RV-24: resuelto dice cómo terminó", () => {
    expect(estadoPagoParaTienda([devuelto])).toBe("devuelto");
    expect(estadoPagoParaTienda([atendido])).toBe("atendido");
  });

  it("RV-25: gana lo abierto; antes, lo que aún se procesa; entre resueltos, «atendido»", () => {
    expect(estadoPagoParaTienda([devuelto, cobro()])).toBe("en_revision");
    expect(estadoPagoParaTienda([cobro(), sinProcesar])).toBe("procesando");
    const despues = { ...atendido, resueltoEn: lima("10:21:00") };
    expect(estadoPagoParaTienda([despues, devuelto])).toBe("atendido");
    expect(estadoPagoParaTienda([devuelto, despues])).toBe("atendido");
  });

  it("RV-26: sin cobros, con uno pagado, rechazado, doble o tardío no dice nada", () => {
    expect(estadoPagoParaTienda([])).toBeNull();
    expect(estadoPagoParaTienda([pagado])).toBeNull();
    expect(estadoPagoParaTienda([rechazado, { ...rechazado, resultado: null }])).toBeNull();
    expect(estadoPagoParaTienda([pagado, cobro({ resultado: "doble" })])).toBeNull();
    expect(estadoPagoParaTienda([cobro({ resultado: "tardio_sin_stock" })])).toBeNull();
  });

  it("RV-27: «atendido» gana a un «devuelto» posterior y el formulario sigue bloqueado", () => {
    const luego = { ...devuelto, resueltoEn: lima("10:22:00") };
    for (const cobros of [
      [atendido, luego],
      [luego, atendido],
    ]) {
      expect(estadoPagoParaTienda(cobros)).toBe("atendido");
      expect(pedir(cobros, "10:25:00")).toEqual(RECIBIDO);
    }
  });

  it("RV-28: si dice «devuelto» o nada, no hay dinero retenido", () => {
    const sinVenta = [
      sinProcesar,
      cobro(),
      rechazado,
      { ...rechazado, resultado: null },
      atendido,
      devuelto,
      { ...devuelto, resueltoEn: lima("10:22:00") },
      cobro({ resueltoEn: lima("10:20:00") }), // cerrado antes de la 0062
      cobro({ resultado: "doble" }),
      cobro({ resultado: "tardio_sin_stock" }),
    ];
    // Todas las listas de 0 a 3 cobros, en cualquier orden y con repetidos.
    let listas: CobroDePedidoWeb[][] = [[]];
    for (let largo = 0; largo <= 3; largo++) {
      for (const cobros of listas) {
        const estado = estadoPagoParaTienda(cobros);
        if (estado === "devuelto" || estado === null) {
          expect(hayDineroRetenido(cobros), JSON.stringify(cobros)).toBe(false);
        }
      }
      listas = listas.flatMap((l) => sinVenta.map((c) => [...l, c]));
    }
  });

  it("un cobro resuelto antes de la 0062 (sin resultado del cierre) no dice nada ni bloquea", () => {
    const viejo = cobro({ resueltoEn: lima("10:20:00") });
    expect(estadoPagoParaTienda([viejo])).toBeNull();
    expect(hayDineroRetenido([viejo])).toBe(false);
  });
});

describe("resolver (regla 4)", () => {
  const codigo = (entrada: unknown) => {
    try {
      leerResolucionCobro(entrada);
    } catch (e) {
      if (e instanceof ErrorDeNegocio) return e.codigo;
      throw e;
    }
    return null;
  };

  it("devuelto con su número (sin espacios sobrantes) y atendido sin número", () => {
    expect(leerResolucionCobro({ resolucion: "devuelto", operacion: "  123456 " })).toEqual({
      resolucion: "devuelto",
      operacion: "123456",
    });
    expect(leerResolucionCobro({ resolucion: "atendido" })).toEqual({
      resolucion: "atendido",
      operacion: null,
    });
  });

  it("RV-17: devuelto sin número o con 61 caracteres es OPERACION_INVALIDA; 60 sí entra", () => {
    for (const operacion of [undefined, "", "   ", "9".repeat(61)]) {
      expect(codigo({ resolucion: "devuelto", operacion })).toBe("OPERACION_INVALIDA");
    }
    expect(codigo({ resolucion: "devuelto", operacion: "9".repeat(60) })).toBeNull();
  });

  it("RV-18: sin resultado, fuera de la lista, o atendido con un número de devolución", () => {
    for (const entrada of [
      {},
      null,
      { resolucion: "" },
      { resolucion: "conciliado" },
      { resolucion: "atendido", operacion: "123456" },
    ]) {
      expect(() => leerResolucionCobro(entrada)).toThrow(ZodError);
    }
  });
});

describe("correos a la clienta (reglas 3, 5 y 6)", () => {
  const pedido = { nombre: "Rosa", numero: "PW-000001" };
  const texto = (...d: Parameters<typeof datosCorreoCobro>) => {
    const c = armarCorreo(datosCorreoCobro(...d));
    return `${c.asunto}\n${c.html}\n${c.texto}`;
  };

  it("RV-12: el monto es el del cobro, no el total del pedido", () => {
    const t = texto(pedido, { monto: "289.70", moneda: "PEN", resolucion: null });
    expect(t).toContain("S/ 289.70");
    expect(t).not.toContain("289.80");
  });

  it("RV-14 y RV-15: con el resultado del cierre arma el correo de resuelto", () => {
    expect(
      datosCorreoCobro(pedido, { monto: "289.70", moneda: "PEN", resolucion: "devuelto" }),
    ).toEqual({
      tipo: "pago_resuelto",
      datos: {
        nombre: "Rosa",
        numero: "PW-000001",
        monto: "289.70",
        moneda: "PEN",
        resolucion: "devuelto",
        diasDevolucion: 15,
      },
    });
    expect(
      datosCorreoCobro(pedido, { monto: "289.70", moneda: "PEN", resolucion: "atendido" }),
    ).toMatchObject({ tipo: "pago_resuelto", datos: { resolucion: "atendido" } });
  });
});
