// Código de barras de la etiqueta como SVG (docs/modulos/catalogo.md, sección 8).
import type { Etiqueta } from "@aspire/core";
import bwipjs from "bwip-js/node";

/**
 * SVG con `viewBox` y sin tamaño fijo: se adapta al espacio de la etiqueta. Los dígitos se
 * dibujan como trazos, así que no dependen de las fuentes de la impresora.
 * El texto viene de la base y ya pasó por las reglas del código (dígitos, letras y guiones).
 */
export function svgCodigoBarras(codigo: string, simbologia: Etiqueta["simbologia"]): string {
  return bwipjs.toSVG({
    bcid: simbologia,
    text: codigo,
    includetext: true,
    // Número centrado en una sola línea (a Andrés le gusta más que los grupos del EAN) y
    // bajado lo justo para no encimarse con las barras guía largas, que bajan más que el resto.
    textxalign: "center",
    textyoffset: -6,
    height: 10,
  });
}

/**
 * Code 128 del número de un comprobante («B001-15») para el ticket y la nota de crédito: el lector
 * lo escribe tal cual en el campo de búsqueda (pos.md, secciones 9 y 6). Sin texto: el número ya
 * va impreso encima en grande.
 */
export function svgCodigoComprobante(numero: string): string {
  return bwipjs.toSVG({ bcid: "code128", text: numero, height: 9 });
}

/**
 * QR del comprobante aceptado (facturacion.md, sección 8, E1): la cadena que devuelve Nubefact
 * (RUC | tipo | serie | número | IGV | total | fecha | documento de la cliente | hash). Con la
 * corrección por defecto de BWIPP (nivel M), que se lee bien en papel térmico algo gastado.
 */
export function svgQrComprobante(cadena: string): string {
  return bwipjs.toSVG({ bcid: "qrcode", text: cadena });
}

/**
 * QR para configurar la app autenticadora (acceso.md, 13.2.3): la URI `otpauth://` con la clave.
 * Se genera en el servidor como SVG (nada externo, la CSP no cambia) y nunca se guarda ni se registra.
 */
export function svgQrDosFactores(uri: string): string {
  return bwipjs.toSVG({ bcid: "qrcode", text: uri });
}
