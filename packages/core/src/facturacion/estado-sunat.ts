// Transiciones del estado ante SUNAT (facturacion.md, sección 4).
import { ErrorDeNegocio } from "../errores";
import type { EstadoSunat } from "./tipos";

/** A qué estado se puede pasar desde cada uno. Rechazado y de baja son finales. */
const SIGUIENTES: Record<EstadoSunat, readonly EstadoSunat[]> = {
  pendiente: ["enviado", "aceptado", "observado", "rechazado"],
  enviado: ["aceptado", "observado", "rechazado"],
  aceptado: ["de_baja"],
  observado: ["de_baja"],
  rechazado: [],
  de_baja: [],
};

/**
 * Devuelve el estado nuevo si la transición vale; si no, lanza `TRANSICION_SUNAT_INVALIDA`.
 * Repetir el mismo estado vale: una consulta puede devolver lo que ya se sabía.
 */
export function siguienteEstadoSunat(actual: EstadoSunat, nuevo: EstadoSunat): EstadoSunat {
  if (actual === nuevo || SIGUIENTES[actual].includes(nuevo)) return nuevo;
  throw new ErrorDeNegocio(
    "TRANSICION_SUNAT_INVALIDA",
    `Un comprobante ${actual} no puede pasar a ${nuevo}.`,
  );
}
