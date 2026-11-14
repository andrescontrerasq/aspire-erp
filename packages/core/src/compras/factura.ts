// Reglas de la factura del proveedor (docs/modulos/compras.md, sección 7). Funciones puras.
import { absoluto, aTexto, comparar, esCero, monto, restar, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  costoUnitarioCompra,
  type AfectacionIgvCompra,
  type EntradaPrecio,
  type MontosLinea,
} from "./montos";

const CERO = monto("0");
/** Diferencia máxima entre la suma de líneas y el total impreso (redondeo del proveedor). */
export const TOLERANCIA_CUADRE_FACTURA = "0.10";
/** Por debajo de esto, una diferencia de costo por unidad es redondeo y no se reporta. */
const DIFERENCIA_MINIMA_COSTO = monto("0.01");

export interface CuadreFactura {
  /** Total impreso menos suma de líneas, con signo. */
  diferencia: string;
  /** Hay una diferencia dentro de la tolerancia: se acepta y queda anotada. */
  porRedondeo: boolean;
  /** Total impreso más la percepción. */
  totalAPagar: string;
}

/**
 * Compara la suma de las líneas con el total impreso en el papel. La percepción del IGV no
 * entra al cuadre ni al costo: solo se suma a lo que hay que pagar.
 */
export function cuadrarFactura(datos: {
  sumaLineas: string;
  totalImpreso: string;
  percepcion?: string;
}): CuadreFactura {
  const percepcion = monto(datos.percepcion ?? "0");
  if (comparar(percepcion, CERO) < 0) {
    throw new ErrorDeNegocio("PERCEPCION_INVALIDA", "La percepción no puede ser negativa.");
  }
  const impreso = monto(datos.totalImpreso);
  const diferencia = restar(impreso, monto(datos.sumaLineas));
  if (comparar(absoluto(diferencia), monto(TOLERANCIA_CUADRE_FACTURA)) > 0) {
    throw new ErrorDeNegocio(
      "FACTURA_NO_CUADRA",
      `La suma de las líneas (S/ ${aTexto(monto(datos.sumaLineas))}) no coincide con el total de la factura (S/ ${aTexto(impreso)}). Revisa las líneas.`,
    );
  }
  return {
    diferencia: aTexto(diferencia),
    porRedondeo: !esCero(diferencia),
    totalAPagar: aTexto(sumar(impreso, percepcion)),
  };
}

export interface DiferenciaDeCosto {
  skuId: string;
  costoRecibido: string;
  costoFacturado: string;
  /** Facturado menos recibido, 6 decimales. */
  diferencia: string;
}

/**
 * Lista los SKUs cuyo costo en la factura no coincide con el costo con que se recibieron.
 * Solo avisa: el kardex no se corrige en V1. Las líneas de gasto (sin SKU) no se comparan.
 */
export function diferenciasDeCosto(datos: {
  recibido: readonly { skuId: string; costoUnitario: string }[];
  facturado: readonly { skuId: string | null; costoUnitario: string }[];
}): DiferenciaDeCosto[] {
  const resultado: DiferenciaDeCosto[] = [];
  for (const factura of datos.facturado) {
    if (factura.skuId === null) continue;
    for (const recepcion of datos.recibido) {
      if (recepcion.skuId !== factura.skuId) continue;
      const diferencia = restar(monto(factura.costoUnitario), monto(recepcion.costoUnitario));
      if (comparar(absoluto(diferencia), DIFERENCIA_MINIMA_COSTO) < 0) continue;
      resultado.push({
        skuId: factura.skuId,
        costoRecibido: aTexto(monto(recepcion.costoUnitario), 6),
        costoFacturado: aTexto(monto(factura.costoUnitario), 6),
        diferencia: aTexto(diferencia, 6),
      });
    }
  }
  return resultado;
}

