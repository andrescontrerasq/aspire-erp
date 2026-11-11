import {
  cerrarSesionesDeUsuario,
  estaVigente,
  normalizarIp,
  obtenerActor,
  revisarSesion,
  type ActorConDatos,
} from "@aspire/core";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { obtenerAuth } from "./auth";

export interface SesionActual {
  sesionId: string;
  actor: ActorConDatos;
}

/**
 * Sesión de la solicitud actual, ya revisada: inactividad, duración máxima, usuario activo
 * y vigencia. Si algo no vale, cierra la sesión en la base y devuelve `null`.
 */
export const obtenerSesionActual = cache(async (): Promise<SesionActual | null> => {
  const datos = await obtenerAuth().api.getSession({ headers: await headers() });
  if (!datos) return null;

  if ((await revisarSesion(datos.session.id)) !== "vigente") return null;

  const actor = await obtenerActor(datos.user.id);
  if (!actor || !actor.activo || !estaVigente(actor.vigenteHasta, new Date())) {
    await cerrarSesionesDeUsuario(datos.user.id);
    return null;
  }
  return { sesionId: datos.session.id, actor };
});

/**
 * Exige una sesión válida o manda a /ingresar. Con la contraseña pendiente de cambio,
 * manda a /cambiar-clave salvo que esa sea la página que pide la sesión.
 */
export async function requerirSesion(
  opciones: { permitirCambioPendiente?: boolean } = {},
): Promise<SesionActual> {
  const sesion = await obtenerSesionActual();
  if (!sesion) redirect("/ingresar");
  if (sesion.actor.debeCambiarClave && !opciones.permitirCambioPendiente) {
    redirect("/cambiar-clave");
  }
  return sesion;
}

/** IP del cliente según Caddy (`x-forwarded-for`); `null` si no hay una válida. */
export async function obtenerIp(): Promise<string | null> {
  const h = await headers();
  return normalizarIp(h.get("x-forwarded-for") ?? h.get("x-real-ip"));
}
