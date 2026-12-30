import { describe, expect, it } from "vitest";
import { enmascararCorreo, estadoEnCaja, estadoEnTicket } from "./comun";

describe("estadoEnCaja", () => {
  it.each(["pendiente", "enviado"] as const)("%s es «en proceso» para quien vende", (estado) => {
    expect(estadoEnCaja(estado, false)).toBe("en_proceso");
  });

  it("aceptado y observado se muestran tal cual", () => {
    expect(estadoEnCaja("aceptado", false)).toBe("aceptado");
    expect(estadoEnCaja("observado", false)).toBe("observado");
  });

  it("aceptado u observado con la venta anulada: por dar de baja", () => {
    expect(estadoEnCaja("aceptado", true)).toBe("por_dar_de_baja");
    expect(estadoEnCaja("observado", true)).toBe("por_dar_de_baja");
  });

  it("un pendiente de una venta anulada sigue en proceso: primero se emite", () => {
    expect(estadoEnCaja("pendiente", true)).toBe("en_proceso");
  });

  it("rechazado y de baja son terminales", () => {
    expect(estadoEnCaja("rechazado", false)).toBe("rechazado");
    expect(estadoEnCaja("de_baja", true)).toBe("de_baja");
  });
});

describe("estadoEnTicket (casos RB-06 a RB-09, 2026-12-30)", () => {
  const enviada = {
    tipoDocumento: "03",
    serie: "B001",
    estadoSunat: "enviado",
    porDarDeBaja: false,
    codigoRespuesta: null,
    descripcionRespuesta: null,
    hash: "hash",
    qrCadena: "qr",
  } as const;

  it("RB-06: boleta recibida por Nubefact, con QR y hash: se entrega con ellos", () => {
    expect(estadoEnTicket(enviada)).toBe("por_informar");
  });

  it.each([
    ["pendiente", { estadoSunat: "pendiente" }],
    ["con código de excepción", { codigoRespuesta: "0109" }],
    ["con mensaje de error sin código", { descripcionRespuesta: "Fallo del servicio" }],
    ["sin QR", { qrCadena: null }],
    ["sin hash", { hash: null }],
  ] as const)("RB-07: boleta %s sigue en proceso", (_, cambio) => {
    expect(estadoEnTicket({ ...enviada, ...cambio })).toBe("en_proceso");
  });

  it("RB-08: con la venta anulada sigue en proceso, sin QR", () => {
    expect(estadoEnTicket({ ...enviada, porDarDeBaja: true })).toBe("en_proceso");
  });

  it("RB-09: la nota de crédito de una boleta, igual que la boleta", () => {
    expect(estadoEnTicket({ ...enviada, tipoDocumento: "07" })).toBe("por_informar");
  });

  it("una factura enviada, o su nota, sigue en proceso", () => {
    expect(estadoEnTicket({ ...enviada, tipoDocumento: "01", serie: "F001" })).toBe("en_proceso");
    expect(estadoEnTicket({ ...enviada, tipoDocumento: "07", serie: "F001" })).toBe("en_proceso");
  });

  it("los demás estados no cambian", () => {
    expect(estadoEnTicket({ ...enviada, estadoSunat: "aceptado" })).toBe("aceptado");
    expect(estadoEnTicket({ ...enviada, estadoSunat: "rechazado" })).toBe("rechazado");
  });
});

describe("enmascararCorreo", () => {
  it("deja la primera letra y el dominio", () => {
    expect(enmascararCorreo("ana.quispe@correo.pe")).toBe("a***@correo.pe");
  });

  it("un usuario de una letra también se tapa", () => {
    expect(enmascararCorreo("a@x.pe")).toBe("a***@x.pe");
  });

  it("no parte una letra con tilde ni un emoji", () => {
    expect(enmascararCorreo("ñandú@correo.pe")).toBe("ñ***@correo.pe");
  });

  it("sin arroba no muestra nada", () => {
    expect(enmascararCorreo("sin-arroba")).toBe("***");
  });
});
