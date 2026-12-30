// Impuestos del mes y límite del RER (docs/modulos/contabilidad.md §12, aprobada el 2026-12-30).
// Estimados para planificar: la cifra oficial es la que declara el contador. Funciones puras.
import {
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  redondear,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";

/** Tasa de la cuota mensual del RER sobre las ventas netas del mes (regla 6). */
export const TASA_CUOTA_RER = "0.015";
/** Tope de ingresos netos y de compras del año en el RER (regla 7). */
export const TOPE_ANUAL_RER = "525000.00";
/** Umbrales de aviso, en % del tope (regla 7). */
export const UMBRALES_AVISO_RER = ["70", "90"] as const;

export type AvisoLimiteRer = (typeof UMBRALES_AVISO_RER)[number] | "superado";

export interface DocumentoVentaDelMes {
  tipo: "comprobante" | "nota_credito";
  /** Fecha de emisión en Lima, `AAAA-MM-DD`. */
  fechaEmision: string;
  /** Suma de la base imponible de sus líneas, sin restar ningún anticipo. */
  base: string;
  /** Suma del IGV de sus líneas. */
  igv: string;
  /** De baja: no cuenta (regla 2). */
  anulado: boolean;
  /** En la venta final de una personalización: la base del anticipo que regulariza. */
  baseAnticipoRegularizado?: string | null;
  igvAnticipoRegularizado?: string | null;
}

export interface CompraDelMes {
  /** Fecha de emisión de la factura del proveedor, `AAAA-MM-DD`. */
  fechaEmision: string;
  igv: string;
  percepcion: string | null;
  anulada: boolean;
}

export interface EntradaImpuestosDelMes {
  /** `AAAA-MM`. */
  mes: string;
  ventas: readonly DocumentoVentaDelMes[];
  compras: readonly CompraDelMes[];
  /** Saldo a favor de IGV que viene del mes anterior. */
  saldoAFavorAnterior: string;
}

export interface ImpuestosDelMes {
  baseVentas: string;
  igvVentas: string;
  igvCompras: string;
  percepciones: string;
  igvAPagar: string;
  saldoAFavorSiguiente: string;
  /** En soles enteros. */
  cuotaRer: string;
}

const CERO = monto("0");

function validarMes(mes: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
    throw new ErrorDeNegocio("MES_INVALIDO", "El mes va como AAAA-MM.");
  }
}

function delMes(fecha: string, mes: string): boolean {
  return fecha.slice(0, 7) === mes;
}

function signo(d: DocumentoVentaDelMes): 1 | -1 {
  return d.tipo === "nota_credito" ? -1 : 1;
}

export function impuestosDelMes(e: EntradaImpuestosDelMes): ImpuestosDelMes {
  validarMes(e.mes);
  let base = CERO;
  let igv = CERO;
  for (const d of e.ventas) {
    if (d.anulado || !delMes(d.fechaEmision, e.mes)) continue;
    // Regla 2: el anticipo ya contó al emitirse; la venta final solo suma lo que falta.
    const b = restar(monto(d.base), monto(d.baseAnticipoRegularizado ?? "0"));
    const i = restar(monto(d.igv), monto(d.igvAnticipoRegularizado ?? "0"));
    base = signo(d) === 1 ? sumar(base, b) : restar(base, b);
    igv = signo(d) === 1 ? sumar(igv, i) : restar(igv, i);
  }

  let igvCompras = CERO;
  let percepciones = CERO;
  for (const c of e.compras) {
    if (c.anulada || !delMes(c.fechaEmision, e.mes)) continue;
    igvCompras = sumar(igvCompras, monto(c.igv));
    percepciones = sumar(percepciones, monto(c.percepcion ?? "0"));
  }

  // Regla 5.
  const neto = restar(restar(restar(igv, igvCompras), monto(e.saldoAFavorAnterior)), percepciones);
  const aPagar = comparar(neto, CERO) > 0 ? neto : CERO;
  const saldo = comparar(neto, CERO) < 0 ? restar(CERO, neto) : CERO;

  // Regla 6: sobre la base neta del mes; sin ventas netas no hay cuota.
  const cuota: Monto =
    comparar(base, CERO) > 0 ? redondear(multiplicar(base, monto(TASA_CUOTA_RER)), 0) : CERO;

  return {
    baseVentas: aTexto(base),
    igvVentas: aTexto(igv),
    igvCompras: aTexto(igvCompras),
    percepciones: aTexto(percepciones),
    igvAPagar: aTexto(aPagar),
    saldoAFavorSiguiente: aTexto(saldo),
    cuotaRer: aTexto(cuota, 0),
  };
}

/** Regla 7: aviso según lo acumulado en el año frente al tope del RER. */
export function avisoLimiteRer(acumuladoDelAnio: string): AvisoLimiteRer | null {
  const acumulado = monto(acumuladoDelAnio);
  const tope = monto(TOPE_ANUAL_RER);
  if (comparar(acumulado, tope) > 0) return "superado";
  let aviso: AvisoLimiteRer | null = null;
  for (const umbral of UMBRALES_AVISO_RER) {
    const limite = dividir(multiplicar(tope, monto(umbral)), monto("100"));
    if (comparar(acumulado, limite) >= 0) aviso = umbral;
  }
  return aviso;
}
