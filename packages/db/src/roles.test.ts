import { describe, expect, it } from "vitest";
import { leerConfigRoles, ROL_API, ROL_RESPALDO } from "./roles";

const base = {
  ADMIN_DATABASE_URL: "postgres://aspire:admin_local@localhost:5432/aspire_dev",
  DB_MIGRATOR_PASSWORD: "migrador-clave-de-prueba",
  DB_APP_PASSWORD: "app-clave-de-prueba-xxx",
  DB_ANALYTICS_PASSWORD: "analytics-clave-de-prueba",
  DB_API_PASSWORD: "api-clave-de-prueba-xxxxx",
};

describe("leerConfigRoles", () => {
  it("devuelve la URL de administrador y las cuatro claves", () => {
    const config = leerConfigRoles(base);
    expect(config.urlAdmin).toBe(base.ADMIN_DATABASE_URL);
    expect(config.claves).toEqual({
      migrador: base.DB_MIGRATOR_PASSWORD,
      app: base.DB_APP_PASSWORD,
      analytics: base.DB_ANALYTICS_PASSWORD,
      api: base.DB_API_PASSWORD,
    });
  });

  it("la base se marca como de producción solo con ENTORNO_BASE=production (ADR 0023)", () => {
    expect(leerConfigRoles(base).marcarProduccion).toBe(false);
    for (const [valor, marca] of [
      ["production", true],
      ["development", false],
      ["", false],
    ] as const) {
      expect(leerConfigRoles({ ...base, ENTORNO_BASE: valor }).marcarProduccion).toBe(marca);
    }
    expect(() => leerConfigRoles({ ...base, ENTORNO_BASE: "produccion" })).toThrow(/ENTORNO_BASE/);
  });

  it("el rol de la API se llama aspire_api (ADR 0017)", () => {
    expect(ROL_API).toBe("aspire_api");
  });

  it("la clave de la API es obligatoria: sin ella no se prepara el rol", () => {
    const incompleto: Record<string, string> = { ...base };
    delete incompleto.DB_API_PASSWORD;
    expect(() => leerConfigRoles(incompleto)).toThrow(/DB_API_PASSWORD/);
  });

  it("rechaza una clave de la API de menos de 16 caracteres, sin repetirla", () => {
    let mensaje = "";
    try {
      leerConfigRoles({ ...base, DB_API_PASSWORD: "corta-api" });
    } catch (error) {
      mensaje = (error as Error).message;
    }
    expect(mensaje).toMatch(/DB_API_PASSWORD/);
    expect(mensaje).not.toContain("corta-api");
  });

  it("la clave de la API no puede ser la de ningún otro rol", () => {
    for (const otra of [
      "DB_MIGRATOR_PASSWORD",
      "DB_APP_PASSWORD",
      "DB_ANALYTICS_PASSWORD",
    ] as const) {
      expect(() => leerConfigRoles({ ...base, DB_API_PASSWORD: base[otra] })).toThrow(
        /propia contraseña/,
      );
    }
  });

  it("sin DB_RESPALDO_PASSWORD (o vacía) no pide el rol de respaldo: en desarrollo no hace falta", () => {
    expect(leerConfigRoles(base).claves.respaldo).toBeUndefined();
    expect(leerConfigRoles({ ...base, DB_RESPALDO_PASSWORD: "" }).claves.respaldo).toBeUndefined();
  });

  it("con DB_RESPALDO_PASSWORD prepara aspire_respaldo, con clave propia de 16 caracteres o más", () => {
    expect(ROL_RESPALDO).toBe("aspire_respaldo");
    const clave = "respaldo-clave-de-prueba";
    expect(leerConfigRoles({ ...base, DB_RESPALDO_PASSWORD: clave }).claves.respaldo).toBe(clave);
    expect(() => leerConfigRoles({ ...base, DB_RESPALDO_PASSWORD: "corta" })).toThrow(
      /DB_RESPALDO_PASSWORD/,
    );
    expect(() =>
      leerConfigRoles({ ...base, DB_RESPALDO_PASSWORD: base.DB_MIGRATOR_PASSWORD }),
    ).toThrow(/propia contraseña/);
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
