import { describe, expect, it } from "vitest";
import { ErrorNoAutorizado, ROLES, type Actor, type Rol } from "../acceso";
import { autorizarImportacion } from "./importacion-servicio";

function actor(rol: Rol): Actor {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    rol,
    locales: [],
    activo: true,
    vigenteHasta: null,
  };
}

// La importación solo la hacen quienes gestionan el catálogo (matriz de docs/modulos/acceso.md).
// La acción la llama ANTES de leer el archivo: subir un .xlsx cuesta memoria y CPU.
describe("autorizarImportacion", () => {
  it("deja pasar a admin y operaciones", () => {
    expect(() => autorizarImportacion(actor("admin"))).not.toThrow();
    expect(() => autorizarImportacion(actor("operaciones"))).not.toThrow();
  });

  it("rechaza a todos los demás roles con ErrorNoAutorizado", () => {
    const otros = ROLES.filter((r) => r !== "admin" && r !== "operaciones");
    expect(otros.length).toBeGreaterThan(0);
    for (const rol of otros) {
      expect(() => autorizarImportacion(actor(rol)), rol).toThrow(ErrorNoAutorizado);
    }
  });
});
