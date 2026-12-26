// Qué hace el worker después de procesar un comprobante (docs/modulos/facturacion.md, sección 6 y
// la revisión de la entrega D3). Regla pura: el worker solo ejecuta lo que esta función decide.
//
// La bandeja de salida es el propio comprobante sin terminar (decisión de Andrés, 2026-11-27): la
// venta no publica trabajos; la caja hace el primer intento y el trabajo periódico encola los que
// queden. Un trabajo por comprobante (pg-boss `stately` con el id como clave), así la revisión
// periódica nunca duplica uno que ya espera su turno.
import type { MotivoDetencion, SiguientePaso } from "./servicio-envio";

export const COLA_EMITIR_COMPROBANTE = "emitir_comprobante";
/** Guías de remisión: un trabajo por guía. Cuándo le toca lo dice `proximo_intento_en` (13.8). */
export const COLA_EMITIR_GUIA = "emitir_guia";
export const COLA_CONCILIAR_COMPROBANTES = "conciliar_comprobantes";

/** Cada cuánto revisa el trabajo periódico (cron de pg-boss) y desde cuántos minutos sin intento. */
export const CRON_CONCILIAR = "* * * * *";
export const MINUTOS_SIN_INTENTO = 1;

/** Espera antes de volver a intentar un comprobante que otro proceso tenía tomado. */
export const ESPERA_OCUPADO_MS = 10_000;

/** Detenciones que no son de un comprobante sino de la cuenta o la configuración. */
const PAUSAN_LA_COLA: readonly MotivoDetencion[] = ["pausar_cola"];

export type AccionDelWorker =
  | { tipo: "terminar" }
  /** Volver a encolar el mismo comprobante dentro de `esperaSegundos` (0 = ya). */
  | { tipo: "encolar"; esperaSegundos: number }
  /** El comprobante quedó detenido: avisar a admin y contador; solo un reintento manual lo mueve. */
  | { tipo: "alertar"; motivo: MotivoDetencion }
  /** Configuración o cuenta: dejar de tomar trabajos hasta que alguien lo revise. */
  | { tipo: "pausar"; motivo: MotivoDetencion };

/** Segundos enteros hacia arriba: pg-boss programa `startAfter` en segundos. */
function segundos(ms: number): number {
  return Math.max(0, Math.ceil(ms / 1000));
}

export function accionDelWorker(siguiente: SiguientePaso): AccionDelWorker {
  switch (siguiente.tipo) {
    case "nada":
      return { tipo: "terminar" };
    case "reintentar":
    case "consultar":
    case "consultar_baja":
      return { tipo: "encolar", esperaSegundos: segundos(siguiente.esperaMs) };
    case "dar_de_baja":
      return { tipo: "encolar", esperaSegundos: 0 };
    case "cola_pausada":
      // No se envió: el worker lo toma al reanudar la cola (lo pendiente vuelve en la revisión).
      return { tipo: "terminar" };
    case "ocupado":
      return { tipo: "encolar", esperaSegundos: segundos(ESPERA_OCUPADO_MS) };
    case "detenido":
      return PAUSAN_LA_COLA.includes(siguiente.motivo)
        ? { tipo: "pausar", motivo: siguiente.motivo }
        : { tipo: "alertar", motivo: siguiente.motivo };
  }
}
