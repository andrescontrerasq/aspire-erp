// Número de un comprobante de la caja escrito o escaneado (pos.md, secciones 6 y 9): el ticket y
// la nota de crédito impresos llevan un Code 128 con «B001-15». Se acepta también «B001 15» o
// «B00115». Puro: lo usan la venta, el cobro y la devolución.

/** «B001-15», «B001 15» o «B00115» → serie y correlativo; `null` si no tiene esa forma. */
export function leerNumeroComprobante(
  texto: string,
): { serie: string; correlativo: number } | null {
  const m = /^([BF][A-Z0-9]{3})[\s-]*(\d{1,8})$/i.exec(texto.trim());
  if (!m?.[1] || !m[2]) return null;
  const correlativo = Number(m[2]);
  return correlativo > 0 ? { serie: m[1].toUpperCase(), correlativo } : null;
}
