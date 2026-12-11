// Indicadores del inicio por rol (docs/modulos/inicio.md, sección 3; ADR 0018: una sola
// definición, aquí). Funciones puras: el servicio lee las ventas y las notas y llama aquí.
import { aTexto, comparar, dividir, monto, multiplicar, redondear, restar, sumar } from "../dinero";

/** Lima no tiene horario de verano: siempre UTC−5. */
const DESFASE_LIMA_MS = 5 * 60 * 60 * 1000;
const DIA_MS = 24 * 60 * 60 * 1000;

export interface Rango {
  /** Incluido. */
  desde: Date;
  /** Excluido. */
  hasta: Date;
}

/** Año, mes (0–11), día y milisegundos desde la medianoche, en hora de Lima. */
function partesLima(fecha: Date) {
  const local = new Date(fecha.getTime() - DESFASE_LIMA_MS);
  return {
    anio: local.getUTCFullYear(),
    mes: local.getUTCMonth(),
    dia: local.getUTCDate(),
    msDelDia: local.getTime() % DIA_MS,
  };
}

/** La medianoche de Lima de esa fecha de calendario (el mes y el día pueden desbordar). */
function medianocheLima(anio: number, mes: number, dia: number): Date {
  return new Date(Date.UTC(anio, mes, dia) + DESFASE_LIMA_MS);
}

export function rangoHoy(ahora: Date): Rango {
  const p = partesLima(ahora);
  return { desde: medianocheLima(p.anio, p.mes, p.dia), hasta: ahora };
}

/** El mismo día de la semana pasada, de las 00:00 a la misma hora (IN-04). */
export function rangoSemanaPasada(ahora: Date): Rango {
  const hoy = rangoHoy(ahora);
  return {
    desde: new Date(hoy.desde.getTime() - 7 * DIA_MS),
    hasta: new Date(ahora.getTime() - 7 * DIA_MS),
  };
}

export function rangoMes(ahora: Date): Rango {
  const p = partesLima(ahora);
  return { desde: medianocheLima(p.anio, p.mes, 1), hasta: ahora };
}

/**
 * Del 1 del mes anterior al mismo día y hora; si el mes anterior es más corto, hasta su
 * último día completo (IN-07).
 */
export function rangoMesAnterior(ahora: Date): Rango {
  const p = partesLima(ahora);
  const desde = medianocheLima(p.anio, p.mes - 1, 1);
  const finDelMes = medianocheLima(p.anio, p.mes, 1);
  const mismoMomento = new Date(medianocheLima(p.anio, p.mes - 1, p.dia).getTime() + p.msDelDia);
  const hasta = mismoMomento.getTime() > finDelMes.getTime() ? finDelMes : mismoMomento;
  return { desde, hasta };
}

const dentro = (fecha: Date, r: Rango) =>
  fecha.getTime() >= r.desde.getTime() && fecha.getTime() < r.hasta.getTime();

export interface VentaParaIndicador {
  /** Con IGV. */
  total: string;
  emitidaEn: Date;
  /** Anulada por comunicación de baja: no cuenta (IN-02). */
  anulada: boolean;
}

export interface NotaParaIndicador {
  /** Con IGV. */
  total: string;
  emitidaEn: Date;
}

export interface ResumenVentas {
  venta: string;
  devoluciones: string;
  neta: string;
  tickets: number;
  /** Nulo sin tickets (IN-06). */
  ticketPromedio: string | null;
}

/**
 * Venta, devoluciones (notas de crédito del rango, de cualquier venta), venta neta, tickets y
 * ticket promedio, con IGV (inicio.md, sección 3).
 */
export function resumenVentas(
  ventas: readonly VentaParaIndicador[],
  notas: readonly NotaParaIndicador[],
  rango: Rango,
): ResumenVentas {
  const validas = ventas.filter((v) => !v.anulada && dentro(v.emitidaEn, rango));
  const venta = sumar(...validas.map((v) => monto(v.total)));
  const devoluciones = sumar(
    ...notas.filter((n) => dentro(n.emitidaEn, rango)).map((n) => monto(n.total)),
  );
  return {
    venta: aTexto(venta),
    devoluciones: aTexto(devoluciones),
    neta: aTexto(restar(venta, devoluciones)),
    tickets: validas.length,
    ticketPromedio:
      validas.length === 0
        ? null
        : aTexto(redondear(dividir(venta, monto(String(validas.length))))),
  };
}

/** Diferencia en %, con un decimal; nulo si el periodo anterior fue 0 (IN-05). */
export function variacionPorcentual(actual: string, anterior: string): string | null {
  const a = monto(anterior);
  if (comparar(a, monto("0")) === 0) return null;
  return aTexto(multiplicar(dividir(restar(monto(actual), a), a), monto("100")), 1);
}
