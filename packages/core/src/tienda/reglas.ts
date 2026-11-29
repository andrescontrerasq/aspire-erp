// Reglas puras de la frontera con la tienda (docs/modulos/tienda.md, secciones 4.4 a 4.6).
// Sin base de datos ni HTTP: la persistencia y el envío van en otra capa.

export type NivelDisponibilidad = "disponible" | "ultimas" | "agotado";

/** «Últimas unidades» va de 1 a este número de unidades (punto 6). */
const MAX_ULTIMAS = 3;

function exigirEntero(valor: number, que: string): void {
  if (!Number.isInteger(valor)) throw new Error(`${que} debe ser un entero.`);
}

export interface DisponibleDeAlmacen {
  tipo: "central" | "tienda";
  /** Existencia − reservas activas de ese almacén (puede ser negativo si hay de más reservado). */
  disponible: number;
}

/**
 * Disponible web de un SKU: lo del central completo más, por cada tienda, lo que supera la
 * unidad que se guarda para el exhibidor (sección 4.6). Un disponible negativo cuenta como 0.
 */
export function disponibleWeb(
  almacenes: readonly DisponibleDeAlmacen[],
  unidadGuardada: number,
): number {
  exigirEntero(unidadGuardada, "La unidad guardada");
  if (unidadGuardada < 0) throw new Error("La unidad guardada no puede ser negativa.");

  let total = 0;
  for (const a of almacenes) {
    exigirEntero(a.disponible, "El disponible");
    const ofrecido = a.tipo === "central" ? a.disponible : a.disponible - unidadGuardada;
    total += Math.max(0, ofrecido);
  }
  return total;
}

/** Lo que ve la clienta: nunca la cantidad. 0 agota, 1 a 3 son últimas unidades, 4 o más hay. */
export function nivelDeDisponible(disponible: number): NivelDisponibilidad {
  exigirEntero(disponible, "El disponible");
  if (disponible <= 0) return "agotado";
  return disponible <= MAX_ULTIMAS ? "ultimas" : "disponible";
}

/** El evento de disponibilidad solo sale la primera vez o cuando cambia el nivel. */
export function debeEmitirDisponibilidad(
  nivelAnterior: NivelDisponibilidad | null,
  nivelNuevo: NivelDisponibilidad,
): boolean {
  return nivelAnterior === null || nivelAnterior !== nivelNuevo;
}

/**
 * Qué hacer con la respuesta de la tienda. `estado` es el código HTTP, o `null` si no hubo
 * respuesta. 422 no se arregla reintentando; todo lo demás se reintenta hasta las 24 h.
 */
export function resultadoDeEnvio(estado: number | null): "enviado" | "reintentar" | "fallido" {
  if (estado !== null && estado >= 200 && estado < 300) return "enviado";
  if (estado === 422) return "fallido";
  return "reintentar";
}

/** Esperas tras el 1.er, 2.º, 3.er y 4.º intento fallido; desde el 5.º, cada 6 horas. */
const ESPERAS_MINUTOS = [1, 5, 15, 60, 360] as const;
const LIMITE_REINTENTOS_MS = 24 * 60 * 60_000;

export type PlanDeReintento = { accion: "reintentar"; proximoEn: Date } | { accion: "fallido" };

/** Calendario de reintentos de un evento que no se pudo enviar; pasadas 24 h queda `fallido`. */
export function planDeReintento(entrada: {
  /** Intentos ya hechos (el que acaba de fallar cuenta). */
  intentos: number;
  creadoEn: Date;
  ahora: Date;
}): PlanDeReintento {
  const { intentos, creadoEn, ahora } = entrada;
  exigirEntero(intentos, "El número de intentos");
  if (intentos < 1) throw new Error("El número de intentos debe ser al menos 1.");

  const espera = ESPERAS_MINUTOS[Math.min(intentos, ESPERAS_MINUTOS.length) - 1] ?? 360;
  const proximoEn = new Date(ahora.getTime() + espera * 60_000);
  if (proximoEn.getTime() > creadoEn.getTime() + LIMITE_REINTENTOS_MS) return { accion: "fallido" };
  return { accion: "reintentar", proximoEn };
}

export interface EventoPendiente {
  id: string;
  tipo: string;
  entidadId: string;
  /** Entero como texto, creciente en toda la base. */
  version: string;
}

export const TAMANO_LOTE = 100;

function versionComoNumero(version: string): bigint {
  if (!/^\d+$/.test(version)) throw new Error(`Versión de evento inválida: «${version}».`);
  return BigInt(version);
}

/**
 * Arma el lote de envío: de cada entidad solo va la mayor `version` (los anteriores se marcan
 * `reemplazado`), en orden de `version` y hasta `limite` eventos. Un reemplazado no ocupa lugar
 * en el lote.
 */
export function armarLote<T extends EventoPendiente>(
  pendientes: readonly T[],
  limite: number = TAMANO_LOTE,
): { enviar: T[]; reemplazar: string[] } {
  const ordenados = pendientes
    .map((e) => ({ e, v: versionComoNumero(e.version) }))
    .sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0));

  const ultimoDeCada = new Map<string, string>();
  for (const { e } of ordenados) ultimoDeCada.set(`${e.tipo}\u0000${e.entidadId}`, e.id);

  const enviar: T[] = [];
  const reemplazar: string[] = [];
  for (const { e } of ordenados) {
    if (ultimoDeCada.get(`${e.tipo}\u0000${e.entidadId}`) === e.id) enviar.push(e);
    else reemplazar.push(e.id);
  }
  return { enviar: enviar.slice(0, limite), reemplazar };
}
