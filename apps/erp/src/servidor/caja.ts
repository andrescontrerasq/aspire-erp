// Cookies de la caja y de la tienda activa (docs/modulos/pos.md, sección 3).
// - El token del equipo de caja va en una cookie `HttpOnly` de larga duración; la base solo
//   guarda su hash. Sin ese token no se abre turno ni se vende desde el navegador.
// - La tienda activa del ERP es una preferencia de pantalla, no un permiso: se valida contra
//   las tiendas del usuario y cada pantalla sigue autorizando por rol y local.
import { listarTiendasDelActor, type Actor, type TiendaDelActor } from "@aspire/core";
import { cookies } from "next/headers";

export const COOKIE_EQUIPO = "aspire-equipo-caja";
const COOKIE_TIENDA = "aspire-tienda-activa";
/** El máximo que aceptan los navegadores (400 días). */
const DURACION_EQUIPO_S = 400 * 24 * 60 * 60;
const DURACION_TIENDA_S = 180 * 24 * 60 * 60;

const atributos = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
});

/** El token del equipo de caja de este navegador, si tiene uno. */
export async function tokenEquipo(): Promise<string | null> {
  return (await cookies()).get(COOKIE_EQUIPO)?.value ?? null;
}

/** Solo en Server Actions (Next no deja escribir cookies al mostrar una página). */
export async function guardarTokenEquipo(token: string): Promise<void> {
  (await cookies()).set(COOKIE_EQUIPO, token, atributos(DURACION_EQUIPO_S));
}

export async function borrarTokenEquipo(): Promise<void> {
  (await cookies()).delete(COOKIE_EQUIPO);
}

export interface TiendasDeLaBarra {
  tiendas: TiendaDelActor[];
  /** `null` si el usuario no eligió una o la que eligió ya no es suya. */
  activa: TiendaDelActor | null;
}

/** Las tiendas del usuario y la que eligió en la barra. */
export async function tiendaActiva(actor: Actor): Promise<TiendasDeLaBarra> {
  const tiendas = await listarTiendasDelActor(actor);
  const elegida = (await cookies()).get(COOKIE_TIENDA)?.value;
  // Con una sola tienda, esa es la activa.
  const activa =
    tiendas.length === 1 ? (tiendas[0] ?? null) : (tiendas.find((t) => t.id === elegida) ?? null);
  return { tiendas, activa };
}

/** Solo en Server Actions. `null` = ninguna (todas). */
export async function guardarTiendaActiva(tiendaId: string | null): Promise<void> {
  const almacen = await cookies();
  if (tiendaId === null) almacen.delete(COOKIE_TIENDA);
  else almacen.set(COOKIE_TIENDA, tiendaId, atributos(DURACION_TIENDA_S));
}
