import {
  cerrarSesionesDeUsuario,
  estaVigente,
  normalizarIp,
  obtenerActor,
  revisarSesion,
  type ActorConDatos,
} from "@aspire/core";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { obtenerAuth } from "./auth";
import { COOKIE_EQUIPO } from "./caja";

export interface SesionActual {
  sesionId: string;
  actor: ActorConDatos;
}

/**
 * Sesión de la solicitud actual, ya revisada: inactividad, duración máxima, usuario activo
 * y vigencia. Si algo no vale, cierra la sesión en la base y devuelve `null`.
 */
export const obtenerSesionActual = cache(async (): Promise<SesionActual | null> => {
  const datos = await obtenerAuth().api.getSession({
    headers: await cabecerasConCookiesActuales(),
  });
  if (!datos) return null;

  // En un navegador vinculado a una caja, la sesión es del POS: vence a los 15 minutos sin uso
  // (pos.md, sección 3; revisión, punto 28). Basta con que exista la cookie: una cookie falsa
  // solo acorta la sesión de quien la pone.
  const enCaja = (await cookies()).has(COOKIE_EQUIPO);
  if ((await revisarSesion(datos.session.id, new Date(), enCaja ? "pos" : "erp")) !== "vigente") {
    return null;
  }

  const actor = await obtenerActor(datos.user.id);
  if (!actor || !actor.activo || !estaVigente(actor.vigenteHasta, new Date())) {
    await cerrarSesionesDeUsuario(datos.user.id);
    return null;
  }
  return { sesionId: datos.session.id, actor };
});

/**
 * Las cabeceras de la solicitud con las cookies como están ahora. Si una Server Action cambió la
 * cookie de sesión (el plugin de 2FA la renueva al confirmar la app), la página que Next vuelve a
 * pintar en esa misma respuesta debe ver la nueva: `headers()` aún trae la vieja, ya borrada.
 */
async function cabecerasConCookiesActuales(): Promise<Headers> {
  const cabeceras = new Headers(await headers());
  const actuales = (await cookies()).toString();
  if (actuales) cabeceras.set("cookie", actuales);
  else cabeceras.delete("cookie");
  return cabeceras;
}

/**
 * Exige una sesión válida o manda a /ingresar. Antes de cualquier otra pantalla van los pasos
 * pendientes, en este orden: cambiar la contraseña (/cambiar-clave) y configurar el doble factor
 * (/configurar-2fa, acceso.md 13.2.3). Cada página de esos pasos pide su permiso.
 */
export async function requerirSesion(
  opciones: { permitirCambioPendiente?: boolean; permitirConfiguracion2fa?: boolean } = {},
): Promise<SesionActual> {
  const sesion = await obtenerSesionActual();
  if (!sesion) redirect("/ingresar");
  const { actor } = sesion;
  if (actor.debeCambiarClave) {
    if (!opciones.permitirCambioPendiente) redirect("/cambiar-clave");
  } else if (actor.debeConfigurarDosFactores && !opciones.permitirConfiguracion2fa) {
    redirect("/configurar-2fa");
  }
  return sesion;
}

/** Si a la sesión le falta un paso obligatorio (contraseña o 2FA) antes de poder trabajar. */
export function tienePasoPendiente(sesion: SesionActual): boolean {
  return sesion.actor.debeCambiarClave || sesion.actor.debeConfigurarDosFactores;
}

/** IP del cliente según Caddy (`x-forwarded-for`); `null` si no hay una válida. */
export async function obtenerIp(): Promise<string | null> {
  const h = await headers();
  return normalizarIp(h.get("x-forwarded-for") ?? h.get("x-real-ip"));
}
