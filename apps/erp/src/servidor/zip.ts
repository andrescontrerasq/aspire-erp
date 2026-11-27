// Guarda de tamaño para los .xlsx (que son zips) antes de abrirlos. Un archivo de 1 MB puede
// descomprimirse a gigas (bomba de zip) y agotar la memoria del proceso, que también atiende el
// POS. Solo se lee el directorio central del zip; no se descomprime nada. Sin dependencias.
import { ErrorDeNegocio } from "@aspire/core";

/** Una hoja de 2 000 filas descomprime a unos 2 MB: 20 MB deja un margen amplio. */
export const MAX_BYTES_DESCOMPRIMIDOS = 20 * 1024 * 1024;
/** Un .xlsx de Excel tiene unas 10 partes; la plantilla de Aspire, menos. */
export const MAX_ENTRADAS_ZIP = 100;
/** Solo se aplica a partes grandes: una parte chica y repetitiva comprime mucho sin ser un riesgo. */
const MAX_RAZON_DE_COMPRESION = 100;
const DESDE_DONDE_SE_MIDE_LA_RAZON = 1024 * 1024;

const FIRMA_FIN = 0x06054b50;
const FIRMA_ENTRADA = 0x02014b50;
const TAMANO_FIN = 22;
const TAMANO_ENTRADA = 46;
/** El comentario del zip puede medir hasta 65 535 bytes, y el fin de directorio lo precede. */
const MAX_BUSQUEDA_FIN = TAMANO_FIN + 0xffff;

export interface EntradaZip {
  comprimido: number;
  descomprimido: number;
}

function invalido(): ErrorDeNegocio {
  return new ErrorDeNegocio(
    "EXCEL_INVALIDO",
    "No se pudo leer el archivo. Revisa que sea la plantilla de Aspire guardada como .xlsx.",
  );
}

function demasiado(): ErrorDeNegocio {
  return new ErrorDeNegocio(
    "EXCEL_DESCOMPRESION",
    "El archivo es demasiado grande al abrirlo. Usa la plantilla de Aspire y no pegues más de 2 000 filas.",
  );
}

/** Las partes del zip según su directorio central. Lanza `EXCEL_INVALIDO` si no es un zip sano. */
export function leerDirectorioZip(contenido: ArrayBuffer): EntradaZip[] {
  if (contenido.byteLength < TAMANO_FIN) throw invalido();
  const vista = new DataView(contenido);

  let fin = -1;
  const limite = Math.max(0, contenido.byteLength - MAX_BUSQUEDA_FIN);
  for (let i = contenido.byteLength - TAMANO_FIN; i >= limite; i--) {
    if (vista.getUint32(i, true) === FIRMA_FIN) {
      fin = i;
      break;
    }
  }
  if (fin < 0) throw invalido();

  const total = vista.getUint16(fin + 10, true);
  const tamanoDirectorio = vista.getUint32(fin + 12, true);
  const inicioDirectorio = vista.getUint32(fin + 16, true);
  // Zip64 (valores centinela) no lo produce Excel para un archivo de 1 MB.
  if (total === 0xffff || tamanoDirectorio === 0xffffffff || inicioDirectorio === 0xffffffff) {
    throw invalido();
  }
  if (inicioDirectorio + tamanoDirectorio > fin) throw invalido();
  // Cada entrada mide al menos 46 bytes: un total mayor que el que cabe es mentira.
  if (total * TAMANO_ENTRADA > tamanoDirectorio) throw invalido();

  const entradas: EntradaZip[] = [];
  let posicion = inicioDirectorio;
  for (let i = 0; i < total; i++) {
    if (posicion + TAMANO_ENTRADA > inicioDirectorio + tamanoDirectorio) throw invalido();
    if (vista.getUint32(posicion, true) !== FIRMA_ENTRADA) throw invalido();
    entradas.push({
      comprimido: vista.getUint32(posicion + 20, true),
      descomprimido: vista.getUint32(posicion + 24, true),
    });
    const largo =
      TAMANO_ENTRADA +
      vista.getUint16(posicion + 28, true) +
      vista.getUint16(posicion + 30, true) +
      vista.getUint16(posicion + 32, true);
    posicion += largo;
  }
  return entradas;
}

/** Rechaza el .xlsx que descomprimiría a demasiado, antes de abrirlo. */
export function verificarTamanoZip(contenido: ArrayBuffer): void {
  const entradas = leerDirectorioZip(contenido);
  if (entradas.length > MAX_ENTRADAS_ZIP) throw demasiado();

  let total = 0;
  for (const e of entradas) {
    total += e.descomprimido;
    if (total > MAX_BYTES_DESCOMPRIMIDOS) throw demasiado();
    if (
      e.descomprimido > DESDE_DONDE_SE_MIDE_LA_RAZON &&
      e.descomprimido > Math.max(e.comprimido, 1) * MAX_RAZON_DE_COMPRESION
    ) {
      throw demasiado();
    }
  }
}
