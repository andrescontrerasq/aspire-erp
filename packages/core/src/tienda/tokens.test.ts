import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generarToken, hashearToken, tieneFormatoDeToken } from "./tokens";

// Token de servicio de la tienda (docs/modulos/tienda.md, sección 11): se muestra una sola vez y
// en el ERP solo se guarda su hash. Reglas puras; la base va en `servicio-tokens`.

describe("generarToken", () => {
  it("tiene el formato asp_ + 43 caracteres url-safe (32 bytes al azar)", () => {
    expect(generarToken()).toMatch(/^asp_[A-Za-z0-9_-]{43}$/);
  });

  it("no se repite: mil tokens, mil valores distintos", () => {
    const tokens = new Set(Array.from({ length: 1000 }, generarToken));
    expect(tokens.size).toBe(1000);
  });
});

describe("hashearToken", () => {
  it("es el SHA-256 en hexadecimal minúscula, de 64 caracteres", () => {
    const token = generarToken();
    expect(hashearToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashearToken(token)).toBe(createHash("sha256").update(token).digest("hex"));
  });

  it("es determinista y distinto para tokens distintos", () => {
    const a = generarToken();
    const b = generarToken();
    expect(hashearToken(a)).toBe(hashearToken(a));
    expect(hashearToken(a)).not.toBe(hashearToken(b));
  });

  it("no contiene el token", () => {
    const token = generarToken();
    expect(hashearToken(token)).not.toContain(token.slice(4, 14));
  });
});

describe("tieneFormatoDeToken (descarta basura antes de ir a la base)", () => {
  it("acepta un token generado", () => {
    expect(tieneFormatoDeToken(generarToken())).toBe(true);
  });

  const valido = "asp_" + "a".repeat(43);

  it.each([
    ["vacío", ""],
    ["solo el prefijo", "asp_"],
    ["demasiado corto", "asp_" + "a".repeat(42)],
    ["demasiado largo", "asp_" + "a".repeat(44)],
    ["otro prefijo", "xxx_" + "a".repeat(43)],
    ["prefijo en mayúsculas", "ASP_" + "a".repeat(43)],
    ["con espacios", " " + valido],
    ["con salto de línea", valido + "\n"],
    ["con caracteres que no son url-safe", "asp_" + "a".repeat(42) + "+"],
    ["con relleno base64", "asp_" + "a".repeat(42) + "="],
    ["una cabecera completa", "Bearer " + valido],
  ])("rechaza %s", (_motivo, texto) => {
    expect(tieneFormatoDeToken(texto)).toBe(false);
  });

  it("el token de ejemplo de esta prueba sí es válido (control)", () => {
    expect(tieneFormatoDeToken(valido)).toBe(true);
  });
});
