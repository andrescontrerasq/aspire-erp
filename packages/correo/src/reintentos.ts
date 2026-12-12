// Política de reintentos (docs/modulos/correo.md, regla 4): tras un error temporal se reintenta
// a 1, 5, 15 y 60 minutos; si el quinto intento también falla, el correo queda `fallido`.
const ESPERA_MINUTOS = [1, 5, 15, 60] as const;

export type DecisionReintento =
  { estado: "pendiente"; proximoIntentoEn: Date } | { estado: "fallido" };

/** `intentos`: cuántos envíos ya se hicieron (con el que acaba de fallar incluido, mínimo 1). */
export function siguienteIntento(intentos: number, ahora: Date): DecisionReintento {
  const espera = ESPERA_MINUTOS[intentos - 1];
  if (!Number.isInteger(intentos) || intentos < 1 || espera === undefined) {
    return { estado: "fallido" };
  }
  return { estado: "pendiente", proximoIntentoEn: new Date(ahora.getTime() + espera * 60_000) };
}
