import { describe, expect, it } from "vitest";
import { leerUrlBaseDatos } from "./config";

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
