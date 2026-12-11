import { describe, expect, it } from "vitest";
import type { Actor } from "../acceso/permisos";
import { documentoParaActor, enmascararDocumento } from "./documento";

// La regla de clientes.md: el documento se ve completo con `clientes.ver`; quien no lo tiene ve
// solo los últimos 4 caracteres (para reconocerlo sin tener el dato personal).
const actor = (rol: Actor["rol"]): Actor => ({
  id: "00000000-0000-4000-8000-000000000001",
  rol,
  locales: [],
  activo: true,
  vigenteHasta: null,
});

describe("enmascararDocumento", () => {
  it("deja los últimos 4 caracteres de un DNI y de un RUC", () => {
    expect(enmascararDocumento("40123456")).toBe("****3456");
    expect(enmascararDocumento("20601234565")).toBe("****4565");
  });

  it("un documento de 4 caracteres o menos no se muestra", () => {
    expect(enmascararDocumento("1234")).toBe("****");
    expect(enmascararDocumento("")).toBe("****");
  });

  it("ignora los espacios de los extremos", () => {
    expect(enmascararDocumento(" 40123456 ")).toBe("****3456");
  });
});

describe("documentoParaActor", () => {
  it("completo para quien tiene clientes.ver (admin y gerente)", () => {
    expect(documentoParaActor(actor("admin"), "40123456")).toBe("40123456");
    expect(documentoParaActor(actor("gerente"), "40123456")).toBe("40123456");
  });

  it("enmascarado para quien no tiene clientes.ver", () => {
    expect(documentoParaActor(actor("vendedora"), "40123456")).toBe("****3456");
    expect(documentoParaActor(actor("contador"), "20601234565")).toBe("****4565");
  });

  it("sin documento (VARIOS) devuelve nulo", () => {
    expect(documentoParaActor(actor("admin"), null)).toBeNull();
    expect(documentoParaActor(actor("vendedora"), null)).toBeNull();
  });
});
