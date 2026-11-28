// Piezas comunes del módulo de facturación electrónica. Funciones puras.

/** Catálogo SUNAT 01: `01` factura, `03` boleta, `07` nota de crédito. */
export type TipoComprobanteElectronico = "01" | "03" | "07";

/** Tipo de comprobante en la API de Nubefact: 1 factura, 2 boleta, 3 nota de crédito. */
export function tipoComprobanteNubefact(tipo: TipoComprobanteElectronico): 1 | 2 | 3 {
  return tipo === "01" ? 1 : tipo === "03" ? 2 : 3;
}

/**
 * Texto apto para SUNAT: los saltos de línea, tabuladores y caracteres de control se vuelven
 * un espacio, se juntan los espacios y se recortan los bordes. Corta en `maximo` caracteres
 * (puntos de código, para no partir un emoji ni contar bytes).
 */
export function limpiarTexto(texto: string, maximo: number): string {
  // eslint-disable-next-line no-control-regex -- se buscan justamente los caracteres de control
  const limpio = texto.replace(/[\s\u0000-\u001F\u007F]+/g, " ").trim();
  return Array.from(limpio).slice(0, maximo).join("").trimEnd();
}
