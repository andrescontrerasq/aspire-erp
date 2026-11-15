// Dinero con aritmética decimal exacta (docs/modulos/catalogo.md, sección 10).
// El resto del código usa estas funciones; nunca `decimal.js` directo ni `number` para dinero.
import Decimal from "decimal.js";
import { ErrorDeNegocio } from "../errores";

/** Configuración propia (no toca la global de decimal.js): half up, como SUNAT. */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/** Un monto exacto. Inmutable: cada operación devuelve uno nuevo. */
export type Monto = InstanceType<typeof D>;

/** Solo dígitos, signo opcional y punto decimal. Sin coma, sin exponente, sin espacios. */
const FORMATO = /^-?\d+(\.\d+)?$/;

/** Lee un monto desde texto (como lo devuelve PostgreSQL para numeric). Nunca desde `number`. */
export function monto(valor: string | Monto): Monto {
  if (valor instanceof D) return valor;
  if (typeof valor !== "string" || !FORMATO.test(valor)) {
    throw new ErrorDeNegocio("MONTO_INVALIDO", `Monto inválido: "${String(valor)}".`);
  }
  return new D(valor);
}

/** Texto con los decimales pedidos (2 por defecto; 6 para costos), redondeado half up. */
export function aTexto(valor: Monto, decimales = 2): string {
  return valor.toFixed(decimales, Decimal.ROUND_HALF_UP);
}

export function redondear(valor: Monto, decimales = 2): Monto {
  return valor.toDecimalPlaces(decimales, Decimal.ROUND_HALF_UP);
}

export function sumar(...valores: Monto[]): Monto {
  return valores.reduce<Monto>((total, v) => total.plus(v), new D(0));
}

export function restar(a: Monto, b: Monto): Monto {
  return a.minus(b);
}

export function multiplicar(a: Monto, b: Monto): Monto {
  return a.times(b);
}

export function dividir(a: Monto, b: Monto): Monto {
  if (b.isZero()) throw new ErrorDeNegocio("DIVISION_POR_CERO", "No se puede dividir entre cero.");
  return a.dividedBy(b);
}

/** -1 si a < b, 0 si son iguales, 1 si a > b. */
export function comparar(a: Monto, b: Monto): -1 | 0 | 1 {
  return a.comparedTo(b) as -1 | 0 | 1;
}

export function menor(a: Monto, b: Monto): Monto {
  return comparar(a, b) <= 0 ? a : b;
}

export function esCero(valor: Monto): boolean {
  return valor.isZero();
}

/** Parte entera hacia abajo (59.90 → 59). */
export function piso(valor: Monto): Monto {
  return valor.floor();
}

export function absoluto(valor: Monto): Monto {
  return valor.abs();
}

/** Redondea hacia arriba a los decimales pedidos (34.83 a 1 decimal → 34.9). */
export function redondearHaciaArriba(valor: Monto, decimales = 2): Monto {
  return valor.toDecimalPlaces(decimales, Decimal.ROUND_CEIL);
}

/** Redondea hacia abajo a los decimales pedidos (11.633 a 1 decimal → 11.6). */
export function redondearHaciaAbajo(valor: Monto, decimales = 2): Monto {
  return valor.toDecimalPlaces(decimales, Decimal.ROUND_FLOOR);
}
