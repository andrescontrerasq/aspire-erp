// Reglas puras del informe de la reconciliación nocturna (docs/modulos/tienda.md, sección 8.1;
// entrega 1.6). Sin base de datos: la hora entra como argumento.
import { diaEnLima } from "../acceso/vigencia";
import { ErrorDeNegocio } from "../errores";

/** Tipos de diferencia que informa la tienda, en el orden del contrato. */
export const TIPOS_DIFERENCIA = ["producto", "precio", "disponibilidad", "tarifa_envio"] as const;
export type TipoDiferencia = (typeof TIPOS_DIFERENCIA)[number];
export type Diferencias = Record<TipoDiferencia, number>;

/** Desde esta hora de Lima se espera el informe del día (antes, el del día anterior). */
export const HORA_LIMITE_INFORME = 6;
/** Tolerancia de reloj para un `corrio_en` en el futuro. */
const TOLERANCIA_FUTURO_MS = 5 * 60_000;

const horaEnLima = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Lima",
  hour: "2-digit",
  hourCycle: "h23",
});

function diaAnterior(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** El día (`YYYY-MM-DD`) cuyo informe ya debería haber llegado a esta hora. */
export function fechaEsperadaInforme(ahora: Date): string {
  const hoy = diaEnLima(ahora);
  return Number(horaEnLima.format(ahora)) >= HORA_LIMITE_INFORME ? hoy : diaAnterior(hoy);
}

/**
 * `true` si la reconciliación no corrió: hubo informes antes, pero el último es anterior al día
 * esperado. Sin ningún informe no se avisa (la web aún no existe o se apagó).
 */
export function reconciliacionAtrasada(ultimaFecha: string | null, ahora: Date): boolean {
  if (ultimaFecha === null) return false;
  return ultimaFecha < fechaEsperadaInforme(ahora);
}

/** Un token nuevo que aún no informó tiene este margen antes de avisar (caso 8, 2026-12-11). */
export const GRACIA_TOKEN_NUEVO_MS = 86_400_000;

/**
 * `true` si ese token activo no informa: su último informe es anterior al día esperado o, si nunca
 * informó, se creó hace más de un día. Cada token se mira por separado: uno al día no tapa a otro.
 */
export function tokenAtrasado(
  token: { ultimaFecha: string | null; creadoEn: Date },
  ahora: Date,
): boolean {
  if (token.ultimaFecha === null) {
    return ahora.getTime() - token.creadoEn.getTime() >= GRACIA_TOKEN_NUEVO_MS;
  }
  return reconciliacionAtrasada(token.ultimaFecha, ahora);
}

export function totalDiferencias(d: Diferencias): number {
  return TIPOS_DIFERENCIA.reduce((suma, t) => suma + d[t], 0);
}

/**
 * Lo que el esquema no puede saber porque depende de la hora. Lanza `ErrorDeNegocio`:
 * `RECONCILIACION_INVALIDA`.
 */
export function validarInformeReconciliacion(
  informe: { fecha: string; corrioEn: Date },
  ahora: Date,
): void {
  if (informe.fecha > diaEnLima(ahora)) {
    throw new ErrorDeNegocio(
      "RECONCILIACION_INVALIDA",
      "La fecha del informe es posterior al día de hoy en Lima.",
    );
  }
  if (informe.corrioEn.getTime() > ahora.getTime() + TOLERANCIA_FUTURO_MS) {
    throw new ErrorDeNegocio("RECONCILIACION_INVALIDA", "La hora de la corrida está en el futuro.");
  }
}
