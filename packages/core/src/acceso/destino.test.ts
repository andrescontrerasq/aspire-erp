import { describe, expect, it } from "vitest";
import { rutaDestinoSegura } from ".";

describe("rutaDestinoSegura", () => {
  it("acepta rutas internas, con query y con hash", () => {
    expect(rutaDestinoSegura("/catalogo")).toBe("/catalogo");
    expect(rutaDestinoSegura("/catalogo/productos?pagina=2&q=zapatilla")).toBe(
      "/catalogo/productos?pagina=2&q=zapatilla",
    );
    expect(rutaDestinoSegura("/inventario#stock")).toBe("/inventario#stock");
  });

  it("vacío, ausente o no texto: el inicio", () => {
    expect(rutaDestinoSegura("")).toBe("/");
    expect(rutaDestinoSegura(null)).toBe("/");
    expect(rutaDestinoSegura(undefined)).toBe("/");
    expect(rutaDestinoSegura(42)).toBe("/");
    expect(rutaDestinoSegura(["/catalogo"])).toBe("/");
  });

  it("rechaza destinos fuera del sitio", () => {
    expect(rutaDestinoSegura("//evil.com")).toBe("/");
    expect(rutaDestinoSegura("//evil.com/ruta")).toBe("/");
    expect(rutaDestinoSegura("https://evil.com")).toBe("/");
    expect(rutaDestinoSegura("http://localhost:3000/catalogo")).toBe("/");
    expect(rutaDestinoSegura("javascript:alert(1)")).toBe("/");
    expect(rutaDestinoSegura("evil.com")).toBe("/");
    expect(rutaDestinoSegura("catalogo")).toBe("/");
  });

  it("rechaza barras invertidas y caracteres de control (los navegadores los normalizan)", () => {
    expect(rutaDestinoSegura("/\\evil.com")).toBe("/");
    expect(rutaDestinoSegura("/catalogo\\..\\..")).toBe("/");
    expect(rutaDestinoSegura("/\t/evil.com")).toBe("/");
    expect(rutaDestinoSegura("/\n/evil.com")).toBe("/");
    expect(rutaDestinoSegura("/catalogo\r\nSet-Cookie: x=1")).toBe("/");
  });

  it("rechaza rutas absurdamente largas", () => {
    expect(rutaDestinoSegura(`/${"a".repeat(3000)}`)).toBe("/");
  });
});
