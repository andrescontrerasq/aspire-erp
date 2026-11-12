// Etiquetas de precio para la Xprinter XP-TT426B (docs/modulos/catalogo.md, sección 8).
// Funciones puras: arman el contenido; dibujar el código de barras e imprimir va en la app.
import { z } from "zod";
import { aTexto, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";

export const MAX_COPIAS_POR_SKU = 100;
export const MAX_ETIQUETAS_POR_IMPRESION = 500;

/** Tamaño del rollo en mm. Mismos límites que la regla de la base (`empresa_etiqueta_tamano`). */
export const esquemaTamanoEtiqueta = z.object({
  anchoMm: z
    .number({ error: "El ancho de la etiqueta va de 20 a 110 mm." })
    .int("El ancho de la etiqueta va en mm enteros.")
    .min(20, "El ancho de la etiqueta va de 20 a 110 mm.")
    .max(110, "El ancho de la etiqueta va de 20 a 110 mm."),
  altoMm: z
    .number({ error: "El alto de la etiqueta va de 10 a 150 mm." })
    .int("El alto de la etiqueta va en mm enteros.")
    .min(10, "El alto de la etiqueta va de 10 a 150 mm.")
    .max(150, "El alto de la etiqueta va de 10 a 150 mm."),
});
export type TamanoEtiqueta = z.infer<typeof esquemaTamanoEtiqueta>;

/** Lo que se lee de la base para cada SKU pedido. */
export interface SkuParaEtiqueta {
  id: string;
  codigoSku: string;
  nombre: string;
  /** Nombre de la talla para mostrar ("M", "N.° 5", "10 oz"). */
  talla: string | null;
  color: string | null;
  activo: boolean;
  /** Precio vigente de la lista base desde 1 unidad, con IGV. */
  precioBase: string | null;
  codigoPrincipal: { codigo: string; tipo: "ean13" | "interno" | "otro" } | null;
}

export interface PedidoEtiqueta {
  skuId: string;
  copias: number;
}

export interface Etiqueta {
  skuId: string;
  codigoSku: string;
  /** Nombre recortado, una o dos líneas. */
  nombre: string[];
  /** "M · Azul", "Azul", o vacío. */
  detalle: string;
  /** "S/ 59.90". */
  precio: string;
  codigoBarras: string;
  simbologia: "ean13" | "code128";
}

export interface ResultadoEtiquetas {
  etiquetas: Etiqueta[];
  /** SKUs que no se imprimen y por qué. */
  omitidos: { skuId: string; codigoSku: string | null; motivo: string }[];
}

/**
 * Caracteres por línea y líneas de nombre que caben según el tamaño. Con letra de unos
 * 7 puntos caben ~0.44 caracteres por mm; la segunda línea entra desde 25 mm de alto.
 * Si en el rollo real cabe más o menos, se ajustan estos dos números.
 */
export function capacidadNombre(tamano: TamanoEtiqueta): { caracteres: number; lineas: number } {
  return { caracteres: Math.floor(tamano.anchoMm * 0.44), lineas: tamano.altoMm >= 25 ? 2 : 1 };
}

const PUNTOS = "…";

/** Recorta el nombre sin partir palabras; si no cabe, la última línea termina en "…". */
export function recortarNombre(nombre: string, caracteres: number, lineas: number): string[] {
  const palabras = nombre
    .trim()
    .split(/\s+/)
    .filter((p) => p !== "");
  const resultado: string[] = [];
  let i = 0;
  while (i < palabras.length && resultado.length < lineas) {
    let linea = "";
    while (i < palabras.length) {
      const palabra = palabras[i] ?? "";
      const candidata = linea === "" ? palabra : `${linea} ${palabra}`;
      if (candidata.length > caracteres) break;
      linea = candidata;
      i++;
    }
    if (linea === "") {
      // Una palabra más larga que la línea: se corta.
      resultado.push(`${(palabras[i] ?? "").slice(0, caracteres - 1)}${PUNTOS}`);
      return resultado;
    }
    resultado.push(linea);
  }
  if (i < palabras.length) {
    // No cabe todo: la última línea pierde palabras hasta que entren los puntos.
    const ultima = (resultado.pop() ?? "").split(" ");
    while (ultima.length > 1 && `${ultima.join(" ")}${PUNTOS}`.length > caracteres) ultima.pop();
    let texto = ultima.join(" ");
    if (`${texto}${PUNTOS}`.length > caracteres) texto = texto.slice(0, caracteres - 1);
    resultado.push(`${texto}${PUNTOS}`);
  }
  return resultado;
}

/** Arma las etiquetas en el orden pedido, con sus copias seguidas. */
export function armarEtiquetas(
  pedido: readonly PedidoEtiqueta[],
  skus: readonly SkuParaEtiqueta[],
  tamano: TamanoEtiqueta,
): ResultadoEtiquetas {
  if (pedido.length === 0) throw new ErrorDeNegocio("SIN_SKUS", "Elige al menos un SKU.");
  if (
    pedido.some((p) => !Number.isInteger(p.copias) || p.copias < 1 || p.copias > MAX_COPIAS_POR_SKU)
  ) {
    throw new ErrorDeNegocio(
      "COPIAS_INVALIDAS",
      `Las copias van de 1 a ${String(MAX_COPIAS_POR_SKU)} por SKU.`,
    );
  }

  // El mismo SKU dos veces suma sus copias y queda en su primer lugar.
  const copias = new Map<string, number>();
  for (const p of pedido) copias.set(p.skuId, (copias.get(p.skuId) ?? 0) + p.copias);
  if ([...copias.values()].some((n) => n > MAX_COPIAS_POR_SKU)) {
    throw new ErrorDeNegocio(
      "COPIAS_INVALIDAS",
      `Las copias van de 1 a ${String(MAX_COPIAS_POR_SKU)} por SKU.`,
    );
  }
  const total = [...copias.values()].reduce((a, n) => a + n, 0);
  if (total > MAX_ETIQUETAS_POR_IMPRESION) {
    throw new ErrorDeNegocio(
      "DEMASIADAS_ETIQUETAS",
      `Máximo ${String(MAX_ETIQUETAS_POR_IMPRESION)} etiquetas por impresión (pediste ${String(total)}).`,
    );
  }

  const porId = new Map(skus.map((s) => [s.id, s]));
  const { caracteres, lineas } = capacidadNombre(tamano);
  const etiquetas: Etiqueta[] = [];
  const omitidos: ResultadoEtiquetas["omitidos"] = [];

  for (const [skuId, n] of copias) {
    const s = porId.get(skuId);
    if (!s) {
      omitidos.push({ skuId, codigoSku: null, motivo: "Uno de los SKUs pedidos no existe." });
      continue;
    }
    const omitir = (motivo: string) => omitidos.push({ skuId, codigoSku: s.codigoSku, motivo });
    if (!s.activo) {
      omitir(`${s.codigoSku} está desactivado.`);
      continue;
    }
    if (s.precioBase === null) {
      omitir(`${s.codigoSku} no tiene precio: ponlo en Precios.`);
      continue;
    }
    if (s.codigoPrincipal === null) {
      omitir(`${s.codigoSku} no tiene código de barras: agrégalo en su ficha.`);
      continue;
    }
    const etiqueta: Etiqueta = {
      skuId,
      codigoSku: s.codigoSku,
      nombre: recortarNombre(s.nombre, caracteres, lineas),
      detalle: [s.talla, s.color].filter((x): x is string => x !== null && x !== "").join(" · "),
      precio: `S/ ${aTexto(monto(s.precioBase))}`,
      codigoBarras: s.codigoPrincipal.codigo,
      simbologia: s.codigoPrincipal.tipo === "otro" ? "code128" : "ean13",
    };
    for (let k = 0; k < n; k++) etiquetas.push(etiqueta);
  }
  return { etiquetas, omitidos };
}
