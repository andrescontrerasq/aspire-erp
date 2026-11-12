import { z } from "zod";

// Reglas de inicio de sesión de docs/modulos/acceso.md, sección 3. Funciones puras.

const MINUTO = 60_000;

export const LIMITES_ACCESO = {
  intentosMaximos: 5,
  bloqueoMs: 15 * MINUTO,
  /** Por IP: más alto que por usuario, porque una tienda entera comparte la IP. */
  fallosMaximosPorIp: 20,
  ventanaIpMs: 15 * MINUTO,
  inactividadMs: { erp: 120 * MINUTO, pos: 15 * MINUTO },
  duracionMaximaMs: 12 * 60 * MINUTO,
} as const;

export type ContextoSesion = keyof typeof LIMITES_ACCESO.inactividadMs;

// ── Entradas ────────────────────────────────────────────────────────────────

export const esquemaUsuario = z
  .string()
  .regex(/^[a-z0-9._]{3,30}$/, "De 3 a 30 caracteres: minúsculas, números, punto o guion bajo.");

export const esquemaClave = z
  .string()
  .min(10, "La contraseña debe tener al menos 10 caracteres.")
  .max(128, "La contraseña no puede pasar de 128 caracteres.");

export const esquemaPin = z.string().regex(/^\d{6}$/, "El PIN tiene 6 dígitos.");

export type Credencial = { tipo: "usuario" | "email"; valor: string };

/** El campo "Usuario o correo": con `@` se busca por correo; sin `@`, por usuario. */
export function identificarCredencial(texto: string): Credencial {
  const valor = texto.trim().toLowerCase();
  return { tipo: valor.includes("@") ? "email" : "usuario", valor };
}

// ── Correo interno ──────────────────────────────────────────────────────────

const DOMINIO_INTERNO = "sin-correo.aspire.invalid";

/** Better Auth exige correo; a quien no tiene se le asigna uno que no recibe mensajes. */
export function correoInterno(usuario: string): string {
  return `${usuario}@${DOMINIO_INTERNO}`;
}

export function esCorreoInterno(correo: string): boolean {
  return correo.toLowerCase().endsWith(`@${DOMINIO_INTERNO}`);
}

// ── Bloqueo por usuario ─────────────────────────────────────────────────────

export interface EstadoIntentos {
  intentosFallidos: number;
  bloqueadoHasta: Date | null;
}

export function estaBloqueado(estado: EstadoIntentos, ahora: Date): boolean {
  return estado.bloqueadoHasta !== null && ahora < estado.bloqueadoHasta;
}

/**
 * Suma un fallo seguido. Al llegar a 5 bloquea 15 minutos. Un éxito reinicia el contador
 * (lo hace quien persiste); tras un bloqueo vencido, el conteo empieza de nuevo.
 */
export function registrarFallo(
  estado: EstadoIntentos,
  ahora: Date,
): EstadoIntentos & { seBloqueo: boolean } {
  const previos =
    estado.bloqueadoHasta !== null && ahora >= estado.bloqueadoHasta ? 0 : estado.intentosFallidos;
  const intentosFallidos = previos + 1;
  if (intentosFallidos >= LIMITES_ACCESO.intentosMaximos) {
    return {
      intentosFallidos,
      bloqueadoHasta: new Date(ahora.getTime() + LIMITES_ACCESO.bloqueoMs),
      seBloqueo: true,
    };
  }
  return { intentosFallidos, bloqueadoHasta: null, seBloqueo: false };
}

// ── Límite por IP ───────────────────────────────────────────────────────────

export interface Limitador {
  /** Si la clave ya acumuló el máximo de fallos dentro de la ventana. */
  bloqueado(clave: string, ahora: Date): boolean;
  /** Suma un fallo. Los aciertos no cuentan ni borran fallos (si no, una cuenta válida
   * serviría para "limpiar" la IP y seguir probando contraseñas de otras). */
  registrarFallo(clave: string, ahora: Date): void;
}

/**
 * Fallos por clave (IP) en una ventana deslizante, en memoria. Suficiente para un solo
 * servidor (VPS); se pierde al reiniciar, y el bloqueo por usuario (en la base) sigue
 * cubriendo ese caso. Solo cuentan los fallos: quien escribe bien su contraseña nunca
 * queda bloqueado por errores de otros que comparten la IP (todas las cajas de una tienda).
 */
export function crearLimitador({
  maximo,
  ventanaMs,
}: {
  maximo: number;
  ventanaMs: number;
}): Limitador {
  const fallos = new Map<string, number[]>();
  const recientes = (clave: string, ahora: Date) => {
    const desde = ahora.getTime() - ventanaMs;
    const lista = (fallos.get(clave) ?? []).filter((t) => t > desde);
    if (lista.length) fallos.set(clave, lista);
    else fallos.delete(clave);
    return lista;
  };
  return {
    bloqueado(clave, ahora) {
      return recientes(clave, ahora).length >= maximo;
    },
    registrarFallo(clave, ahora) {
      fallos.set(clave, [...recientes(clave, ahora), ahora.getTime()]);
    },
  };
}

// ── Sesión ──────────────────────────────────────────────────────────────────

export interface DatosSesion {
  contexto: ContextoSesion;
  creadaEn: Date;
  ultimaActividadEn: Date;
}

export type EstadoSesion = "vigente" | "inactiva" | "vencida";

/** Caja: 15 min sin uso. Oficina: 2 h sin uso. Siempre: 12 h desde que se abrió. */
export function estadoSesion(sesion: DatosSesion, ahora: Date): EstadoSesion {
  const t = ahora.getTime();
  if (t - sesion.creadaEn.getTime() >= LIMITES_ACCESO.duracionMaximaMs) return "vencida";
  if (t - sesion.ultimaActividadEn.getTime() >= LIMITES_ACCESO.inactividadMs[sesion.contexto]) {
    return "inactiva";
  }
  return "vigente";
}
