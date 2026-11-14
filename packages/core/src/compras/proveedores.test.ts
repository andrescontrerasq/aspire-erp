import { describe, expect, it } from "vitest";
import { esquemaPoliticaLiberacion, esquemaProveedor } from "./proveedores";

// RUC ficticio con dígito verificador válido (el de la empresa demo).
const RUC_VALIDO = "20999999990";

const base = {
  ruc: RUC_VALIDO,
  razonSocial: "Mayorista Demo S.A.C.",
  contacto: null,
  telefono: null,
  email: null,
  direccion: null,
};

describe("esquemaProveedor", () => {
  it("acepta un RUC con dígito verificador válido y recorta los textos", () => {
    const datos = esquemaProveedor.parse({
      ...base,
      ruc: ` ${RUC_VALIDO} `,
      razonSocial: "  Mayorista Demo S.A.C. ",
    });
    expect(datos.ruc).toBe(RUC_VALIDO);
    expect(datos.razonSocial).toBe("Mayorista Demo S.A.C.");
  });

  it("rechaza un RUC con dígito verificador inválido", () => {
    expect(esquemaProveedor.safeParse({ ...base, ruc: "20999999991" }).success).toBe(false);
  });

  it("rechaza un RUC que no tiene 11 dígitos", () => {
    expect(esquemaProveedor.safeParse({ ...base, ruc: "2099999999" }).success).toBe(false);
  });

  it("guarda como nulo un dato opcional vacío", () => {
    const datos = esquemaProveedor.parse({ ...base, contacto: "  ", telefono: "", email: "" });
    expect(datos.contacto).toBeNull();
    expect(datos.telefono).toBeNull();
    expect(datos.email).toBeNull();
  });

  it("valida el teléfono y el correo cuando se escriben", () => {
    expect(esquemaProveedor.safeParse({ ...base, telefono: "+51 999 888 777" }).success).toBe(true);
    expect(esquemaProveedor.safeParse({ ...base, telefono: "llamar tarde" }).success).toBe(false);
    expect(esquemaProveedor.safeParse({ ...base, email: "ventas@demo.pe" }).success).toBe(true);
    expect(esquemaProveedor.safeParse({ ...base, email: "ventas@" }).success).toBe(false);
  });

  it("exige la razón social", () => {
    expect(esquemaProveedor.safeParse({ ...base, razonSocial: " " }).success).toBe(false);
  });
});

describe("esquemaPoliticaLiberacion", () => {
  it("acepta los montos iniciales", () => {
    const politica = { limiteNivel1: "1000.00", limiteNivel2: "5000.00" };
    expect(esquemaPoliticaLiberacion.parse(politica)).toEqual(politica);
  });

  it("rechaza el primer monto en cero", () => {
    const r = esquemaPoliticaLiberacion.safeParse({ limiteNivel1: "0", limiteNivel2: "5000" });
    expect(r.success).toBe(false);
  });

  it("rechaza el segundo monto igual o menor que el primero", () => {
    for (const limiteNivel2 of ["1000.00", "999.99"]) {
      const r = esquemaPoliticaLiberacion.safeParse({ limiteNivel1: "1000.00", limiteNivel2 });
      expect(r.success).toBe(false);
    }
  });

  it("rechaza más de 2 decimales, negativos y texto", () => {
    for (const limiteNivel1 of ["1000.001", "-5", "mil"]) {
      const r = esquemaPoliticaLiberacion.safeParse({ limiteNivel1, limiteNivel2: "5000" });
      expect(r.success).toBe(false);
    }
  });
});
