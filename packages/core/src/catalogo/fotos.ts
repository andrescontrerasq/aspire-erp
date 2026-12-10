// Fotos de producto: reglas puras (docs/modulos/catalogo.md, sección 13.3). Sin base de datos ni
// almacenamiento: recibe los bytes subidos y devuelve lo que se guarda (la versión reducida, su
// miniatura, el hash y las medidas), o un `FotoInvalida` con su código.
//
// sharp lee, endereza, reduce, quita metadatos y vuelve a codificar (13.9, punto 5). El original no
// se guarda: es más pesado y es el que trae los metadatos (GPS, modelo del celular; Ley 29733).
import { createHash } from "node:crypto";
import sharp from "sharp";
import { ErrorDeNegocio } from "../errores";

export const LIMITES_FOTO = {
  /** 5 MB: 5 × 1024 × 1024. */
  bytesMaximos: 5 * 1024 * 1024,
  /** Lado menor mínimo, ya derecha. */
  ladoMinimo: 800,
  /** Tope técnico antes de procesar: un archivo trucado no cuelga el servidor. */
  ladoMaximoEntrada: 10_000,
  pixelesMaximos: 40_000_000,
  /** Lado mayor de la versión guardada (una más chica no se agranda). */
  ladoMaximoGuardado: 2000,
  /** Lado mayor de la miniatura (solo para las listas del ERP). */
  ladoMiniatura: 240,
  calidadJpg: 85,
  calidadMiniatura: 80,
} as const;

export type FormatoFoto = "jpg" | "png" | "webp";

export type CodigoFotoInvalida =
  | "archivo_muy_grande"
  | "formato_no_admitido"
  | "foto_muy_chica"
  | "foto_demasiado_grande"
  | "color_no_pertenece";

/** Error de negocio de las fotos; `codigo` es uno de los de la spec (13.3). */
export class FotoInvalida extends ErrorDeNegocio {
  override readonly name = "FotoInvalida";
  declare readonly codigo: CodigoFotoInvalida;

  constructor(codigo: CodigoFotoInvalida, mensaje: string, options?: ErrorOptions) {
    super(codigo, mensaje, options);
  }
}

const NO_ES_FOTO = "El archivo no es una foto JPG, PNG o WebP.";

function empiezaCon(bytes: Uint8Array, firma: readonly number[], desde = 0): boolean {
  if (bytes.length < desde + firma.length) return false;
  return firma.every((b, i) => bytes[desde + i] === b);
}

function ascii(bytes: Uint8Array, desde: number, largo: number): string {
  return String.fromCharCode(...bytes.subarray(desde, desde + largo));
}

/** Marcas ISO BMFF de HEIC y HEIF (fotos de iPhone sin convertir). */
const MARCAS_HEIF = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

