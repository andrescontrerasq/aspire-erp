import { LIMITES_ACCESO, crearLimitador } from "@aspire/core";

// Límite de fallos por IP del ingreso (ADR 0003), uno solo para la contraseña y el código del
// doble factor: los dos son el mismo ingreso (acceso.md, 13.2.6). En memoria del servidor.
const global = globalThis as typeof globalThis & {
  __limitadorIngreso?: ReturnType<typeof crearLimitador>;
};

export const limitadorIngreso = (global.__limitadorIngreso ??= crearLimitador({
  maximo: LIMITES_ACCESO.fallosMaximosPorIp,
  ventanaMs: LIMITES_ACCESO.ventanaIpMs,
}));

export const MENSAJE_BLOQUEO = "Demasiados intentos. Vuelve a intentar en 15 minutos.";
