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
    textxalign: "center",
    height: 10,
  });
}
