// Ayudas internas del inventario para cantidades y líneas por SKU. No se exportan desde `core`.
import { ErrorDeNegocio } from "../errores";

/** Cantidad de unidades: entero mayor que cero. */
export function validarCantidad(cantidad: number): void {
  if (!Number.isInteger(cantidad) || cantidad <= 0) {
    throw new ErrorDeNegocio(
      "CANTIDAD_INVALIDA",
      `Cantidad inválida: ${cantidad}. Debe ser un número entero mayor que cero.`,
    );
  }
}

/** Suma las cantidades por SKU, en el orden en que aparece cada uno por primera vez. */
export function sumarPorSku<T>(
  items: readonly T[],
  sku: (item: T) => string,
  cantidad: (item: T) => number,
): Map<string, number> {
  const totales = new Map<string, number>();
  for (const item of items) {
    const id = sku(item);
    totales.set(id, (totales.get(id) ?? 0) + cantidad(item));
  }
  return totales;
}

export function compararTexto(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
