// Montos de la venta (docs/modulos/pos.md, sección 5). Funciones puras.
// Entran y salen textos: 2 decimales para montos; 6 para el valor unitario.
import {
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  redondear,
  redondearHaciaAbajo,
  redondearHaciaArriba,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";

const CERO = monto("0");
const CIEN = monto("100");
const UNO_MAS_IGV = monto("1.18");

/** Catálogo SUNAT 07: `10` gravado; `20` exonerado; `30` inafecto. Solo el gravado lleva IGV. */
export type AfectacionIgvVenta = "10" | "20" | "30";

/** El descuento se escribe en soles o en porcentaje del bruto de la línea. */
export type DescuentoPedido =
  { tipo: "monto"; valor: string } | { tipo: "porcentaje"; valor: string };

export interface LineaVentaCalculada {
  /** cantidad × precio unitario, con IGV. */
  bruto: string;
  /** Descuento real: bruto − total (después de subir el total a múltiplo de S/ 0.10). */
  descuento: string;
  /** Lo que paga el cliente por la línea. No cambia al calcular la base y el IGV. */
  total: string;
  baseImponible: string;
  igv: string;
  /** Sin IGV, 6 decimales. */
  valorUnitario: string;
}

export interface MontosVenta {
  bruto: string;
  descuento: string;
  baseImponible: string;
  igv: string;
  total: string;
}

/** Si el monto es múltiplo de S/ 0.10 (59.90 sí; 59.95 no). */
export function esMultiploDeDecimos(valor: Monto): boolean {
  return comparar(redondearHaciaAbajo(valor, 1), valor) === 0;
}

/** Sube un monto al siguiente múltiplo de S/ 0.10 (34.83 → 34.90; 34.80 queda igual). */
export function techoADecimos(valor: string): string {
  return aTexto(redondearHaciaArriba(monto(valor), 1));
}

export function validarCantidadVenta(cantidad: number): void {
  if (!Number.isInteger(cantidad) || cantidad <= 0) {
    throw new ErrorDeNegocio(
      "CANTIDAD_INVALIDA",
      `Cantidad inválida: ${String(cantidad)}. Debe ser un número entero mayor que cero.`,
    );
  }
}

/**
 * Base e IGV de un total con IGV incluido (la misma regla que la compra con IGV): el total no
 * cambia; la base es total ÷ 1.18 a 2 decimales y el IGV, la resta. Sin IGV: base = total.
 * Devuelve también la base sin redondear, para el valor unitario.
 */
export function desglosarTotal(
  total: Monto,
  afectacionIgv: AfectacionIgvVenta,
): { baseExacta: Monto; base: Monto; igv: Monto } {
  const baseExacta = afectacionIgv === "10" ? dividir(total, UNO_MAS_IGV) : total;
  const base = redondear(baseExacta);
  return { baseExacta, base, igv: restar(total, base) };
}

function descuentoPedido(bruto: Monto, descuento: DescuentoPedido): Monto {
  const valor = monto(descuento.valor);
  const pedido = descuento.tipo === "porcentaje" ? dividir(multiplicar(bruto, valor), CIEN) : valor;
  if (comparar(valor, CERO) < 0 || comparar(pedido, bruto) >= 0) {
    throw new ErrorDeNegocio(
      "DESCUENTO_INVALIDO",
      "El descuento debe ser mayor o igual que cero y menor que el monto de la línea.",
    );
  }
  return pedido;
}

/**
 * Montos de una línea de venta. El precio unitario incluye IGV y es múltiplo de S/ 0.10.
 * Con descuento: total = techo a S/ 0.10 de (bruto − descuento pedido); descuento real = bruto − total.
 * Gravada: base = total ÷ 1.18 (a 2 decimales), IGV = total − base. Exonerada o inafecta: IGV 0.
 */
export function calcularLineaVenta(datos: {
  cantidad: number;
  precioUnitario: string;
  afectacionIgv: AfectacionIgvVenta;
  descuento: DescuentoPedido | null;
}): LineaVentaCalculada {
  validarCantidadVenta(datos.cantidad);
  const precio = monto(datos.precioUnitario);
  if (comparar(precio, CERO) <= 0 || !esMultiploDeDecimos(precio)) {
    throw new ErrorDeNegocio(
      "PRECIO_INVALIDO",
      `El precio S/ ${datos.precioUnitario} no es válido: debe ser mayor que cero y múltiplo de S/ 0.10.`,
    );
  }
  const cantidad = monto(String(datos.cantidad));
  const bruto = multiplicar(precio, cantidad);
  const total = datos.descuento
    ? redondearHaciaArriba(restar(bruto, descuentoPedido(bruto, datos.descuento)), 1)
    : bruto;
  const { baseExacta, base, igv } = desglosarTotal(total, datos.afectacionIgv);
  return {
    bruto: aTexto(bruto),
    descuento: aTexto(restar(bruto, total)),
    total: aTexto(total),
    baseImponible: aTexto(base),
    igv: aTexto(igv),
    valorUnitario: aTexto(dividir(baseExacta, cantidad), 6),
  };
}

/** Totales de la venta: la suma de sus líneas (el IGV no se recalcula sobre el total). */
export function totalesVenta(lineas: readonly LineaVentaCalculada[]): MontosVenta {
  if (lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");
  }
  const suma = (campo: keyof MontosVenta) => aTexto(sumar(...lineas.map((l) => monto(l[campo]))));
  return {
    bruto: suma("bruto"),
    descuento: suma("descuento"),
    baseImponible: suma("baseImponible"),
    igv: suma("igv"),
    total: suma("total"),
  };
}

/**
 * La línea cuenta como ingreso: la de anticipo no (personalizacion.md, PZ-P1), porque la venta
 * final del pedido ya lleva las prendas y los servicios completos. Las consultas de Análisis y del
 * CRM la filtran en SQL; esto además estrecha el tipo.
 */
export function esLineaDeIngreso<T extends { tipo: "producto" | "servicio" | "anticipo" }>(
  linea: T,
): linea is T & { tipo: "producto" | "servicio" } {
  return linea.tipo !== "anticipo";
}
