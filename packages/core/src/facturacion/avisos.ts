// Avisos de facturación en el encabezado y la cola pausada (docs/modulos/facturacion.md, sección 8,
// puntos 4 y 5; entrega E2b). Reglas puras.
import type { MotivoDetencion } from "./servicio-envio";

/** «Por revisar» mira los comprobantes creados en los últimos 30 días. */
export const DIAS_POR_REVISAR = 30;
const MS_POR_DIA = 24 * 3600 * 1000;

/** Desde cuándo cuentan los comprobantes por revisar: 30 × 24 horas antes de `ahora`. */
export function inicioPorRevisar(ahora: Date): Date {
  return new Date(ahora.getTime() - DIAS_POR_REVISAR * MS_POR_DIA);
}

/** El texto del aviso; `null` si no hay nada que revisar. */
export function textoPorRevisar(n: number): string | null {
  if (n <= 0) return null;
  if (n === 1) return "1 comprobante por revisar";
  if (n > 99) return "Más de 99 comprobantes por revisar";
  return `${String(n)} comprobantes por revisar`;
}

/** Las detenciones que son de la cuenta o la configuración, no del documento. */
export const DETENCIONES_DE_LA_CUENTA: readonly MotivoDetencion[] = ["pausar_cola"];

/**
 * Si un comprobante sigue esperando un reintento manual. Uno detenido por la cuenta vuelve solo a
 * la cola cuando el admin la reanuda después de su último intento (decisión de Andrés,
 * 2026-11-28); uno detenido por el documento espera siempre el reintento manual.
 */
export function sigueDetenido(
  ultimo: { motivo: MotivoDetencion | null; intentoEn: Date },
  reanudadaEn: Date | null,
): boolean {
  if (ultimo.motivo === null) return false;
  if (!DETENCIONES_DE_LA_CUENTA.includes(ultimo.motivo)) return true;
  return reanudadaEn === null || ultimo.intentoEn.getTime() > reanudadaEn.getTime();
}
