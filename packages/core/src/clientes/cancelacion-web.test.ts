// Completar el derecho de cancelación (docs/modulos/clientes.md, sección 14.8; aprobada por Andrés
// el 2026-12-29): la parte de los casos CA-19 a CA-43 que son reglas puras. Los de base van en la
// integración de la entrega 3.
import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import {
  cuentasParaAvisar,
  fechaBorradoCaso,
  fechaBorradoPedidoWeb,
  normalizarSolicitudSinFicha,
  pedidosWebSinFicha,
  pendienteDeCasoGarantia,
  pendientesDePedidoWeb,
  tocaBorrar,
  type PedidoWebParaCancelar,
} from "./cancelacion-web";

const lima = (texto: string) => new Date(`${texto}-05:00`);
const codigo = (f: () => unknown) => {
  try {
    f();
    return undefined;
  } catch (e) {
    return e instanceof ErrorDeNegocio ? e.codigo : "otro";
  }
};

const VENCE = lima("2027-01-10T15:00:00");
const pedido = (extra: Partial<PedidoWebParaCancelar> = {}): PedidoWebParaCancelar => ({
  numero: "PW-000001",
  estado: "vencido",
  venceEn: VENCE,
  canceladoEn: null,
  cobros: [],
  devoluciones: [],
  ...extra,
});
const cobro = (extra: Partial<PedidoWebParaCancelar["cobros"][number]> = {}) => ({
  estado: "aprobado" as const,
  resultado: "tardio_sin_stock" as const,
  procesadoEn: lima("2027-01-10T16:00:00"),
  resueltoEn: null,
  ...extra,
});
const LUEGO = lima("2027-01-11T09:00:00");

describe("solicitud sin ficha (C16)", () => {
  it("CA-19: con el DNI; se guarda sin espacios", () => {
    expect(normalizarSolicitudSinFicha({ documento: { tipo: "1", numero: " 45678912 " } })).toEqual(
      { documento: { tipo: "1", numero: "45678912" }, correo: null, casoNumero: null },
    );
  });

  it("solo con el correo, en minúsculas", () => {
    expect(normalizarSolicitudSinFicha({ correo: " Lucia@Example.com " })).toEqual({
      documento: null,
      correo: "lucia@example.com",
      casoNumero: null,
    });
  });

  it("CA-39: con el número del caso de garantía", () => {
    expect(normalizarSolicitudSinFicha({ casoNumero: " gr-000012 " }).casoNumero).toBe("GR-000012");
  });

  it("sin nada con qué buscar, o con un dato mal escrito: rechazada", () => {
    for (const entrada of [
      {},
      { correo: "  " },
      { correo: "lucia" },
      { casoNumero: "12" },
      { documento: { tipo: "1" as const, numero: "4567891" } },
      { documento: { tipo: "6" as const, numero: "20123456789" } },
      { documento: { tipo: "0" as const, numero: "0" } },
      // Un correo bueno no tapa un documento malo.
      { correo: "lucia@example.com", documento: { tipo: "1" as const, numero: "1" } },
    ]) {
      expect(codigo(() => normalizarSolicitudSinFicha(entrada))).toBe("SOLICITUD_INVALIDA");
    }
  });
});

describe("qué pedidos sin ficha se vacían (C17)", () => {
  const LUCIA = { tipo: "1", numero: "45678912" };
  const MAMA = { tipo: "1", numero: "08765432" };
  const p = (id: string, documento: { tipo: string; numero: string }, correo: string) => ({
    id,
    documento,
    correo,
  });
  const buscar = { documentos: [LUCIA], correos: ["lucia@example.com"] };

  it("CA-25: todos los de su documento, sin importar la cuenta ni el correo", () => {
    const pedidos = [p("a", LUCIA, "lucia@example.com"), p("b", LUCIA, "hija@example.com")];
    expect(pedidosWebSinFicha({ ...buscar, pedidos, marcados: [] })).toEqual({
      vaciar: ["a", "b"],
      porMarcar: [],
    });
  });

  it("CA-24: su correo con el documento de otra persona se muestra y no se vacía sin marcar", () => {
    const pedidos = [p("a", LUCIA, "x@example.com"), p("m", MAMA, " LUCIA@example.com")];
    expect(pedidosWebSinFicha({ ...buscar, pedidos, marcados: [] })).toEqual({
      vaciar: ["a"],
      porMarcar: ["m"],
    });
    expect(pedidosWebSinFicha({ ...buscar, pedidos, marcados: ["m"] })).toEqual({
      vaciar: ["a", "m"],
      porMarcar: ["m"],
    });
  });

  it("un pedido ajeno no sale, y marcarlo se rechaza", () => {
    const pedidos = [p("z", MAMA, "mama@example.com")];
    expect(pedidosWebSinFicha({ ...buscar, pedidos, marcados: [] })).toEqual({
      vaciar: [],
      porMarcar: [],
    });
    expect(codigo(() => pedidosWebSinFicha({ ...buscar, pedidos, marcados: ["z"] }))).toBe(
      "PEDIDO_NO_CORRESPONDE",
    );
  });

  it("el mismo número con otro tipo de documento es otra persona", () => {
    const pedidos = [p("c", { tipo: "4", numero: "45678912" }, "otro@example.com")];
    expect(pedidosWebSinFicha({ ...buscar, pedidos, marcados: [] }).vaciar).toEqual([]);
  });
});

