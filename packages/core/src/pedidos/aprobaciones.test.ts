import { describe, expect, it } from "vitest";
import {
  aprobadorRequerido,
  aprobacionDePedidoVale,
  localQueAprueba,
  estadoSolicitudPedido,
  validarAprobadorDePedido,
  venceEnSolicitudPedido,
  type SolicitudDePedido,
} from "./aprobaciones";
import { DURACION_RESERVA_MS } from "./reglas";
import { ErrorNoAutorizado, type Actor } from "../acceso";
import { aprobacionDescuento } from "../ventas";

// docs/modulos/pedidos-mensaje.md, sección 9 («Descuentos») y 14.6 (aprobaciones en pedidos).
const TIENDA = "local-tienda-1";
const OTRA_TIENDA = "local-tienda-2";
const PEDIDA = new Date("2026-12-08T15:00:00Z");
const LINEA = { skuId: "sku-1", cantidad: 2, total: "100.00", clienteId: "cli-1" };

function actor(id: string, rol: Actor["rol"], locales: string[] = [TIENDA]): Actor {
  return { id, rol, locales, activo: true, vigenteHasta: null };
}

function solicitud(
  estado: SolicitudDePedido["estado"],
  venceEn: Date,
  linea = LINEA,
): SolicitudDePedido {
  return { estado, venceEn, linea };
}

describe("vigencia de la solicitud de un pedido", () => {
  it("espera lo mismo que la reserva: 3 horas, no los 10 minutos del POS", () => {
    expect(venceEnSolicitudPedido(PEDIDA).getTime() - PEDIDA.getTime()).toBe(DURACION_RESERVA_MS);
  });

  it("una pendiente a 1 ms de vencer sigue pendiente; en el instante, vencida", () => {
    const vence = venceEnSolicitudPedido(PEDIDA);
    const s = solicitud("pendiente", vence);
    expect(estadoSolicitudPedido(s, new Date(vence.getTime() - 1))).toBe("pendiente");
    expect(estadoSolicitudPedido(s, vence)).toBe("vencida");
  });

  it("una aprobada nunca vence por el paso del tiempo", () => {
    const s = solicitud("aprobada", venceEnSolicitudPedido(PEDIDA));
    expect(estadoSolicitudPedido(s, new Date("2027-01-01T00:00:00Z"))).toBe("aprobada");
  });
});

describe("aprobacionDePedidoVale: vale mientras la línea no cambie", () => {
  const vence = venceEnSolicitudPedido(PEDIDA);
  const ahora = new Date("2026-12-08T20:00:00Z"); // 5 h después: la espera ya pasó
  const aprobada = solicitud("aprobada", vence);

  it("la misma línea: vale, aunque haya pasado la espera", () => {
    expect(aprobacionDePedidoVale(aprobada, LINEA, ahora)).toBe(true);
  });

  it("cambia la cantidad: no vale", () => {
    expect(aprobacionDePedidoVale(aprobada, { ...LINEA, cantidad: 3 }, ahora)).toBe(false);
  });

  it("el total cambia en un céntimo: no vale", () => {
    expect(aprobacionDePedidoVale(aprobada, { ...LINEA, total: "99.99" }, ahora)).toBe(false);
  });

  it("cambia el SKU o la clienta: no vale", () => {
    expect(aprobacionDePedidoVale(aprobada, { ...LINEA, skuId: "sku-2" }, ahora)).toBe(false);
    expect(aprobacionDePedidoVale(aprobada, { ...LINEA, clienteId: "cli-2" }, ahora)).toBe(false);
  });

  it("pendiente, rechazada o vencida no valen", () => {
    expect(aprobacionDePedidoVale(solicitud("pendiente", vence), LINEA, PEDIDA)).toBe(false);
    expect(aprobacionDePedidoVale(solicitud("rechazada", vence), LINEA, PEDIDA)).toBe(false);
    expect(aprobacionDePedidoVale(solicitud("pendiente", vence), LINEA, ahora)).toBe(false);
  });
});

