import { describe, expect, it } from "vitest";
import { validarCambioUsuario, type UsuarioResumen } from ".";

// Reglas de la sección 5 de docs/modulos/acceso.md. Función pura: recibe el usuario
// que actúa, el usuario que se modifica tal como está, cómo quedaría y cuántos admin
// activos hay hoy. Lanza ErrorDeNegocio con un código estable si el cambio no procede.

function usuario(cambios: Partial<UsuarioResumen> = {}): UsuarioResumen {
  return { id: "u-1", rol: "vendedora", activo: true, locales: ["tienda-1"], ...cambios };
}

const ADMIN_A = usuario({ id: "admin-a", rol: "admin", locales: [] });
const ADMIN_B = usuario({ id: "admin-b", rol: "admin", locales: [] });

describe("validarCambioUsuario", () => {
  it("un admin puede desactivar a una vendedora", () => {
    const antes = usuario();
    expect(() =>
      validarCambioUsuario({
        quien: ADMIN_A,
        antes,
        despues: { ...antes, activo: false },
        adminsActivos: 1,
      }),
    ).not.toThrow();
  });

  it("el admin no puede desactivarse a sí mismo", () => {
    expect(() =>
      validarCambioUsuario({
        quien: ADMIN_A,
        antes: ADMIN_A,
        despues: { ...ADMIN_A, activo: false },
        adminsActivos: 2,
      }),
    ).toThrow(expect.objectContaining({ codigo: "NO_PUEDE_DESACTIVARSE" }));
  });

  it("el admin no puede quitarse el rol admin", () => {
    expect(() =>
      validarCambioUsuario({
        quien: ADMIN_A,
        antes: ADMIN_A,
        despues: { ...ADMIN_A, rol: "operaciones" },
        adminsActivos: 2,
      }),
    ).toThrow(expect.objectContaining({ codigo: "NO_PUEDE_QUITARSE_ADMIN" }));
  });

  it("con dos admin activos, uno puede desactivar al otro", () => {
    expect(() =>
      validarCambioUsuario({
        quien: ADMIN_A,
        antes: ADMIN_B,
        despues: { ...ADMIN_B, activo: false },
        adminsActivos: 2,
      }),
    ).not.toThrow();
  });

  it("no se puede dejar al sistema sin ningún admin activo", () => {
    // Caso: un dato inconsistente cuenta un solo admin activo y alguien intenta bajarle el rol.
    expect(() =>
      validarCambioUsuario({
        quien: ADMIN_A,
        antes: ADMIN_B,
        despues: { ...ADMIN_B, rol: "operaciones" },
        adminsActivos: 1,
      }),
    ).toThrow(expect.objectContaining({ codigo: "ULTIMO_ADMIN" }));
  });

  it("encargada y vendedora necesitan al menos un local", () => {
    for (const rol of ["encargada", "vendedora"] as const) {
      const antes = usuario({ rol });
      expect(() =>
        validarCambioUsuario({
          quien: ADMIN_A,
          antes,
          despues: { ...antes, locales: [] },
          adminsActivos: 1,
        }),
      ).toThrow(expect.objectContaining({ codigo: "LOCAL_REQUERIDO" }));
    }
  });

  it("admin, operaciones y contador no llevan locales (ven todos)", () => {
    const antes = usuario();
    expect(() =>
      validarCambioUsuario({
        quien: ADMIN_A,
        antes,
        despues: { ...antes, rol: "operaciones", locales: ["tienda-1"] },
        adminsActivos: 1,
      }),
    ).toThrow(expect.objectContaining({ codigo: "LOCAL_NO_APLICA" }));
  });

  it("al crear (sin estado previo) también se exige local para la vendedora", () => {
    expect(() =>
      validarCambioUsuario({
        quien: ADMIN_A,
        antes: null,
        despues: usuario({ locales: [] }),
        adminsActivos: 1,
      }),
    ).toThrow(expect.objectContaining({ codigo: "LOCAL_REQUERIDO" }));
  });

  it("indica si el cambio obliga a cerrar las sesiones del usuario", () => {
    const antes = usuario();
    const base = { quien: ADMIN_A, antes, adminsActivos: 1 };
    expect(validarCambioUsuario({ ...base, despues: { ...antes, rol: "encargada" } })).toEqual({
      cerrarSesiones: true,
    });
    expect(
      validarCambioUsuario({ ...base, despues: { ...antes, locales: ["tienda-1", "tienda-2"] } }),
    ).toEqual({ cerrarSesiones: true });
    expect(validarCambioUsuario({ ...base, despues: { ...antes, activo: false } })).toEqual({
      cerrarSesiones: true,
    });
    expect(validarCambioUsuario({ ...base, despues: { ...antes } })).toEqual({
      cerrarSesiones: false,
    });
  });
});
