import { ErrorDeNegocio } from "../errores";
import { ROLES_CON_LOCAL, type Rol } from "./permisos";

export interface UsuarioResumen {
  id: string;
  rol: Rol;
  activo: boolean;
  locales: readonly string[];
}

export interface CambioUsuario {
  /** Usuario que hace el cambio (ya autorizado con `usuarios.gestionar`). */
  quien: UsuarioResumen;
  /** Estado actual; `null` cuando se está creando. */
  antes: UsuarioResumen | null;
  despues: UsuarioResumen;
  /** Cuántos usuarios con rol admin y activos hay hoy, contando al que se modifica. */
  adminsActivos: number;
}

export interface ResultadoCambioUsuario {
  /** Si cambió el rol, los locales o se desactivó: sus sesiones abiertas deben cerrarse. */
  cerrarSesiones: boolean;
}

const esAdminActivo = (u: UsuarioResumen) => u.rol === "admin" && u.activo;

function mismosLocales(a: readonly string[], b: readonly string[]): boolean {
  const conjunto = new Set(a);
  return a.length === b.length && b.every((id) => conjunto.has(id));
}

/** Reglas de docs/modulos/acceso.md, sección 5. Lanza ErrorDeNegocio si el cambio no procede. */
export function validarCambioUsuario({
  quien,
  antes,
  despues,
  adminsActivos,
}: CambioUsuario): ResultadoCambioUsuario {
  if (antes && quien.id === antes.id) {
    if (antes.activo && !despues.activo) {
      throw new ErrorDeNegocio("NO_PUEDE_DESACTIVARSE", "No puedes desactivar tu propio usuario.");
    }
    if (antes.rol === "admin" && despues.rol !== "admin") {
      throw new ErrorDeNegocio("NO_PUEDE_QUITARSE_ADMIN", "No puedes quitarte el rol admin.");
    }
  }

  if (antes && esAdminActivo(antes) && !esAdminActivo(despues) && adminsActivos <= 1) {
    throw new ErrorDeNegocio("ULTIMO_ADMIN", "Debe quedar al menos un admin activo.");
  }

  const requiereLocal = ROLES_CON_LOCAL.includes(despues.rol);
  if (requiereLocal && despues.locales.length === 0) {
    throw new ErrorDeNegocio("LOCAL_REQUERIDO", "Asigna al menos un local a este usuario.");
  }
  if (!requiereLocal && despues.locales.length > 0) {
    throw new ErrorDeNegocio(
      "LOCAL_NO_APLICA",
      `El rol ${despues.rol} ve todos los locales; no se le asignan locales.`,
    );
  }

  const cerrarSesiones =
    antes !== null &&
    (antes.rol !== despues.rol ||
      !mismosLocales(antes.locales, despues.locales) ||
      (antes.activo && !despues.activo));

  return { cerrarSesiones };
}