/** El formato por el contenido (los primeros bytes), nunca por la extensión del archivo. */
export function detectarFormato(bytes: Uint8Array): FormatoFoto {
  if (empiezaCon(bytes, [0xff, 0xd8, 0xff])) return "jpg";
  if (empiezaCon(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "webp";
  if (ascii(bytes, 4, 4) === "ftyp" && MARCAS_HEIF.has(ascii(bytes, 8, 4))) {
    throw new FotoInvalida(
      "formato_no_admitido",
      "La foto está en formato HEIC (de iPhone). Guárdala como JPG y vuelve a subirla.",
    );
  }
  throw new FotoInvalida("formato_no_admitido", NO_ES_FOTO);
}

export interface FotoProcesada {
  formatoOriginal: FormatoFoto;
  /** Versión reducida en JPG: lo que se guarda y lo que descarga la tienda. */
  principal: Buffer;
  miniatura: Buffer;
  /** SHA-256 de `principal`, en hexadecimal (64 caracteres). */
  hash: string;
  ancho: number;
  alto: number;
  bytes: number;
}

export interface OpcionesProcesar {
  /** Solo para las pruebas: se llama justo antes de decodificar la foto completa. */
  alProcesar?: () => void;
}

/** sharp lanza errores propios con un archivo dañado: se convierten en `formato_no_admitido`. */
async function conSharp<T>(trabajo: () => Promise<T>): Promise<T> {
  try {
    return await trabajo();
  } catch (error) {
    if (error instanceof FotoInvalida) throw error;
    throw new FotoInvalida(
      "formato_no_admitido",
      "No se pudo leer la foto: el archivo está dañado o no es una foto JPG, PNG o WebP.",
      { cause: error },
    );
  }
}

/**
 * Valida la foto subida y arma lo que se guarda (13.3, pasos 1 a 8). El orden importa: primero lo
 * barato (tamaño, formato y medidas de la cabecera) y solo después se decodifica la imagen.
 */
export async function procesarFoto(
  archivo: Uint8Array,
  opciones: OpcionesProcesar = {},
): Promise<FotoProcesada> {
  // 1. Tamaño del archivo.
  if (archivo.length > LIMITES_FOTO.bytesMaximos) {
    throw new FotoInvalida("archivo_muy_grande", "La foto pesa más de 5 MB.");
  }
  // 2. Formato por el contenido.
  const formatoOriginal = detectarFormato(archivo);

  // 3. Medidas, leídas de la cabecera sin decodificar la imagen.
  const entrada = () =>
    sharp(archivo, { limitInputPixels: LIMITES_FOTO.pixelesMaximos, failOn: "warning" });
  // `metadata` solo lee la cabecera: va sin el tope de píxeles para poder decir que se pasó.
  const meta = await conSharp(() => sharp(archivo, { limitInputPixels: false }).metadata());
  const { width: ancho, height: alto } = meta;
  if (!ancho || !alto) throw new FotoInvalida("formato_no_admitido", NO_ES_FOTO);
  if (
    Math.max(ancho, alto) > LIMITES_FOTO.ladoMaximoEntrada ||
    ancho * alto > LIMITES_FOTO.pixelesMaximos
  ) {
    throw new FotoInvalida(
      "foto_demasiado_grande",
      "La foto es demasiado grande: máximo 10 000 px por lado y 40 millones de píxeles.",
    );
  }
  // El giro no cambia el lado menor: se mide antes de enderezar.
  if (Math.min(ancho, alto) < LIMITES_FOTO.ladoMinimo) {
    throw new FotoInvalida("foto_muy_chica", "La foto es muy chica: mínimo 800 px por lado.");
  }

  opciones.alProcesar?.();
  // 4 a 6. Se endereza según el EXIF, la transparencia va sobre blanco, se reduce sin agrandar ni
  // recortar y se codifica en JPG sRGB. sharp no copia metadatos al archivo nuevo si no se le pide.
  const { data: principal, info } = await conSharp(() =>
    entrada()
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({
        width: LIMITES_FOTO.ladoMaximoGuardado,
        height: LIMITES_FOTO.ladoMaximoGuardado,
        fit: "inside",
        withoutEnlargement: true,
      })
      .toColourspace("srgb")
      .jpeg({ quality: LIMITES_FOTO.calidadJpg })
      .toBuffer({ resolveWithObject: true }),
  );

  // 7. Miniatura, a partir de la versión ya derecha y sin metadatos.
  const miniatura = await sharp(principal)
    .resize({
      width: LIMITES_FOTO.ladoMiniatura,
      height: LIMITES_FOTO.ladoMiniatura,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: LIMITES_FOTO.calidadMiniatura })
    .toBuffer();

  // 8. Hash de lo guardado.
  const hash = createHash("sha256").update(principal).digest("hex");
  return {
    formatoOriginal,
    principal,
    miniatura,
    hash,
    ancho: info.width,
    alto: info.height,
    bytes: principal.length,
  };
}

/** Clave del archivo en el almacenamiento (13.4). En la base va la clave, nunca una URL. */
export function claveFoto(
  productoId: string,
  colorId: string | null,
  hash: string,
): { clave: string; claveMiniatura: string } {
  const carpeta = `productos/${productoId}/${colorId ?? "sin-color"}`;
  return { clave: `${carpeta}/${hash}.jpg`, claveMiniatura: `${carpeta}/${hash}-min.jpg` };
}
