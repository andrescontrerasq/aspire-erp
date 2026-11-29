// Precio anterior y fecha de publicación para la web (docs/modulos/tienda.md, sección 4.1b).
// Funciones puras: el historial lo lee el servicio de precios.
import { aTexto, comparar, monto } from "../dinero";

/** Un tramo del historial de un SKU en la lista base, escala 1 (`vigenteHasta` nulo = vigente). */
export interface PrecioHistorico {
  precio: string;
  vigenteDesde: Date;
  vigenteHasta: Date | null;
}

/**
 * `precio_anterior` del evento `precio`: el precio inmediatamente anterior, solo si de verdad
 * estuvo vigente y es mayor que el actual; si no, `null` (precio de referencia real, INDECOPI).
 * Nunca se toma uno más antiguo si el inmediato no sirve.
 */
export function calcularPrecioAnterior(
  historial: PrecioHistorico[],
  precioActual: string,
): string | null {
  let anterior: (PrecioHistorico & { vigenteHasta: Date }) | null = null;
  for (const t of historial) {
    if (t.vigenteHasta === null) continue;
    const cerrado = { ...t, vigenteHasta: t.vigenteHasta };
    if (
      anterior === null ||
      cerrado.vigenteHasta > anterior.vigenteHasta ||
      (cerrado.vigenteHasta.getTime() === anterior.vigenteHasta.getTime() &&
        cerrado.vigenteDesde > anterior.vigenteDesde)
    ) {
      anterior = cerrado;
    }
  }
  if (anterior === null) return null;
  if (!(anterior.vigenteHasta > anterior.vigenteDesde)) return null;
  if (comparar(monto(anterior.precio), monto(precioActual)) !== 1) return null;
  return aTexto(monto(anterior.precio));
}

/** `publicado_desde` se fija la primera vez que se publica y no cambia después. */
export function fijarPublicadoDesde(actual: Date | null, ahora: Date): Date {
  return actual ?? ahora;
}
