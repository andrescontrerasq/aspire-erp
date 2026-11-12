import { describe, expect, it } from "vitest";
import { esquemaEmpresa, esquemaLocal, esquemaSerie, validarDestinoSerie } from "./reglas";

const empresaOk = {
  ruc: "20100047218",
  razonSocial: "Aspire S.A.C.",
  nombreComercial: null,
  direccionFiscal: "Av. Siempre Viva 123",
  ubigeo: "150101",
};

describe("esquemaEmpresa", () => {
  it("acepta datos completos y rechaza un RUC con dígito verificador incorrecto", () => {
    expect(esquemaEmpresa.safeParse(empresaOk).success).toBe(true);
    const r = esquemaEmpresa.safeParse({ ...empresaOk, ruc: "20100047219" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("El RUC no es válido.");
  });

  it("el ubigeo tiene 6 dígitos", () => {
    expect(esquemaEmpresa.safeParse({ ...empresaOk, ubigeo: "15010" }).success).toBe(false);
  });
});

describe("esquemaLocal", () => {
  const ok = {
    codigo: "TDA3",
    nombre: "Tienda 3",
    tipo: "tienda",
    direccion: "Jr. Prueba 1",
    ubigeo: "150101",
    codigoEstablecimientoSunat: "0003",
  };

  it("pasa el código a mayúsculas y exige 2 a 10 letras o números", () => {
    expect(esquemaLocal.parse({ ...ok, codigo: "tda3" }).codigo).toBe("TDA3");
    expect(esquemaLocal.safeParse({ ...ok, codigo: "T" }).success).toBe(false);
    expect(esquemaLocal.safeParse({ ...ok, codigo: "TDA-3" }).success).toBe(false);
  });

  it("el código de establecimiento SUNAT tiene 4 dígitos", () => {
    expect(esquemaLocal.safeParse({ ...ok, codigoEstablecimientoSunat: "3" }).success).toBe(false);
  });
});

describe("esquemaSerie", () => {
  it("valida el formato según el tipo y pasa a mayúsculas", () => {
    expect(esquemaSerie.parse({ tipoDocumento: "01", serie: "f003" }).serie).toBe("F003");
    const r = esquemaSerie.safeParse({ tipoDocumento: "01", serie: "B003" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/factura empieza con F/);
  });
});

describe("validarDestinoSerie", () => {
  it("factura, boleta y nota de crédito van en una caja", () => {
    for (const tipo of ["01", "03", "07"] as const) {
      expect(validarDestinoSerie(tipo, true)).toBeNull();
      expect(validarDestinoSerie(tipo, false)).toMatch(/caja/);
    }
  });

  it("la guía de remisión es del local, sin caja", () => {
    expect(validarDestinoSerie("09", false)).toBeNull();
    expect(validarDestinoSerie("09", true)).toMatch(/local/);
  });
});
