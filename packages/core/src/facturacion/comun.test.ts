import { describe, expect, it } from "vitest";
import { enmascararCorreo, estadoEnCaja } from "./comun";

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
