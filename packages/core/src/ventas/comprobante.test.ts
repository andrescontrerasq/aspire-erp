import { describe, expect, it } from "vitest";
import { validarClienteComprobante, type ClienteDeVenta } from ".";

// docs/modulos/pos.md, sección 5 («Cliente y tipo de comprobante»).
const VARIOS: ClienteDeVenta = {
  tipoDocumento: "0",
  numeroDocumento: "00000000",
  nombre: "VARIOS",
  direccion: null,
};
const CON_DNI: ClienteDeVenta = {
  tipoDocumento: "1",
  numeroDocumento: "45678912",
  nombre: "Rosa Quispe",
  direccion: null,
};
const EMPRESA: ClienteDeVenta = {
  tipoDocumento: "6",
  numeroDocumento: "20601234565",
  nombre: "Club Deportivo Los Andes S.A.C.",
  direccion: "Av. Arequipa 1234, Lince",
};

describe("validarClienteComprobante · boleta", () => {
  it("a VARIOS hasta S/ 699.99", () => {
    expect(() =>
      validarClienteComprobante({ tipo: "03", total: "699.99", cliente: VARIOS }),
    ).not.toThrow();
  });

  it("desde S/ 700.00 exige identificar al cliente", () => {
    expect(() =>
      validarClienteComprobante({ tipo: "03", total: "700.00", cliente: VARIOS }),
    ).toThrow(expect.objectContaining({ codigo: "CLIENTE_REQUERIDO" }));
  });

  it("desde S/ 700.00 con DNI, carné de extranjería, pasaporte o RUC", () => {
    const clientes: ClienteDeVenta[] = [
      CON_DNI,
      { ...CON_DNI, tipoDocumento: "4", numeroDocumento: "001234567" },
      { ...CON_DNI, tipoDocumento: "7", numeroDocumento: "AB123456" },
      EMPRESA,
    ];
    for (const cliente of clientes) {
      expect(() =>
        validarClienteComprobante({ tipo: "03", total: "750.00", cliente }),
      ).not.toThrow();
    }
  });

  it("un DNI que no tiene 8 dígitos no identifica al cliente", () => {
    expect(() =>
      validarClienteComprobante({
        tipo: "03",
        total: "750.00",
        cliente: { ...CON_DNI, numeroDocumento: "4567891" },
      }),
    ).toThrow(expect.objectContaining({ codigo: "DOCUMENTO_INVALIDO" }));
  });
});

describe("validarClienteComprobante · factura", () => {
  it("con RUC válido y dirección, por cualquier monto", () => {
    expect(() =>
      validarClienteComprobante({ tipo: "01", total: "59.90", cliente: EMPRESA }),
    ).not.toThrow();
    // persona natural con negocio (RUC 10)
    expect(() =>
      validarClienteComprobante({
        tipo: "01",
        total: "59.90",
        cliente: { ...EMPRESA, numeroDocumento: "10456789124" },
      }),
    ).not.toThrow();
  });

  it("sin RUC (VARIOS o DNI): rechazada", () => {
    for (const cliente of [VARIOS, CON_DNI]) {
      expect(() => validarClienteComprobante({ tipo: "01", total: "59.90", cliente })).toThrow(
        expect.objectContaining({ codigo: "RUC_REQUERIDO" }),
      );
    }
  });

  it("RUC con dígito verificador errado: rechazada", () => {
    expect(() =>
      validarClienteComprobante({
        tipo: "01",
        total: "59.90",
        cliente: { ...EMPRESA, numeroDocumento: "20601234564" },
      }),
    ).toThrow(expect.objectContaining({ codigo: "RUC_INVALIDO" }));
  });

  it("sin dirección (o en blanco): rechazada", () => {
    for (const direccion of [null, "", "   "]) {
      expect(() =>
        validarClienteComprobante({
          tipo: "01",
          total: "59.90",
          cliente: { ...EMPRESA, direccion },
        }),
      ).toThrow(expect.objectContaining({ codigo: "DIRECCION_REQUERIDA" }));
    }
  });
});
