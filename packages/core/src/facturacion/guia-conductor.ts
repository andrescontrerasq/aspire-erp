// Los datos personales del conductor fuera de la guía (docs/modulos/facturacion.md, 13.10 y 13.12;
// Ley 29733). Funciones puras. Quién ve los datos completos lo decide `guias.ver_conductor`.
import type { ConductorGuia } from "./guia";
import type { EstadoGuia } from "./guia-envio";

const OCULTO = "[dato oculto]";
/** Partículas de los apellidos: solas no identifican a nadie. */
const PARTICULAS = new Set(["de", "del", "la", "las", "los", "y", "e"]);

/** `12345678` → `*****678`. Con 5 caracteres o menos no se muestra nada. */
export function enmascararDocumentoConductor(numero: string): string {
  const limpio = numero.trim();
  return limpio.length <= 5 ? "*****" : `*****${limpio.slice(-3)}`;
}

export type ConductorVisible = Omit<ConductorGuia, "licencia"> & { licencia: string | null };

/** El conductor como lo ve quien tiene (`completo`) o no `guias.ver_conductor`. */
export function conductorParaVer(c: ConductorGuia, completo: boolean): ConductorVisible {
  return {
    nombres: c.nombres,
    apellidos: c.apellidos,
    tipoDocumento: c.tipoDocumento,
    numeroDocumento: completo ? c.numeroDocumento : enmascararDocumentoConductor(c.numeroDocumento),
    licencia: completo ? c.licencia : null,
  };
}

export interface GuiaParaRecibir {
  serie: string;
  correlativo: number;
  estado: EstadoGuia;
  placa: string | null;
  bultos: number;
  qrCadena: string | null;
}

/** Lo único que ve de la guía quien recibe antes de confirmar: la recepción es ciega (GR-51). */
export function guiaParaRecibir(g: GuiaParaRecibir): GuiaParaRecibir {
  return {
    serie: g.serie,
    correlativo: g.correlativo,
    estado: g.estado,
    placa: g.placa,
    bultos: g.bultos,
    qrCadena: g.qrCadena,
  };
}

/** Sin tildes y en minúsculas, con el mismo largo que el original para ubicar cada coincidencia. */
function plegar(texto: string): string {
  return Array.from(texto, (c) => {
    const base = c.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    return base.length === c.length ? base : c;
  }).join("");
}

/**
 * Quita del mensaje de Nubefact el documento, la licencia y el nombre del conductor (GR-52). Se
 * aplica antes de guardarlo en `envio_sunat` y antes de cortarlo: un corte partiría el dato.
 */
export function taparDatosConductor(
  mensaje: string,
  conductor: Pick<ConductorGuia, "numeroDocumento" | "licencia" | "nombres" | "apellidos"> | null,
): string {
  if (conductor === null) return mensaje;
  const texto = mensaje.normalize("NFC");
  // La licencia va primero: suele contener el documento. Admiten puntos, guiones o espacios.
  const numeros = [conductor.licencia, conductor.numeroDocumento]
    .map((n) => Array.from(plegar(n.normalize("NFC")).replace(/[^\p{L}\p{N}]/gu, "")))
    .filter((n) => n.length > 0)
    .map((n) => n.join("[\\s.-]?"));
  const palabras = plegar(`${conductor.nombres} ${conductor.apellidos}`.normalize("NFC"))
    .split(/[^\p{L}\p{N}]+/u)
    .filter((p) => p.length > 1 && !PARTICULAS.has(p))
    .map((p) => `(?<![\\p{L}\\p{N}])${p}(?![\\p{L}\\p{N}])`);
  const patrones = [...numeros, ...palabras];
  if (patrones.length === 0) return texto;

  const buscado = new RegExp(patrones.join("|"), "gu");
  let salida = "";
  let desde = 0;
  for (const m of plegar(texto).matchAll(buscado)) {
    salida += texto.slice(desde, m.index) + OCULTO;
    desde = m.index + m[0].length;
  }
  return salida + texto.slice(desde);
}
