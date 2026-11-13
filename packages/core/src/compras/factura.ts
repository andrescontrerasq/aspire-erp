// Reglas de la factura del proveedor (docs/modulos/compras.md, sección 7). Funciones puras.
import { absoluto, aTexto, comparar, esCero, monto, restar, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";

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
