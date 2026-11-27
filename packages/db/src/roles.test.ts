import { describe, expect, it } from "vitest";
import { leerConfigRoles } from "./roles";

const base = {
  ADMIN_DATABASE_URL: "postgres://aspire:admin_local@localhost:5432/aspire_dev",
  DB_MIGRATOR_PASSWORD: "migrador-clave-de-prueba",
  DB_APP_PASSWORD: "app-clave-de-prueba-xxx",
  DB_ANALYTICS_PASSWORD: "analytics-clave-de-prueba",
};

describe("leerConfigRoles", () => {
  it("devuelve la URL de administrador y las tres claves", () => {
    const config = leerConfigRoles(base);
    expect(config.urlAdmin).toBe(base.ADMIN_DATABASE_URL);
    expect(config.claves).toEqual({
      migrador: base.DB_MIGRATOR_PASSWORD,
      app: base.DB_APP_PASSWORD,
      analytics: base.DB_ANALYTICS_PASSWORD,
    });
  });

  it("falla si falta una clave y nombra la variable, no el valor", () => {
    const incompleto: Record<string, string> = { ...base };
    delete incompleto.DB_APP_PASSWORD;
    expect(() => leerConfigRoles(incompleto)).toThrow(/DB_APP_PASSWORD/);
  });

  it("rechaza claves de menos de 16 caracteres", () => {
    expect(() => leerConfigRoles({ ...base, DB_APP_PASSWORD: "corta" })).toThrow(/DB_APP_PASSWORD/);
  });

  it("rechaza que dos roles compartan contraseña", () => {
    expect(() => leerConfigRoles({ ...base, DB_ANALYTICS_PASSWORD: base.DB_APP_PASSWORD })).toThrow(
      /propia contraseña/,
    );
  });

  it("no repite en el error ni la URL ni las claves", () => {
    let mensaje = "";
    try {
      leerConfigRoles({ ...base, ADMIN_DATABASE_URL: "mysql://u:secreta@h/x" });
    } catch (error) {
      mensaje = (error as Error).message;
    }
    expect(mensaje).toMatch(/ADMIN_DATABASE_URL/);
    expect(mensaje).not.toMatch(/secreta|clave-de-prueba/);
  });
});
