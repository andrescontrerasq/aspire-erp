// Bolsas de plástico con ICBPER (facturacion.md, sección 4, «Bolsas de plástico»).
import { aTexto, comparar, dividir, monto, multiplicar, restar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { desglosarTotal, esMultiploDeDecimos, validarCantidadVenta } from "../ventas/montos";

/** Monto por bolsa vigente (a confirmar con el contador). Se pasa como dato a las funciones. */
export const ICBPER_POR_BOLSA = "0.50";

export interface LineaBolsaCalculada {
  /** Lo que paga el cliente: cantidad × precio de la etiqueta (incluye IGV e ICBPER). */
  total: string;
  icbper: string;
  baseImponible: string;
  igv: string;
  /** Sin IGV ni ICBPER, 6 decimales. */
  valorUnitario: string;
}

/**
 * Montos de una línea de bolsas. El precio de la etiqueta incluye todo: primero se separa el
 * ICBPER (cantidad × monto por bolsa) y del resto salen la base y el IGV, como en cualquier línea.
 */
export function calcularLineaBolsa(datos: {
  cantidad: number;
  precioUnitario: string;
  icbperPorBolsa: string;
}): LineaBolsaCalculada {
  validarCantidadVenta(datos.cantidad);
  const precio = monto(datos.precioUnitario);
  if (comparar(precio, monto("0")) <= 0 || !esMultiploDeDecimos(precio)) {
    throw new ErrorDeNegocio(
      "PRECIO_INVALIDO",
      `El precio S/ ${datos.precioUnitario} no es válido: debe ser mayor que cero y múltiplo de S/ 0.10.`,
    );
  }
  const icbperPorBolsa = monto(datos.icbperPorBolsa);
  if (comparar(precio, icbperPorBolsa) <= 0) {
    throw new ErrorDeNegocio(
      "PRECIO_BOLSA_INVALIDO",
      `El precio de la bolsa (S/ ${datos.precioUnitario}) tiene que ser mayor que el ICBPER (S/ ${datos.icbperPorBolsa}).`,
    );
  }
  const cantidad = monto(String(datos.cantidad));
  const total = multiplicar(precio, cantidad);
  const icbper = multiplicar(icbperPorBolsa, cantidad);
  const { baseExacta, base, igv } = desglosarTotal(restar(total, icbper), "10");
  return {
    total: aTexto(total),
    icbper: aTexto(icbper),
    baseImponible: aTexto(base),
    igv: aTexto(igv),
    valorUnitario: aTexto(dividir(baseExacta, cantidad), 6),
  };
}