describe("aprobadorRequerido: qué necesita la línea", () => {
  it("sin descuento sobre el tope ni bajo costo: nadie", () => {
    expect(aprobadorRequerido({ descuento: "ninguna", bajoCosto: false })).toBe(null);
  });

  it("descuento hasta el tope de encargada: una encargada", () => {
    expect(aprobadorRequerido({ descuento: "encargada", bajoCosto: false })).toBe("encargada");
  });

  it("descuento sobre el tope de encargada: el admin", () => {
    expect(aprobadorRequerido({ descuento: "admin", bajoCosto: false })).toBe("admin");
  });

  it("bajo costo exige al admin, aunque el descuento solo pidiera encargada", () => {
    expect(aprobadorRequerido({ descuento: "encargada", bajoCosto: true })).toBe("admin");
    expect(aprobadorRequerido({ descuento: "ninguna", bajoCosto: true })).toBe("admin");
  });
});

describe("validarAprobadorDePedido", () => {
  const ahora = PEDIDA;

  it("la encargada de la tienda del pedido aprueba un descuento de encargada", () => {
    expect(() =>
      validarAprobadorDePedido({
        requerido: "encargada",
        aprobador: actor("enc", "encargada"),
        solicitanteId: "onl",
        localId: TIENDA,
        ahora,
      }),
    ).not.toThrow();
  });

  it("la encargada de otra tienda no aprueba", () => {
    expect(() =>
      validarAprobadorDePedido({
        requerido: "encargada",
        aprobador: actor("enc", "encargada", [OTRA_TIENDA]),
        solicitanteId: "onl",
        localId: TIENDA,
        ahora,
      }),
    ).toThrow(/local/i);
  });

  it("si el pedido sale del central (sin tienda), lo aprueba la encargada de cualquier tienda", () => {
    const base = { requerido: "encargada" as const, solicitanteId: "onl", localId: null, ahora };
    expect(() =>
      validarAprobadorDePedido({ ...base, aprobador: actor("enc", "encargada") }),
    ).not.toThrow();
    expect(() =>
      validarAprobadorDePedido({ ...base, aprobador: actor("enc2", "encargada", [OTRA_TIENDA]) }),
    ).not.toThrow();
    expect(() =>
      validarAprobadorDePedido({ ...base, aprobador: actor("adm", "admin", []) }),
    ).not.toThrow();
  });

  it("pedido del central: la encargada sin tienda, desactivada o vencida no aprueba", () => {
    const base = { requerido: "encargada" as const, solicitanteId: "onl", localId: null, ahora };
    expect(() =>
      validarAprobadorDePedido({ ...base, aprobador: actor("enc", "encargada", []) }),
    ).toThrow(ErrorNoAutorizado);
    expect(() =>
      validarAprobadorDePedido({
        ...base,
        aprobador: { ...actor("enc", "encargada"), activo: false },
      }),
    ).toThrow(ErrorNoAutorizado);
    expect(() =>
      validarAprobadorDePedido({
        ...base,
        aprobador: { ...actor("enc", "encargada"), vigenteHasta: "2026-12-01" },
      }),
    ).toThrow(ErrorNoAutorizado);
  });

  it("pedido del central: ni la vendedora ni ventas_online ni operaciones aprueban", () => {
    const base = { requerido: "encargada" as const, solicitanteId: "otra", localId: null, ahora };
    for (const rol of ["vendedora", "ventas_online", "operaciones", "gerente"] as const) {
      expect(() => validarAprobadorDePedido({ ...base, aprobador: actor("x", rol) })).toThrow(
        ErrorNoAutorizado,
      );
    }
  });

  it("pedido del central: la encargada aprueba en su tope exacto; un céntimo por encima, no", () => {
    // Topes de la política: vendedora 5 %, encargada 15 %. Bruto S/ 100.00.
    const politica = { topeVendedora: "5", topeEncargada: "15" };
    const requeridoPara = (descuento: string) =>
      aprobadorRequerido({
        descuento: aprobacionDescuento({
          bruto: "100.00",
          descuento,
          politica,
          hayOtraEncargada: true,
        }),
        bajoCosto: false,
      });
    const deOtraTienda = actor("enc2", "encargada", [OTRA_TIENDA]);
    const validar = (descuento: string) =>
      validarAprobadorDePedido({
        requerido: requeridoPara(descuento) ?? "encargada",
        aprobador: deOtraTienda,
        solicitanteId: "onl",
        localId: null,
        ahora,
      });

    expect(requeridoPara("15.00")).toBe("encargada");
    expect(() => validar("15.00")).not.toThrow();
    expect(requeridoPara("15.01")).toBe("admin");
    expect(() => validar("15.01")).toThrow(ErrorNoAutorizado);
  });

  it("pedido del central: la venta bajo costo sigue siendo solo del admin", () => {
    const requerido = aprobadorRequerido({ descuento: "encargada", bajoCosto: true });
    expect(requerido).toBe("admin");
    const base = { requerido: requerido ?? "admin", solicitanteId: "onl", localId: null, ahora };
    expect(() =>
      validarAprobadorDePedido({ ...base, aprobador: actor("enc2", "encargada", [OTRA_TIENDA]) }),
    ).toThrow(ErrorNoAutorizado);
    expect(() =>
      validarAprobadorDePedido({ ...base, aprobador: actor("adm", "admin", []) }),
    ).not.toThrow();
  });

  it("pedido del central: la encargada no aprueba lo que ella misma pidió", () => {
    expect(() =>
      validarAprobadorDePedido({
        requerido: "encargada",
        aprobador: actor("enc", "encargada"),
        solicitanteId: "enc",
        localId: null,
        ahora,
      }),
    ).toThrow(/otra persona/i);
  });

  it("un descuento que pide al admin no lo aprueba una encargada", () => {
    expect(() =>
      validarAprobadorDePedido({
        requerido: "admin",
        aprobador: actor("enc", "encargada"),
        solicitanteId: "onl",
        localId: TIENDA,
        ahora,
      }),
    ).toThrow();
  });

  it("el admin aprueba lo de admin, también con el pedido sin tienda", () => {
    for (const localId of [TIENDA, null]) {
      expect(() =>
        validarAprobadorDePedido({
          requerido: "admin",
          aprobador: actor("adm", "admin", []),
          solicitanteId: "onl",
          localId,
          ahora,
        }),
      ).not.toThrow();
    }
  });

  it("nadie se aprueba a sí mismo, ni el admin", () => {
    expect(() =>
      validarAprobadorDePedido({
        requerido: "admin",
        aprobador: actor("adm", "admin", []),
        solicitanteId: "adm",
        localId: TIENDA,
        ahora,
      }),
    ).toThrow(/otra persona/i);
  });

  it("quien arma el pedido (ventas_online) no aprueba nada", () => {
    expect(() =>
      validarAprobadorDePedido({
        requerido: "encargada",
        aprobador: actor("onl", "ventas_online", []),
        solicitanteId: "otra",
        localId: TIENDA,
        ahora,
      }),
    ).toThrow();
  });
});

describe("localQueAprueba: de qué tienda es la encargada que aprueba", () => {
  it("si sale de una tienda, la de esa tienda", () => {
    expect(localQueAprueba({ localId: TIENDA, tipoLocal: "tienda" })).toBe(TIENDA);
  });

  it("si sale del central (local de tipo almacén), ninguna en particular: null", () => {
    expect(localQueAprueba({ localId: "local-central", tipoLocal: "almacen" })).toBe(null);
  });

  it("si sale de la tienda virtual, se trata como su local (no como el central)", () => {
    expect(localQueAprueba({ localId: "local-web", tipoLocal: "virtual" })).toBe("local-web");
  });
});
