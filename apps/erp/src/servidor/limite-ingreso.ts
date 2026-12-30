import { LIMITES_ACCESO, crearIntentosSinCuenta, crearLimitador } from "@aspire/core";

// Límite de fallos por IP del ingreso (ADR 0003), uno solo para la contraseña y el código del
// doble factor: los dos son el mismo ingreso (acceso.md, 13.2.6). En memoria del servidor.
const global = globalThis as typeof globalThis & {
  __limitadorIngreso?: ReturnType<typeof crearLimitador>;
  __intentosSinCuenta?: ReturnType<typeof crearIntentosSinCuenta>;
};

export const limitadorIngreso = (global.__limitadorIngreso ??= crearLimitador({
  maximo: LIMITES_ACCESO.fallosMaximosPorIp,
  ventanaMs: LIMITES_ACCESO.ventanaIpMs,
}));

/** El bloqueo de 5 fallos para lo que no es una cuenta que pueda entrar (acceso.md, sección 3). */
export const intentosSinCuenta = (global.__intentosSinCuenta ??= crearIntentosSinCuenta());

export const MENSAJE_BLOQUEO = "Demasiados intentos. Vuelve a intentar en 15 minutos.";
