// Montos de compra (docs/modulos/compras.md, sección 4). Funciones puras.
// Entran y salen textos: 2 decimales para montos; 6 para valor unitario y costo.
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

const CERO = monto("0");
const TASA_IGV = monto("0.18");
const UNO_MAS_IGV = monto("1.18");

/** Catálogo SUNAT 07: `10` gravado; `20` exonerado; `30` inafecto. Solo el gravado lleva IGV. */
export type AfectacionIgvCompra = "10" | "20" | "30";

/**
 * Cómo se digitó el precio: sin IGV por unidad, con IGV por unidad, o el total de la línea
 * (con IGV), que es lo que suele traer el papel del mayorista.
 */
export interface EntradaPrecio {
  tipo: "valor_unitario" | "precio_unitario" | "total_linea";
  monto: string;
}

export interface LineaCompraCalculada {
  /** Sin IGV, 6 decimales. */
  valorUnitario: string;
  baseImponible: string;
  igv: string;
  total: string;
}

/** Cantidad de unidades: entero mayor que cero. */
export function validarCantidadCompra(cantidad: number): void {
  if (!Number.isInteger(cantidad) || cantidad <= 0) {
    throw new ErrorDeNegocio(
      "CANTIDAD_INVALIDA",
      `Cantidad inválida: ${cantidad}. Debe ser un número entero mayor que cero.`,
    );
  }
}

function linea(valorUnitario: Monto, base: Monto, igv: Monto): LineaCompraCalculada {
  return {
    valorUnitario: aTexto(valorUnitario, 6),
    baseImponible: aTexto(base),
    igv: aTexto(igv),
    total: aTexto(sumar(base, igv)),
  };
}

/**
 * Base, IGV y total de una línea.
 * - Precio sin IGV: base = cantidad × valor (a 2 decimales) e IGV = 18 % de la base.
 * - Precio con IGV o total de la línea: el total es lo que se paga y no cambia; la base es
 *   el total entre 1.18 (a 2 decimales) y el IGV, la resta.
 */
export function calcularLineaCompra(datos: {
  cantidad: number;
  afectacionIgv: AfectacionIgvCompra;
  entrada: EntradaPrecio;
}): LineaCompraCalculada {
  validarCantidadCompra(datos.cantidad);
  const precio = monto(datos.entrada.monto);
  if (comparar(precio, CERO) <= 0) {
    throw new ErrorDeNegocio("PRECIO_INVALIDO", "El precio debe ser mayor que cero.");
  }
  const cantidad = monto(String(datos.cantidad));
  const gravada = datos.afectacionIgv === "10";

  if (datos.entrada.tipo === "valor_unitario") {
    const valorUnitario = redondear(precio, 6);
    const base = redondear(multiplicar(cantidad, valorUnitario));
    const igv = gravada ? redondear(multiplicar(base, TASA_IGV)) : CERO;
    return linea(valorUnitario, base, igv);
  }

  const total = redondear(
    datos.entrada.tipo === "precio_unitario" ? multiplicar(cantidad, precio) : precio,
  );
  const baseExacta = gravada ? dividir(total, UNO_MAS_IGV) : total;
  const base = redondear(baseExacta);
  return linea(dividir(baseExacta, cantidad), base, restar(total, base));
}

export interface MontosLinea {
  baseImponible: string;
  igv: string;
  total: string;
}

/** Totales del documento: la suma de sus líneas (no se recalcula el IGV sobre la base total). */
export function totalesCompra(lineas: readonly MontosLinea[]): MontosLinea {
  if (lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");
  }
  return {
    baseImponible: aTexto(sumar(...lineas.map((l) => monto(l.baseImponible)))),
    igv: aTexto(sumar(...lineas.map((l) => monto(l.igv)))),
    total: aTexto(sumar(...lineas.map((l) => monto(l.total)))),
  };
}

/**
 * Costo unitario que entra al kardex (6 decimales).
 * Con factura, el valor sin IGV (el IGV es crédito fiscal). Con boleta o sin comprobante no
 * hay crédito fiscal: el costo es todo lo pagado entre la cantidad.
 */
export function costoUnitarioCompra(
  datos: { cantidad: number; valorUnitario: string; total: string },
  opciones: { conCreditoFiscal: boolean },
): string {
  validarCantidadCompra(datos.cantidad);
  if (opciones.conCreditoFiscal) return aTexto(monto(datos.valorUnitario), 6);
  return aTexto(dividir(monto(datos.total), monto(String(datos.cantidad))), 6);
}

/**
 * Montos y costo de lo que se recibe de una línea de la orden, en una o en varias entregas
 * (sección 14, punto 24).
 * - Todas las unidades entran al costo unitario de la orden.
 * - Una entrega parcial: valor unitario por la cantidad recibida.
 * - La entrega que completa la línea lleva el saldo, para que las recepciones sumen lo mismo
 *   que la orden.
 */
export function montosRecepcionDeOrden(datos: {
  linea: MontosLinea & {
    cantidad: number;
    afectacionIgv: AfectacionIgvCompra;
    valorUnitario: string;
  };
  /** La suma de lo que ya entró de esta línea en recepciones anteriores. */
  recibidoAntes: MontosLinea & { cantidad: number };
  cantidad: number;
  conCreditoFiscal: boolean;
}): LineaCompraCalculada & { costoUnitario: string } {
  const { linea: pedida, recibidoAntes, cantidad } = datos;
  validarCantidadCompra(cantidad);
  const pendiente = pedida.cantidad - recibidoAntes.cantidad;
  if (cantidad > pendiente) {
    // Error de programación: `compararRecepcion` ya separó lo que llegó de más.
    throw new Error(`Se reciben ${cantidad} y solo hay ${pendiente} pendientes en la línea.`);
  }
  const costoUnitario = costoUnitarioCompra(pedida, { conCreditoFiscal: datos.conCreditoFiscal });
  if (cantidad < pendiente) {
    const parcial = calcularLineaCompra({
      cantidad,
      afectacionIgv: pedida.afectacionIgv,
      entrada: { tipo: "valor_unitario", monto: pedida.valorUnitario },
    });
    return { ...parcial, costoUnitario };
  }
  const base = restar(monto(pedida.baseImponible), monto(recibidoAntes.baseImponible));
  const igv = restar(monto(pedida.igv), monto(recibidoAntes.igv));
  return { ...linea(monto(pedida.valorUnitario), base, igv), costoUnitario };
}
