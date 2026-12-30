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

/**
 * La boleta y su nota de crédito (serie que empieza con `B`) no van a SUNAT al instante sino en el
 * resumen diario: la respuesta puede tardar más de un día (revisión 2026-12-30).
 */
export function vaEnResumenDiario(doc: {
  tipoDocumento: TipoComprobanteElectronico;
  serie: string;
}): boolean {
  return doc.tipoDocumento === "03" || (doc.tipoDocumento === "07" && doc.serie.startsWith("B"));
}

/** Cómo se muestra un comprobante en la caja y en el ticket (entrega E1). */
export type EstadoEnCaja =
  "en_proceso" | "aceptado" | "observado" | "rechazado" | "por_dar_de_baja" | "de_baja";

/**
 * `pendiente` y `enviado` son «en proceso» para quien vende: la venta vale y el comprobante sale
 * en minutos. Uno aceptado u observado que espera su baja se muestra como «por dar de baja».
 */
export function estadoEnCaja(
  estadoSunat: "pendiente" | "enviado" | "aceptado" | "observado" | "rechazado" | "de_baja",
  porDarDeBaja: boolean,
): EstadoEnCaja {
  switch (estadoSunat) {
    case "pendiente":
    case "enviado":
      return "en_proceso";
    case "aceptado":
    case "observado":
      return porDarDeBaja ? "por_dar_de_baja" : estadoSunat;
    case "rechazado":
    case "de_baja":
      return estadoSunat;
  }
}

/** En el papel, además, `por_informar`: boleta con QR y hash que espera el resumen diario. */
export type EstadoEnTicket = EstadoEnCaja | "por_informar";

/**
 * Lo que dice el papel (casos RB-06 a RB-09, 2026-12-30). Una boleta, o su nota, que Nubefact ya
 * recibió se entrega con su QR y su hash sin esperar el resumen diario, salvo que SUNAT haya
 * devuelto un error o que la venta esté anulada. En las listas sigue «en proceso».
 */
export function estadoEnTicket(c: {
  tipoDocumento: TipoComprobanteElectronico;
  serie: string;
  estadoSunat: Parameters<typeof estadoEnCaja>[0];
  porDarDeBaja: boolean;
  codigoRespuesta: string | null;
  descripcionRespuesta: string | null;
  hash: string | null;
  qrCadena: string | null;
}): EstadoEnTicket {
  const porInformar =
    c.estadoSunat === "enviado" &&
    vaEnResumenDiario(c) &&
    !c.porDarDeBaja &&
    c.codigoRespuesta === null &&
    c.descripcionRespuesta === null &&
    c.hash !== null &&
    c.qrCadena !== null;
  return porInformar ? "por_informar" : estadoEnCaja(c.estadoSunat, c.porDarDeBaja);
}

/**
 * El correo con lo justo para que la cliente lo reconozca en el ticket (Ley 29733: el ticket
 * queda en manos de cualquiera): la primera letra, asteriscos y el dominio. `ana@correo.pe`
 * → `a***@correo.pe`.
 */
export function enmascararCorreo(correo: string): string {
  const arroba = correo.lastIndexOf("@");
  if (arroba < 1) return "***";
  const primera = Array.from(correo.slice(0, arroba))[0] ?? "";
  return `${primera}***${correo.slice(arroba)}`;
}