describe("lo que frena (C18 y C24)", () => {
  it("CA-21: esperando el pago frena hasta las 10:30; desde esa hora ya no", () => {
    const p = pedido({ estado: "esperando_pago", venceEn: lima("2027-01-10T10:30:00") });
    expect(pendientesDePedidoWeb(p, lima("2027-01-10T10:10:00"))).toEqual([
      { tipo: "pedido_web", referencia: "pedido web PW-000001 (esperando pago)" },
    ]);
    expect(pendientesDePedidoWeb(p, lima("2027-01-10T10:29:59"))).toHaveLength(1);
    expect(pendientesDePedidoWeb(p, lima("2027-01-10T10:30:00"))).toEqual([]);
    expect(pendientesDePedidoWeb(p, lima("2027-01-10T10:31:00"))).toEqual([]);
  });

  it("C4: pagado y sin despachar sigue frenando; despachado no", () => {
    const pagado = cobro({ resultado: "pagado" });
    expect(
      pendientesDePedidoWeb(pedido({ estado: "pagado", cobros: [pagado] }), LUEGO),
    ).toHaveLength(1);
    expect(
      pendientesDePedidoWeb(pedido({ estado: "despachado", cobros: [pagado] }), LUEGO),
    ).toEqual([]);
  });

  it("CA-22: un cobro sin procesar o «a revisar» sin resolver", () => {
    const sinProcesar = cobro({ resultado: null, procesadoEn: null });
    const aRevisar = cobro({ resultado: "a_revisar" });
    for (const c of [sinProcesar, aRevisar]) {
      expect(pendientesDePedidoWeb(pedido({ cobros: [c] }), LUEGO)).toEqual([
        { tipo: "pago_web", referencia: "pago del pedido web PW-000001 sin cerrar" },
      ]);
    }
    const resuelto = cobro({ resultado: "a_revisar", resueltoEn: LUEGO });
    expect(pendientesDePedidoWeb(pedido({ cobros: [resuelto] }), LUEGO)).toEqual([]);
  });

  it("CA-23: la devolución frena si está pendiente o fallida; enviada o hecha a mano, no", () => {
    const con = (estado: "pendiente" | "fallida" | "enviada" | "hecha_a_mano") =>
      pendientesDePedidoWeb(
        pedido({
          estado: "cancelado",
          canceladoEn: VENCE,
          cobros: [cobro()],
          devoluciones: [{ estado, cerradaEn: LUEGO }],
        }),
        LUEGO,
      );
    expect(con("pendiente")).toEqual([
      { tipo: "pago_web", referencia: "devolución del pedido web PW-000001 sin terminar" },
    ]);
    expect(con("fallida")).toHaveLength(1);
    expect(con("enviada")).toEqual([]);
    expect(con("hecha_a_mano")).toEqual([]);
  });

  it("CA-37 y CA-38: el caso de garantía abierto frena; cerrado o anulado, no", () => {
    for (const estado of ["recibido", "en_proveedor", "respondido"] as const) {
      expect(pendienteDeCasoGarantia({ numero: "GR-000012", estado })).toMatchObject({
        tipo: "garantia",
        referencia: expect.stringContaining("GR-000012") as string,
      });
    }
    expect(pendienteDeCasoGarantia({ numero: "GR-000012", estado: "cerrado" })).toBeNull();
    expect(pendienteDeCasoGarantia({ numero: "GR-000012", estado: "anulado" })).toBeNull();
  });
});

