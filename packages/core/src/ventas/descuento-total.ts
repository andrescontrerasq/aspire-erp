// Descuento sobre el total de la venta (docs/modulos/pos.md, sección 5). Función pura.
import {
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  piso,
  redondearHaciaArriba,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";

const CERO = monto("0");
const DIEZ = monto("10");
const UNO = monto("1");

export interface RepartoDescuentoTotal {
  /** El total pedido, subido a múltiplo de S/ 0.10 si hacía falta. */
  totalAplicado: string;
  /** En el mismo orden que las líneas recibidas. Cada total es múltiplo de S/ 0.10. */
  lineas: { total: string; descuento: string }[];
}

/**
 * Reparte el descuento entre las líneas en proporción a su bruto, en unidades de S/ 0.10.
 * Se trunca la parte de cada línea; los décimos que faltan van a las de mayor resto y, si
 * empatan, a la de mayor bruto (si también empatan, a la primera). Las líneas suman
 * exactamente el total aplicado.
 */
export function repartirDescuentoTotal(
  lineas: readonly { bruto: string }[],
  totalPedido: string,
): RepartoDescuentoTotal {
  if (lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");
  }
  const brutos = lineas.map((l) => monto(l.bruto));
  const sumaBrutos = sumar(...brutos);
  const total = redondearHaciaArriba(monto(totalPedido), 1);
  if (comparar(total, CERO) <= 0 || comparar(total, sumaBrutos) > 0) {
    throw new ErrorDeNegocio(
      "DESCUENTO_INVALIDO",
      `El total debe ser mayor que cero y no pasar de S/ ${aTexto(sumaBrutos)}.`,
    );
  }

  // Todo en décimos de sol: el total y cada parte son enteros.
  const decimosTotal = multiplicar(total, DIEZ);
  const partes = brutos.map((bruto, indice) => {
    // La parte de la línea, en décimos: total × bruto ÷ suma de brutos.
    const exacta = dividir(multiplicar(decimosTotal, bruto), sumaBrutos);
    const entera = piso(exacta);
    return { indice, bruto, entera, resto: restar(exacta, entera) };
  });

  let faltan = restar(decimosTotal, sumar(...partes.map((p) => p.entera)));
  const orden = [...partes].sort(
    (a, b) => comparar(b.resto, a.resto) || comparar(b.bruto, a.bruto) || a.indice - b.indice,
  );
  const extra = new Map<number, Monto>();
  for (const parte of orden) {
    if (comparar(faltan, CERO) <= 0) break;
    extra.set(parte.indice, UNO);
    faltan = restar(faltan, UNO);
  }

  return {
    totalAplicado: aTexto(total),
    lineas: partes.map((p) => {
      const totalLinea = dividir(sumar(p.entera, extra.get(p.indice) ?? CERO), DIEZ);
      return { total: aTexto(totalLinea), descuento: aTexto(restar(p.bruto, totalLinea)) };
    }),
  };
}