export interface LineaRecibidaParaFactura extends MontosLinea {
  skuId: string;
  afectacionIgv: AfectacionIgvCompra;
  cantidad: number;
}

export interface LineaPropuestaFactura extends MontosLinea {
  skuId: string;
  afectacionIgv: AfectacionIgvCompra;
  cantidad: number;
  /** Se propone como total de la línea, que es lo que trae el papel. */
  precio: EntradaPrecio & { tipo: "total_linea" };
}

/**
 * Líneas sugeridas para la factura a partir de las recepciones elegidas: junta el mismo SKU
 * con la misma afectación y suma cantidades y montos. Quien registra las corrige para que
 * queden como en el papel.
 */
export function proponerLineasFactura(
  recibidas: readonly LineaRecibidaParaFactura[],
): LineaPropuestaFactura[] {
  const grupos = new Map<string, LineaRecibidaParaFactura[]>();
  for (const linea of recibidas) {
    const clave = `${linea.skuId}|${linea.afectacionIgv}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), linea]);
  }
  return [...grupos.values()].map((grupo) => {
    const [primera] = grupo;
    if (!primera) throw new Error("Grupo vacío.");
    const suma = (campo: keyof MontosLinea) =>
      aTexto(sumar(CERO, ...grupo.map((l) => monto(l[campo]))));
    const total = suma("total");
    return {
      skuId: primera.skuId,
      afectacionIgv: primera.afectacionIgv,
      cantidad: grupo.reduce((acumulado, l) => acumulado + l.cantidad, 0),
      precio: { tipo: "total_linea", monto: total },
      baseImponible: suma("baseImponible"),
      igv: suma("igv"),
      total,
    };
  });
}

/**
 * Costo unitario según el documento que llegó (sección 14, punto 30): con factura (`01`), el
 * valor sin IGV; con boleta (`03`), todo lo pagado entre la cantidad.
 */
export function costoFacturado(
  linea: { cantidad: number; valorUnitario: string; total: string },
  tipoDocumento: "01" | "03",
): string {
  return costoUnitarioCompra(linea, { conCreditoFiscal: tipoDocumento === "01" });
}

export interface DiferenciaDeCantidad {
  skuId: string;
  /** Lo recibido en las recepciones ligadas menos lo que ya facturaron otras facturas. */
  porFacturar: number;
  facturado: number;
  /** Facturado menos por facturar. */
  diferencia: number;
}

function sumarPorSku(lineas: readonly { skuId: string | null; cantidad: number }[]) {
  const totales = new Map<string, number>();
  for (const l of lineas) {
    if (l.skuId === null) continue;
    totales.set(l.skuId, (totales.get(l.skuId) ?? 0) + l.cantidad);
  }
  return totales;
}

/**
 * Lista los SKUs cuya cantidad facturada no coincide con lo que falta facturar de las
 * recepciones ligadas (sección 14, punto 29). Solo avisa: la factura se guarda como el papel.
 * Las líneas de gasto (sin SKU) no se comparan.
 */
export function diferenciasDeCantidad(datos: {
  recibido: readonly { skuId: string; cantidad: number }[];
  facturadoEnOtras: readonly { skuId: string; cantidad: number }[];
  facturado: readonly { skuId: string | null; cantidad: number }[];
}): DiferenciaDeCantidad[] {
  const recibido = sumarPorSku(datos.recibido);
  const enOtras = sumarPorSku(datos.facturadoEnOtras);
  const facturado = sumarPorSku(datos.facturado);
  const resultado: DiferenciaDeCantidad[] = [];
  for (const [skuId, cantidad] of facturado) {
    const porFacturar = Math.max(0, (recibido.get(skuId) ?? 0) - (enOtras.get(skuId) ?? 0));
    if (cantidad !== porFacturar) {
      resultado.push({
        skuId,
        porFacturar,
        facturado: cantidad,
        diferencia: cantidad - porFacturar,
      });
    }
  }
  return resultado;
}
