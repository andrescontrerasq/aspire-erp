// Rotación, cobertura, GMROI, ABC y stock parado comparado (docs/modulos/analisis.md,
// sección 11, aprobada el 2026-12-12; ADR 0018: una sola definición, aquí). Funciones puras:
// las consultas al kardex y a las ventas viven en el servicio.
import {
  aTexto,
  comparar,
  dividir,
  esCero,
  monto,
  multiplicar,
  piso,
  redondear,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { variacionPorcentual } from "./indicadores";

const CERO = monto("0");
const CIEN = monto("100");
const DIA_MS = 24 * 60 * 60 * 1000;
const DESFASE_LIMA_MS = 5 * 60 * 60 * 1000;

// ------------------------------------------------------- Inventario a costo de un día

/** Un movimiento de kardex con su saldo después del movimiento, en el orden del kardex. */
export interface MovimientoSaldo {
  fecha: Date;
  saldoCantidad: number;
  /** Sin IGV, 6 decimales. */
  saldoCostoPromedio: string;
}

/**
 * El fin de cada día de Lima del periodo [desde, hasta): la medianoche siguiente (excluida).
 * `desde` y `hasta` son medianoches de Lima.
 */
export function finesDeDiaLima(desde: Date, hasta: Date): Date[] {
  const dia = (f: Date) => Math.floor((f.getTime() - DESFASE_LIMA_MS) / DIA_MS);
  const fines: Date[] = [];
  for (let d = dia(desde) + 1; d <= dia(hasta); d++)
    fines.push(new Date(d * DIA_MS + DESFASE_LIMA_MS));
  return fines;
}

/** Valor a costo con el último saldo antes del instante (el fin del día, excluido). */
export function valorAlInstante(movimientos: readonly MovimientoSaldo[], instante: Date): string {
  let ultimo: MovimientoSaldo | null = null;
  for (const m of movimientos) {
    if (m.fecha.getTime() < instante.getTime()) ultimo = m;
  }
  if (ultimo === null) return "0.00";
  return aTexto(
    redondear(multiplicar(monto(String(ultimo.saldoCantidad)), monto(ultimo.saldoCostoPromedio))),
  );
}

/** Promedio de los valores al cierre de cada día del periodo, a 2 decimales. */
export function inventarioPromedio(valoresDiarios: readonly string[]): string {
  if (valoresDiarios.length === 0) return "0.00";
  const suma = sumar(...valoresDiarios.map((v) => monto(v)));
  return aTexto(redondear(dividir(suma, monto(String(valoresDiarios.length)))));
}

/** Costo de lo vendido: cantidad × costo de cada línea; las devueltas van con cantidad negativa. */
export function costoDeLoVendido(
  lineas: readonly { cantidad: number; costoUnitario: string }[],
): string {
  return aTexto(
    redondear(
      sumar(
        CERO,
        ...lineas.map((l) => multiplicar(monto(String(l.cantidad)), monto(l.costoUnitario))),
      ),
    ),
  );
}

// ------------------------------------------------------- Rotación, cobertura y GMROI

export interface IndicadoresRotacion {
  /** Veces en el periodo; nulo sin inventario (se muestra «—»). */
  rotacion: string | null;
  /** Días de venta que cubre el stock al cierre; «sin_ventas» si no vendió. */
  coberturaDias: number | "sin_ventas";
  /** Venta neta sin IGV − costo de lo vendido. */
  margen: string;
  /** Margen ÷ inventario promedio; nulo sin inventario. */
  gmroi: string | null;
}

export function indicadoresRotacion(d: {
  inventarioPromedio: string;
  costoVendido: string;
  ventaNeta: string;
  valorCierre: string;
  dias: number;
}): IndicadoresRotacion {
  const ip = monto(d.inventarioPromedio);
  const cv = monto(d.costoVendido);
  const margen = restar(monto(d.ventaNeta), cv);
  const sobreIp = (x: Monto) => (esCero(ip) ? null : aTexto(redondear(dividir(x, ip))));
  const coberturaDias =
    comparar(cv, CERO) <= 0
      ? ("sin_ventas" as const)
      : Number(aTexto(piso(dividir(monto(d.valorCierre), dividir(cv, monto(String(d.dias))))), 0));
  return {
    rotacion: sobreIp(cv),
    coberturaDias,
    margen: aTexto(margen),
    gmroi: sobreIp(margen),
  };
}

// ------------------------------------------------------- ABC

export type ClaseAbc = "A" | "B" | "C" | "sin_ventas";

export interface ItemAbc {
  /** SKU o producto. */
  clave: string;
  /** Para desempatar (código de SKU o de producto). */
  codigo: string;
  /** Venta neta sin IGV del periodo. */
  ventaNeta: string;
}

export interface ItemAbcClasificado extends ItemAbc {
  clase: ClaseAbc;
  /** % acumulado antes de este ítem, con un decimal; nulo en «Sin ventas». */
  acumuladoAntes: string | null;
  /** % de la venta total, con un decimal; nulo en «Sin ventas». */
  participacion: string | null;
}

const CORTE_A = monto("80");
const CORTE_B = monto("95");

/** Ordena de mayor a menor venta (empate por código): A antes del 80 %, B antes del 95 %, C. */
export function clasificarAbc(items: readonly ItemAbc[]): ItemAbcClasificado[] {
  const conVenta = items
    .filter((i) => comparar(monto(i.ventaNeta), CERO) > 0)
    .sort(
      (a, b) =>
        comparar(monto(b.ventaNeta), monto(a.ventaNeta)) ||
        (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0),
    );
  const sinVenta = items
    .filter((i) => comparar(monto(i.ventaNeta), CERO) <= 0)
    .sort((a, b) => (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0));
  const total = sumar(CERO, ...conVenta.map((i) => monto(i.ventaNeta)));
  const pct = (x: Monto) => multiplicar(dividir(x, total), CIEN);

  let acumulado = CERO;
  const clasificados: ItemAbcClasificado[] = conVenta.map((i) => {
    const antes = pct(acumulado);
    const clase: ClaseAbc =
      comparar(antes, CORTE_A) < 0 ? "A" : comparar(antes, CORTE_B) < 0 ? "B" : "C";
    acumulado = sumar(acumulado, monto(i.ventaNeta));
    return {
      ...i,
      clase,
      acumuladoAntes: aTexto(antes, 1),
      participacion: aTexto(pct(monto(i.ventaNeta)), 1),
    };
  });
  return [
    ...clasificados,
    ...sinVenta.map((i) => ({
      ...i,
      clase: "sin_ventas" as const,
      acumuladoAntes: null,
      participacion: null,
    })),
  ];
}

// ------------------------------------------------------- Stock parado comparado

/** Diferencia del valor parado frente al inicio del periodo anterior. */
export function stockParadoComparado(
  hoy: string,
  anterior: string,
): { diferencia: string; porcentaje: string | null } {
  return {
    diferencia: aTexto(restar(monto(hoy), monto(anterior))),
    porcentaje: variacionPorcentual(hoy, anterior),
  };
}
