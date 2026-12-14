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

/** Datos del bloqueo para el aviso del encabezado (pos.md, sección 7, «Bloqueo del PIN por caja»). */
export interface BloqueoPin {
  bloqueadoEn: Date;
  /** Quien pedía el PIN (la sesión de la caja, o el admin en «Quitar 2FA»). */
  solicitadoPor: string;
  /** Tienda de la caja; nulo fuera de caja. */
  localId: string | null;
}

/**
 * Un intento de PIN sobre el contador de un aprobador en una caja (aprobado el 2026-12-13): la
 * misma regla que `intentarPin`, más qué guardar.
 * - `guardar`: falso mientras está bloqueado (nada cambia).
 * - `bloqueo`: solo en el intento que bloquea, para el aviso (uno por bloqueo).
 */
export function intentarPinEnCaja(datos: {
  estado: EstadoIntentos;
  coincide: boolean;
  ahora: Date;
  solicitanteId: string;
  localId: string | null;
}): {
  resultado: ResultadoPin;
  estado: EstadoIntentos;
  guardar: boolean;
  bloqueo: BloqueoPin | null;
} {
  const { resultado, estado, seBloqueo } = intentarPin(datos);
  return {
    resultado,
    estado,
    guardar: resultado !== "bloqueado" || seBloqueo,
    bloqueo: seBloqueo
      ? { bloqueadoEn: datos.ahora, solicitadoPor: datos.solicitanteId, localId: datos.localId }
      : null,
  };
}
