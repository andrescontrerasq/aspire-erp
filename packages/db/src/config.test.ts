import { describe, expect, it } from "vitest";
import { leerUrlApi, leerUrlBaseDatos, leerUrlMigraciones } from "./config";

describe("leerUrlApi", () => {
  it("devuelve la URL del rol de la API (aspire_api)", () => {
    const url = "postgres://aspire_api:clave@localhost:5432/aspire_dev";
    expect(leerUrlApi({ API_DATABASE_URL: url })).toBe(url);
  });

  it("falla si falta y nombra la variable", () => {
    expect(() => leerUrlApi({})).toThrow(/API_DATABASE_URL/);
  });

  it("no usa DATABASE_URL como reemplazo: la API no corre con el rol de la app", () => {
    expect(() => leerUrlApi({ DATABASE_URL: "postgres://aspire_app:clave@localhost/x" })).toThrow(
      /API_DATABASE_URL/,
    );
  });

  it("falla con otro protocolo y no muestra la contraseña en el mensaje", () => {
    let mensaje = "";
    try {
      leerUrlApi({ API_DATABASE_URL: "mysql://u:secreta@localhost/x" });
    } catch (error) {
      mensaje = (error as Error).message;
    }
    expect(mensaje).toMatch(/API_DATABASE_URL/);
    expect(mensaje).not.toContain("secreta");
  });
});

describe("leerUrlBaseDatos", () => {
  it("devuelve la URL cuando es postgres://", () => {
    const url = "postgres://usuario:clave@localhost:5432/aspire_dev";
    expect(leerUrlBaseDatos({ DATABASE_URL: url })).toBe(url);
  });

  it("falla si falta la variable", () => {
    expect(() => leerUrlBaseDatos({})).toThrow(/DATABASE_URL/);
  });

  it("falla con otro protocolo y no muestra la contraseña en el mensaje", () => {
    let mensaje = "";
    try {
      leerUrlBaseDatos({ DATABASE_URL: "mysql://u:secreta@localhost/x" });
    } catch (error) {
      mensaje = (error as Error).message;
    }
    expect(mensaje).toMatch(/DATABASE_URL/);
    expect(mensaje).not.toContain("secreta");
  });
});

describe("leerUrlMigraciones", () => {
  it("devuelve la URL del migrador", () => {
    const url = "postgres://aspire_migrator:clave@localhost:5432/aspire_dev";
    expect(leerUrlMigraciones({ MIGRATION_DATABASE_URL: url })).toBe(url);
  });

  it("no usa DATABASE_URL como reemplazo: la app no migra", () => {
    expect(() =>
      leerUrlMigraciones({ DATABASE_URL: "postgres://aspire_app:clave@localhost/x" }),
    ).toThrow(/MIGRATION_DATABASE_URL/);
  });

  it("no muestra la contraseña en el mensaje", () => {
    let mensaje = "";
    try {
      leerUrlMigraciones({ MIGRATION_DATABASE_URL: "mysql://u:secreta@localhost/x" });
    } catch (error) {
      mensaje = (error as Error).message;
    }
    expect(mensaje).not.toContain("secreta");
  });
});
