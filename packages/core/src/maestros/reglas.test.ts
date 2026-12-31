import { describe, expect, it } from "vitest";
import {
  esquemaCuentasDePago,
  esquemaEmpresa,
  esquemaLocal,
  esquemaSerie,
  validarDestinoSerie,
} from "./reglas";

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

  it("el horario es opcional, de hasta 200 caracteres, y en blanco es null (RC-12, RC-13)", () => {
    const horario = (v: string) => esquemaLocal.safeParse({ ...ok, horarioAtencion: v });
    expect(esquemaLocal.parse(ok).horarioAtencion).toBeUndefined();
    expect(horario("  Lun a sáb  ").data?.horarioAtencion).toBe("Lun a sáb");
    expect(horario("   ").data?.horarioAtencion).toBeNull();
    expect(horario("x".repeat(200)).success).toBe(true);
    expect(horario("x".repeat(201)).success).toBe(false);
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

describe("esquemaLocal: local virtual (pedidos-mensaje.md, 17.1)", () => {
  const chat = {
    codigo: "CHAT",
    nombre: "Ventas por chat",
    tipo: "virtual",
    canalVirtual: "chat",
    direccion: "Jr. Prueba 1",
    ubigeo: "150101",
    codigoEstablecimientoSunat: "0003",
  };

  it("LV-01: un local virtual dice su canal; una tienda o un almacén, nunca", () => {
    expect(esquemaLocal.parse(chat).canalVirtual).toBe("chat");
    expect(esquemaLocal.parse({ ...chat, canalVirtual: "web" }).canalVirtual).toBe("web");
    expect(esquemaLocal.safeParse({ ...chat, canalVirtual: undefined }).success).toBe(false);
    expect(esquemaLocal.safeParse({ ...chat, tipo: "tienda" }).success).toBe(false);
    expect(esquemaLocal.safeParse({ ...chat, tipo: "almacen" }).success).toBe(false);
  });
});

describe("validarDestinoSerie", () => {
  it("LV-04: en un local virtual, factura, boleta y nota de crédito van sin caja", () => {
    for (const tipo of ["01", "03", "07"] as const) {
      expect(validarDestinoSerie(tipo, false, "virtual")).toBeNull();
      expect(validarDestinoSerie(tipo, true, "virtual")).toMatch(/caja/);
    }
  });

  it("LV-05: un local virtual no lleva serie de guías", () => {
    expect(validarDestinoSerie("09", false, "virtual")).toMatch(/no tiene almacén/);
  });

  it("LV-06: en una tienda o un almacén, la boleta sigue pidiendo caja", () => {
    for (const tipo of ["tienda", "almacen"] as const) {
      expect(validarDestinoSerie("03", false, tipo)).toBe(
        "Elige la caja donde se emitirá esta serie.",
      );
    }
  });

  it("factura, boleta y nota de crédito van en una caja", () => {
    for (const tipo of ["01", "03", "07"] as const) {
      expect(validarDestinoSerie(tipo, true, "tienda")).toBeNull();
      expect(validarDestinoSerie(tipo, false, "tienda")).toMatch(/caja/);
    }
  });

  it("la guía de remisión es del local, sin caja", () => {
    expect(validarDestinoSerie("09", false, "tienda")).toBeNull();
    expect(validarDestinoSerie("09", true, "tienda")).toMatch(/local/);
  });
});

describe("esquemaCuentasDePago", () => {
  it("acepta 9 dígitos que empiezan en 9 y deja vacío como sin cuenta", () => {
    expect(esquemaCuentasDePago.parse({ yape: " 987654321 ", plin: "" })).toEqual({
      yape: "987654321",
      plin: null,
    });
    expect(esquemaCuentasDePago.parse({ yape: "", plin: "" })).toEqual({ yape: null, plin: null });
  });

  it("rechaza números que no son celulares de 9 dígitos", () => {
    for (const malo of ["87654321", "8765432100", "98765432a", "01234567"]) {
      expect(esquemaCuentasDePago.safeParse({ yape: malo, plin: "" }).success, malo).toBe(false);
    }
  });
});
