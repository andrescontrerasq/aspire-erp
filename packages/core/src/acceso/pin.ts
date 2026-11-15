// Verificación del PIN de aprobación con bloqueo (docs/modulos/pos.md, sección 7; acceso.md,
// sección 5). Función pura: el servicio compara el hash y guarda el estado que devuelve.
// Usa la misma política que el ingreso: 5 fallos seguidos bloquean 15 minutos.
import { estaBloqueado, registrarFallo, type EstadoIntentos } from "./politicas";

export type ResultadoPin = "correcto" | "incorrecto" | "bloqueado";

/**
 * Resultado de un intento y el estado que se guarda.
 * - Bloqueado: no se mira el PIN (aunque sea el correcto) y el estado no cambia.
 * - Correcto: reinicia el contador.
 * - Incorrecto: suma un fallo; al quinto, bloquea (`seBloqueo`).
 */
export function intentarPin(datos: {
  estado: EstadoIntentos;
  /** Si el PIN escrito coincide con el hash guardado (lo compara el servicio). */
  coincide: boolean;
  ahora: Date;
}): { resultado: ResultadoPin; estado: EstadoIntentos; seBloqueo: boolean } {
  if (estaBloqueado(datos.estado, datos.ahora)) {
    return { resultado: "bloqueado", estado: datos.estado, seBloqueo: false };
  }
  if (datos.coincide) {
    return {
      resultado: "correcto",
      estado: { intentosFallidos: 0, bloqueadoHasta: null },
      seBloqueo: false,
    };
  }
  const { seBloqueo, ...estado } = registrarFallo(datos.estado, datos.ahora);
  return { resultado: seBloqueo ? "bloqueado" : "incorrecto", estado, seBloqueo };
}
