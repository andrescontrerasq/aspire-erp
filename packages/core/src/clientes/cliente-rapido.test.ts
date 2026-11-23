import { describe, expect, it } from "vitest";
import { esquemaClienteRapido, problemaDocumento, tipoDocumentoProbable } from ".";

// docs/modulos/pos.md, sección 5 («Registro rápido») y punto 38 de la revisión.
const RUC = "20601234565";

function mensajes(datos: unknown): string[] {
  const r = esquemaClienteRapido.safeParse(datos);
  return r.success ? [] : r.error.issues.map((i) => i.message);
}

describe("tipoDocumentoProbable", () => {
  it("8 dígitos es DNI y 11 es RUC", () => {
    expect(tipoDocumentoProbable("45678912")).toBe("1");
    expect(tipoDocumentoProbable(" 20601234565 ")).toBe("6");
  });

  it("lo demás lo elige quien registra", () => {
    expect(tipoDocumentoProbable("001234567")).toBeNull();
    expect(tipoDocumentoProbable("AB123456")).toBeNull();
    expect(tipoDocumentoProbable("4567891")).toBeNull();
  });
});

describe("problemaDocumento", () => {
  it("DNI de 8 dígitos", () => {
    expect(problemaDocumento("1", "45678912")).toBeNull();
    expect(problemaDocumento("1", "4567891")).toBe("El DNI tiene 8 dígitos.");
    expect(problemaDocumento("1", "4567891A")).toBe("El DNI tiene 8 dígitos.");
  });

  it("RUC con su dígito verificador", () => {
    expect(problemaDocumento("6", RUC)).toBeNull();
    expect(problemaDocumento("6", "20601234566")).toMatch(/RUC no es válido/);
  });

  it("carné y pasaporte: de 4 a 12 letras o números", () => {
    expect(problemaDocumento("4", "001234567")).toBeNull();
    expect(problemaDocumento("7", "ab123456")).toBeNull();
    expect(problemaDocumento("7", "AB 123")).toMatch(/pasaporte/);
    expect(problemaDocumento("4", "123")).toMatch(/carné/);
    expect(problemaDocumento("4", "1234567890123")).toMatch(/carné/);
  });

  it("VARIOS no se registra", () => {
    expect(problemaDocumento("0", "00000000")).toBe("Elige el tipo de documento.");
  });
});

describe("esquemaClienteRapido", () => {
  it("con DNI basta el número y el nombre; lo opcional queda nulo", () => {
    const r = esquemaClienteRapido.parse({
      tipoDocumento: "1",
      numeroDocumento: " 45678912 ",
      nombre: "  Rosa   Quispe ",
      telefono: "",
    });
    expect(r).toEqual({
      tipoDocumento: "1",
      numeroDocumento: "45678912",
      nombre: "Rosa Quispe",
      direccion: null,
      telefono: null,
      email: null,
      aceptaMarketing: false,
    });
  });

  it("el pasaporte se guarda en mayúsculas", () => {
    const r = esquemaClienteRapido.parse({
      tipoDocumento: "7",
      numeroDocumento: "ab123456",
      nombre: "John Smith",
    });
    expect(r.numeroDocumento).toBe("AB123456");
  });

  it("con RUC pide la dirección", () => {
    expect(
      mensajes({ tipoDocumento: "6", numeroDocumento: RUC, nombre: "Club Los Andes" }),
    ).toEqual(["Con RUC, escribe la dirección fiscal: va en la factura."]);
    expect(
      mensajes({
        tipoDocumento: "6",
        numeroDocumento: RUC,
        nombre: "Club Los Andes",
        direccion: "Av. Arequipa 1234, Lince",
      }),
    ).toEqual([]);
  });

  it("rechaza el documento que no corresponde a su tipo", () => {
    expect(mensajes({ tipoDocumento: "1", numeroDocumento: RUC, nombre: "Rosa" })).toEqual([
      "El DNI tiene 8 dígitos.",
    ]);
  });

  it("rechaza VARIOS, el nombre vacío, el correo y el teléfono mal escritos", () => {
    expect(mensajes({ tipoDocumento: "0", numeroDocumento: "00000000", nombre: "X" })).toContain(
      "Elige el tipo de documento.",
    );
    expect(mensajes({ tipoDocumento: "1", numeroDocumento: "45678912", nombre: " " })).toEqual([
      "Escribe el nombre o la razón social.",
    ]);
    expect(
      mensajes({
        tipoDocumento: "1",
        numeroDocumento: "45678912",
        nombre: "Rosa",
        email: "rosa@",
        telefono: "abc",
      }),
    ).toEqual(["El teléfono solo lleva números, espacios y + ( ) -.", "El correo no es válido."]);
  });

  it("el consentimiento de marketing es opcional y explícito", () => {
    const r = esquemaClienteRapido.parse({
      tipoDocumento: "1",
      numeroDocumento: "45678912",
      nombre: "Rosa",
      telefono: "987 654 321",
      aceptaMarketing: true,
    });
    expect(r).toMatchObject({ telefono: "987 654 321", aceptaMarketing: true });
  });
});