describe("borrado automático (C20 y C26)", () => {
  it("CA-31: vencido el 10 de enero sin cobros: el 8 de febrero no, el 9 sí", () => {
    const fecha = fechaBorradoPedidoWeb(pedido(), LUEGO);
    expect(fecha).toBe("2027-02-09");
    expect(tocaBorrar(fecha, lima("2027-02-08T23:59:59"))).toBe(false);
    expect(tocaBorrar(fecha, lima("2027-02-09T00:00:00"))).toBe(true);
  });

  it("cuenta el día de Lima, no el de UTC", () => {
    // 22:00 del 10 en Lima ya es 11 en UTC.
    const p = pedido({ venceEn: lima("2027-01-10T22:00:00") });
    expect(fechaBorradoPedidoWeb(p, LUEGO)).toBe("2027-02-09");
  });

  it("cancelado: cuenta desde que se canceló", () => {
    const p = pedido({ estado: "cancelado", canceladoEn: lima("2027-01-09T12:00:00") });
    expect(fechaBorradoPedidoWeb(p, LUEGO)).toBe("2027-02-08");
  });

  it("CA-32: con un cobro rechazado, 30 días; con uno aprobado y devuelto, 12 meses", () => {
    const rechazado = cobro({ estado: "rechazado", resultado: "rechazado" });
    expect(fechaBorradoPedidoWeb(pedido({ cobros: [rechazado] }), LUEGO)).toBe("2027-02-09");
    const devuelto = pedido({
      estado: "cancelado",
      canceladoEn: lima("2027-01-10T16:00:00"),
      cobros: [cobro()],
      devoluciones: [{ estado: "enviada", cerradaEn: lima("2027-01-10T17:00:00") }],
    });
    expect(fechaBorradoPedidoWeb(devuelto, LUEGO)).toBe("2028-01-10");
  });

  it("los 12 meses cuentan desde lo último que se cerró", () => {
    const p = pedido({
      cobros: [cobro({ resultado: "a_revisar", resueltoEn: lima("2027-02-28T10:00:00") })],
      devoluciones: [{ estado: "hecha_a_mano", cerradaEn: lima("2027-01-20T10:00:00") }],
    });
    expect(fechaBorradoPedidoWeb(p, lima("2027-03-01T09:00:00"))).toBe("2028-02-28");
  });

  it("nunca con algo sin cerrar ni si el pedido tiene venta", () => {
    const nunca = [
      pedido({ estado: "esperando_pago", venceEn: lima("2027-01-12T10:00:00") }),
      pedido({ cobros: [cobro({ resultado: null, procesadoEn: null })] }),
      pedido({ cobros: [cobro({ resultado: "a_revisar" })] }),
      pedido({ cobros: [cobro()], devoluciones: [{ estado: "fallida", cerradaEn: null }] }),
      pedido({ estado: "pagado", cobros: [cobro({ resultado: "pagado" })] }),
      pedido({ estado: "despachado", cobros: [cobro({ resultado: "pagado" })] }),
      // Se pagó y se canceló después: tiene venta y ficha.
      pedido({
        estado: "cancelado",
        canceladoEn: VENCE,
        cobros: [cobro({ resultado: "pagado" })],
      }),
    ];
    for (const p of nunca) {
      const fecha = fechaBorradoPedidoWeb(p, LUEGO);
      expect(fecha).toBeNull();
      expect(tocaBorrar(fecha, lima("2040-01-01T00:00:00"))).toBe(false);
    }
  });

  it("CA-40: el caso cerrado o anulado el 10 de enero se borra el 9 de febrero; abierto, nunca", () => {
    const cerradoEn = lima("2027-01-10T18:00:00");
    const cerrado = fechaBorradoCaso({ estado: "cerrado", terminadoEn: cerradoEn });
    expect(cerrado).toBe("2027-02-09");
    expect(tocaBorrar(cerrado, lima("2027-02-08T12:00:00"))).toBe(false);
    expect(tocaBorrar(cerrado, lima("2027-02-09T04:00:00"))).toBe(true);
    expect(fechaBorradoCaso({ estado: "anulado", terminadoEn: cerradoEn })).toBe("2027-02-09");
    expect(fechaBorradoCaso({ estado: "en_proveedor", terminadoEn: null })).toBeNull();
  });
});

describe("a qué cuentas de la tienda se avisa (C28 y C29)", () => {
  const base = { verificadas: [], usadas: [], deOtraFicha: [], marcadas: [] };

  it("CA-42: la cuenta de la hija, usada en el pedido, no se avisa y se muestra sin verificar", () => {
    expect(cuentasParaAvisar({ ...base, usadas: ["hija"] })).toEqual({
      avisar: [],
      sinVerificar: ["hija"],
    });
  });

  it("CA-43: la vinculada siempre; la otra, solo si el admin la marca", () => {
    const d = { ...base, verificadas: ["suya"], usadas: ["suya", "otra", "otra"] };
    expect(cuentasParaAvisar(d)).toEqual({ avisar: ["suya"], sinVerificar: ["otra"] });
    expect(cuentasParaAvisar({ ...d, marcadas: ["otra"] })).toEqual({
      avisar: ["suya", "otra"],
      sinVerificar: ["otra"],
    });
  });

  it("CA-43: una cuenta que hoy está vinculada a otra ficha no se avisa ni se puede marcar", () => {
    const d = { ...base, verificadas: ["ajena"], usadas: ["ajena"], deOtraFicha: ["ajena"] };
    expect(cuentasParaAvisar(d)).toEqual({ avisar: [], sinVerificar: [] });
    expect(codigo(() => cuentasParaAvisar({ ...d, marcadas: ["ajena"] }))).toBe(
      "CUENTA_NO_CORRESPONDE",
    );
  });

  it("marcar una cuenta que no salió en la lista se rechaza", () => {
    expect(codigo(() => cuentasParaAvisar({ ...base, marcadas: ["x"] }))).toBe(
      "CUENTA_NO_CORRESPONDE",
    );
  });
});
