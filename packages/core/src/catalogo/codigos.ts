// Códigos del catálogo (docs/modulos/catalogo.md, sección 3). Funciones puras.

/** Dígito de control de un EAN-13 a partir de sus primeros 12 dígitos. */
export function digitoControlEan13(doce: string): number {
  if (!/^\d{12}$/.test(doce)) throw new Error(`Se esperan 12 dígitos, no "${doce}".`);
  const suma = [...doce].reduce((acc, c, i) => acc + Number(c) * (i % 2 === 0 ? 1 : 3), 0);
  return (10 - (suma % 10)) % 10;
}

export function esEan13Valido(codigo: string): boolean {
  return /^\d{13}$/.test(codigo) && digitoControlEan13(codigo.slice(0, 12)) === Number(codigo[12]);
}

/** Prefijo 29: circulación restringida (uso interno, GS1), fuera del rango de balanzas. */
const PREFIJO_INTERNO = "29";
const MAX_CORRELATIVO = 9_999_999_999;

/** EAN-13 interno: `29` + correlativo de 10 dígitos + dígito de control. */
export function codigoInternoEan13(correlativo: number): string {
  if (!Number.isInteger(correlativo) || correlativo < 1 || correlativo > MAX_CORRELATIVO) {
    throw new Error(`Correlativo de código interno fuera de rango: ${String(correlativo)}.`);
  }
  const doce = `${PREFIJO_INTERNO}${String(correlativo).padStart(10, "0")}`;
  return `${doce}${String(digitoControlEan13(doce))}`;
}

/** `<producto>-<talla>-<color>`, en mayúsculas; sin talla o sin color se omite esa parte. */
export function codigoSku(producto: string, talla: string | null, color: string | null): string {
  return [producto, talla, color]
    .filter((parte): parte is string => parte !== null && parte !== "")
    .map((parte) => parte.trim().toUpperCase())
    .join("-");
}

export type ProblemaCodigoBarras = "EAN_INVALIDO" | "CODIGO_INVALIDO" | "CODIGO_RESERVADO";

/**
 * Reglas de un código de barras escrito a mano: 13 dígitos = EAN-13 con dígito de control
 * válido y fuera del rango interno 29…; si no, de 4 a 32 letras, números o guiones.
 */
export function problemaCodigoBarras(codigo: string): ProblemaCodigoBarras | null {
  if (/^\d{13}$/.test(codigo)) {
    if (!esEan13Valido(codigo)) return "EAN_INVALIDO";
    if (codigo.startsWith(PREFIJO_INTERNO)) return "CODIGO_RESERVADO";
    return null;
  }
  return /^[0-9A-Za-z-]{4,32}$/.test(codigo) ? null : "CODIGO_INVALIDO";
}

export function tipoCodigoBarras(codigo: string): "ean13" | "otro" {
  return /^\d{13}$/.test(codigo) ? "ean13" : "otro";
}
