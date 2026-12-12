import { describe, expect, it } from "vitest";
import { proveedorCorreoDesdeEntorno } from "./entorno";

describe("proveedorCorreoDesdeEntorno", () => {
  it("sin CORREO usa el archivo", () => {
    expect(proveedorCorreoDesdeEntorno({}).modo).toBe("archivo");
    expect(proveedorCorreoDesdeEntorno({ CORREO: "", CORREO_CARPETA: "" }).modo).toBe("archivo");
  });
  it("resend exige llave y remitente, y no muestra sus valores", () => {
    expect(() =>
      proveedorCorreoDesdeEntorno({ CORREO: "resend", RESEND_API_KEY: "re_secreta" }),
    ).toThrow(/CORREO_REMITENTE/);
    expect(() =>
      proveedorCorreoDesdeEntorno({ CORREO: "resend", RESEND_API_KEY: "re_secreta" }),
    ).not.toThrow(/re_secreta/);
    expect(
      proveedorCorreoDesdeEntorno({
        CORREO: "resend",
        RESEND_API_KEY: "re_k",
        CORREO_REMITENTE: "Aspire <p@n.example.com>",
      }).modo,
    ).toBe("resend");
  });
  it("un modo desconocido falla", () => {
    expect(() => proveedorCorreoDesdeEntorno({ CORREO: "smtp" })).toThrow(/CORREO/);
  });
});
