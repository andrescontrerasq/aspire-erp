import {
  consultarCaja,
  esErrorDeNegocio,
  localesPermitidos,
  type Accion,
  type Actor,
  type EstadoCaja,
} from "@aspire/core";
import { cache } from "react";
import { tokenEquipo } from "@/servidor/caja";

export type EstadoDeEstaCaja =
  | { tipo: "sin_equipo" }
  /** El equipo es de una tienda en la que el usuario no vende ni abre caja. */
  | { tipo: "otra_tienda" }
  | { tipo: "lista"; estado: EstadoCaja; token: string };

/** La caja de este navegador y su turno, para las pantallas de /caja. */
export const estadoDeEstaCaja = cache(async (actor: Actor): Promise<EstadoDeEstaCaja> => {
  const token = await tokenEquipo();
  if (!token) return { tipo: "sin_equipo" };
  try {
    return { tipo: "lista", estado: await consultarCaja(actor, token), token };
  } catch (error) {
    if (esErrorDeNegocio(error) && error.codigo === "EQUIPO_NO_VINCULADO") {
      return { tipo: "sin_equipo" };
    }
    if (esErrorDeNegocio(error) && error.codigo === "NO_AUTORIZADO") return { tipo: "otra_tienda" };
    throw error;
  }
});

/**
 * Si el usuario puede hacer la acción en la tienda de la caja. Sirve para mostrar u ocultar
 * botones; la acción vuelve a autorizar en el servidor.
 */
export function puedeEn(actor: Actor, accion: Accion, localId: string): boolean {
  const locales = localesPermitidos(actor, accion);
  return locales === "todos" || locales.includes(localId);
}
