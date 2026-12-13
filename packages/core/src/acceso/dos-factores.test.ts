import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import {
  aBase32,
  codigoTotp,
  datosParaApp,
  deBase32,
  debeConfigurarDosFactores,
  exigeDosFactores,
  normalizarCodigo,
  validarQuitarDosFactores,
} from "./dos-factores";
import { ErrorNoAutorizado, ROLES, type Actor, type Rol } from "./permisos";

const actor = (rol: Rol, id = "a1"): Actor => ({
  id,
  rol,
  activo: true,
  vigenteHasta: null,
  locales: [],
});

describe("quién debe usar 2FA (13.2.2, 2F-01, 2F-08, 2F-11)", () => {
  it("2F-01 / 2F-08: admin, contador y gerente sin 2FA deben configurarlo", () => {
    for (const rol of ["admin", "contador", "gerente"] as const) {
      expect(exigeDosFactores(rol)).toBe(true);
      expect(debeConfigurarDosFactores({ rol, dosFactoresActivo: false })).toBe(true);
      expect(debeConfigurarDosFactores({ rol, dosFactoresActivo: true })).toBe(false);
    }
  });

  it("2F-08: vendedora, encargada, operaciones, compras y ventas_online entran sin código", () => {
    const sin = ROLES.filter((r) => !["admin", "contador", "gerente"].includes(r));
    expect(sin.sort()).toEqual(
      ["compras", "encargada", "operaciones", "vendedora", "ventas_online"].sort(),
    );
    for (const rol of sin) {
      expect(exigeDosFactores(rol)).toBe(false);
      expect(debeConfigurarDosFactores({ rol, dosFactoresActivo: false })).toBe(false);
    }
  });

  it("2F-11: una vendedora que pasa a contador debe configurarlo", () => {
    const vendedora = { rol: "vendedora" as Rol, dosFactoresActivo: false };
    expect(debeConfigurarDosFactores(vendedora)).toBe(false);
    expect(debeConfigurarDosFactores({ ...vendedora, rol: "contador" })).toBe(true);
  });

  it("13.2.8: quien deja de ser admin conserva su 2FA (no se le pide configurar nada)", () => {
    expect(debeConfigurarDosFactores({ rol: "vendedora", dosFactoresActivo: true })).toBe(false);
  });
});

describe("forma del código", () => {
  it("código de la app: 6 dígitos, se toleran espacios", () => {
    expect(normalizarCodigo("123456", "app")).toBe("123456");
    expect(normalizarCodigo(" 123 456 ", "app")).toBe("123456");
    expect(normalizarCodigo("12345", "app")).toBeNull();
    expect(normalizarCodigo("1234567", "app")).toBeNull();
    expect(normalizarCodigo("12a456", "app")).toBeNull();
  });

  it("código de respaldo: 10 caracteres con o sin guion, respeta mayúsculas", () => {
    expect(normalizarCodigo("AbC12-dE34f", "respaldo")).toBe("AbC12-dE34f");
    expect(normalizarCodigo("AbC12dE34f", "respaldo")).toBe("AbC12-dE34f");
    expect(normalizarCodigo("AbC12-dE34", "respaldo")).toBeNull();
    expect(normalizarCodigo("AbC12-dE34f!", "respaldo")).toBeNull();
  });
});

describe("datos para la app autenticadora", () => {
  it("cambia el correo por el usuario y conserva la clave", () => {
    const { uri, clave } = datosParaApp(
      "otpauth://totp/Aspire%20ERP:x%40sin-correo.aspire.invalid?secret=JBSWY3DPEHPK3PXP&issuer=Aspire+ERP&digits=6&period=30",
      "ana.contadora",
    );
    expect(clave).toBe("JBSWY3DPEHPK3PXP");
    expect(uri).toBe(
      "otpauth://totp/Aspire%20ERP:ana.contadora?secret=JBSWY3DPEHPK3PXP&issuer=Aspire+ERP&digits=6&period=30",
    );
  });

  it("rechaza una URI sin clave", () => {
    expect(() => datosParaApp("otpauth://totp/x?issuer=y", "u")).toThrow();
  });
});

describe("quitar el 2FA de alguien (13.2.7, 2F-10)", () => {
  it("un admin puede quitar el de otro", () => {
    expect(() => validarQuitarDosFactores(actor("admin", "a1"), "otro")).not.toThrow();
  });

  it("2F-10: un admin no puede quitarse el suyo desde la ficha", () => {
    expect(() => validarQuitarDosFactores(actor("admin", "a1"), "a1")).toThrow(ErrorDeNegocio);
  });

  it("2F-10: operaciones (y cualquier otro rol) es rechazado", () => {
    for (const rol of ROLES.filter((r) => r !== "admin")) {
      expect(() => validarQuitarDosFactores(actor(rol), "otro")).toThrow(ErrorNoAutorizado);
    }
  });
});

describe("TOTP (RFC 6238), lo que calcula el celular", () => {
  const claveRfc = aBase32(new TextEncoder().encode("12345678901234567890"));

  it("Base32 ida y vuelta", () => {
    expect(claveRfc).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(new TextDecoder().decode(deBase32(claveRfc))).toBe("12345678901234567890");
  });

  it("vectores de prueba del RFC 6238 (SHA-1, 8 dígitos)", () => {
    expect(codigoTotp(claveRfc, new Date(59_000), 8)).toBe("94287082");
    expect(codigoTotp(claveRfc, new Date(1_111_111_109_000), 8)).toBe("07081804");
    expect(codigoTotp(claveRfc, new Date(1_234_567_890_000), 8)).toBe("89005924");
  });

  it("6 dígitos por defecto; cambia cada 30 segundos", () => {
    expect(codigoTotp(claveRfc, new Date(59_000))).toBe("287082");
    expect(codigoTotp(claveRfc, new Date(60_000))).not.toBe(codigoTotp(claveRfc, new Date(59_000)));
  });
});
