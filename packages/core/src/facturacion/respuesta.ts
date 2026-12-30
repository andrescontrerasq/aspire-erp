// Respuestas de Nubefact, errores, reintentos y bajas (docs/modulos/facturacion.md,
// secciones 4.7 y 6, y la revisión del 2026-11-27). Funciones puras.
import { comparar, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  limpiarTexto,
  tipoComprobanteNubefact,
  vaEnResumenDiario,
  type TipoComprobanteElectronico,
} from "./comun";

/** Respuesta de `generar_comprobante` y `consultar_comprobante` (ya validada por el adaptador). */
export interface RespuestaNubefact {
  aceptada_por_sunat: boolean;
  sunat_description: string | null;
  sunat_note: string | null;
  sunat_responsecode: string | null;
  sunat_soap_error: string | null;
  enlace: string | null;
  enlace_del_pdf: string | null;
  enlace_del_xml: string | null;
  enlace_del_cdr: string | null;
  cadena_para_codigo_qr: string | null;
  codigo_hash: string | null;
}

/** Estado del comprobante ante SUNAT que sale de una respuesta (`de_baja` lo da la baja). */
export type EstadoEmision = "enviado" | "aceptado" | "observado" | "rechazado";

export interface ResultadoEmision {
  estado: EstadoEmision;
  codigoRespuesta: string | null;
  descripcionRespuesta: string | null;
  hash: string | null;
  cadenaQr: string | null;
  enlaces: { pdf: string | null; xml: string | null; cdr: string | null };
}

function vacioANulo(texto: string | null | undefined): string | null {
  const limpio = texto?.trim() ?? "";
  return limpio === "" ? null : limpio;
}

/** Código de SUNAT como número, o null si no viene o no es numérico. */
function codigoNumerico(codigo: string | null): number | null {
  return codigo !== null && /^\d+$/.test(codigo) ? Number.parseInt(codigo, 10) : null;
}

/** Códigos de rechazo de SUNAT: 2000 a 3999. Desde 4000, observaciones; 0100–1999, excepciones. */
function esRechazo(codigo: number | null): boolean {
  return codigo !== null && codigo >= 2000 && codigo <= 3999;
}

function descripcion(...partes: (string | null)[]): string | null {
  const textos = partes.map(vacioANulo).filter((p): p is string => p !== null);
  return textos.length === 0 ? null : textos.join(" — ");
}

/**
 * Estado del comprobante según la respuesta: aceptada sin nota → `aceptado`; aceptada con nota
 * o código desde 4000 → `observado`; no aceptada con código 2000–3999 → `rechazado` (terminal);
 * no aceptada sin código o con excepción, o aceptada con código de rechazo (contradictoria)
 * → `enviado` (la conciliación vuelve a consultar).
 */
export function interpretarRespuestaEmision(r: RespuestaNubefact): ResultadoEmision {
  const codigoRespuesta = vacioANulo(r.sunat_responsecode);
  const codigo = codigoNumerico(codigoRespuesta);
  const nota = vacioANulo(r.sunat_note);

  let estado: EstadoEmision;
  if (r.aceptada_por_sunat && esRechazo(codigo)) {
    // Respuesta contradictoria: no se da por aceptada; la conciliación vuelve a consultar.
    estado = "enviado";
  } else if (r.aceptada_por_sunat) {
    estado = nota !== null || (codigo !== null && codigo >= 4000) ? "observado" : "aceptado";
  } else {
    estado = esRechazo(codigo) ? "rechazado" : "enviado";
  }

  return {
    estado,
    codigoRespuesta,
    descripcionRespuesta: descripcion(r.sunat_description, nota, r.sunat_soap_error),
    hash: vacioANulo(r.codigo_hash),
    cadenaQr: vacioANulo(r.cadena_para_codigo_qr),
    enlaces: {
      pdf: vacioANulo(r.enlace_del_pdf),
      xml: vacioANulo(r.enlace_del_xml),
      cdr: vacioANulo(r.enlace_del_cdr),
    },
  };
}

/** Rechazos de SUNAT por el estado del emisor, no por el documento (revisión 2026-12-23). */
const RECHAZOS_DE_LA_CUENTA: readonly number[] = [
  2010, // El contribuyente no está activo.
  2011, // El contribuyente no está habido.
];

/**
 * Un comprobante rechazado por el estado del emisor (2010 o 2011) queda rechazado, como todo
 * rechazo, pero además pausa la cola: el siguiente se rechazaría igual y gastaría su correlativo.
 * Cualquier otro rechazo, o un estado que no sea `rechazado`, no pausa.
 */
export function rechazoPorLaCuenta(estado: EstadoEmision, codigoRespuesta: string | null): boolean {
  const codigo = codigoNumerico(codigoRespuesta);
  return estado === "rechazado" && codigo !== null && RECHAZOS_DE_LA_CUENTA.includes(codigo);
}

/** Lo que pasó al llamar a Nubefact cuando no hubo una respuesta válida. */
export type FalloNubefact =
  | { tipo: "red" }
  | { tipo: "timeout" }
  /** La respuesta no es JSON o no tiene la forma esperada (o es de otro documento). */
  | { tipo: "respuesta_invalida" }
  | { tipo: "http"; estado: number }
  /** `detalle`: el texto de error de Nubefact, si vino (decide si un 21 es de la cuenta). */
  | { tipo: "nubefact"; codigo: number; detalle?: string };

/**
 * Un 21 que habla del estado del emisor («Su estado y condición en la SUNAT son 'BAJA DE
 * OFICIO'») es un problema de la cuenta, no del documento: pausa la cola (revisión 2026-12-22).
 * Se compara sin tildes ni mayúsculas. Un 21 sobre el cliente o sin texto sigue en «corregir».
 */
function esEstadoDelEmisor(detalle: string | undefined): boolean {
  if (detalle === undefined) return false;
  const normal = detalle
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return normal.includes("su estado y condicion");
}

/**
 * Al dar de baja, un 21 «Este documento ya fue anulado» dice que Nubefact ya registró la baja
 * (por ejemplo, tras una respuesta que no se pudo leer): no es un defecto, se consulta la baja
 * para cerrarla (revisión 2026-12-23, casos 4 y 5). Cualquier otro 21 sigue en «corregir».
 */
export function bajaYaRegistrada(fallo: FalloNubefact): boolean {
  if (fallo.tipo !== "nubefact" || fallo.codigo !== 21 || fallo.detalle === undefined) return false;
  return fallo.detalle
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .includes("ya fue anulado");
}

/**
 * Qué hace el worker ante un fallo (sección 6):
 * - `reintentar`: red, timeout, respuesta ilegible, HTTP 5xx, 408 o 429, código 40 o desconocido.
 * - `consultar`: 23 ya existe (se comprueba con `esMismoDocumento`).
 * - `emitir`: 24 no existe (al consultar): nunca llegó, se envía de nuevo.
 * - `corregir`: 20 o 21, u otro HTTP 4xx: defecto del documento, no se reintenta solo.
 *   Salvo un 21 por el estado del emisor, que pausa la cola (`esEstadoDelEmisor`).
 * - `fuera_de_plazo`: 22; deciden admin y contador.
 * - `pausar_cola`: 10, 11, 12, 50, 51, HTTP 401, 403, 404 o 415: configuración o cuenta.
 */
export type AccionAnteFallo =
  "reintentar" | "consultar" | "emitir" | "corregir" | "fuera_de_plazo" | "pausar_cola";

export function clasificarErrorNubefact(fallo: FalloNubefact): AccionAnteFallo {
  switch (fallo.tipo) {
    case "red":
    case "timeout":
    case "respuesta_invalida":
      // Una respuesta ilegible puede venir de un documento que sí se generó: el reintento
      // recibirá el 23 y se consultará.
      return "reintentar";
    case "http":
      if ([401, 403, 404, 415].includes(fallo.estado)) return "pausar_cola";
      if (fallo.estado >= 500 || fallo.estado === 408 || fallo.estado === 429) {
        return "reintentar";
      }
      return fallo.estado >= 400 ? "corregir" : "reintentar";
    case "nubefact":
      switch (fallo.codigo) {
        case 23:
          return "consultar";
        case 24:
          return "emitir";
        case 21:
          return esEstadoDelEmisor(fallo.detalle) ? "pausar_cola" : "corregir";
        case 20:
          return "corregir";
        case 22:
          return "fuera_de_plazo";
        case 10:
        case 11:
        case 12:
        case 50:
        case 51:
          return "pausar_cola";
        default:
          return "reintentar";
      }
  }
}

export const ESPERA_INICIAL_MS = 30_000;
export const ESPERA_MAXIMA_MS = 1_800_000;
export const INTENTOS_MAXIMOS = 20;

/**
 * Espera antes del intento `intento` (1 = el primer reintento): 30 s que se duplican hasta
 * 30 min. Pasado el intento 20 devuelve null: no se reintenta más y queda pendiente con alerta.
 */
export function esperaReintento(intento: number): number | null {
  if (!Number.isInteger(intento) || intento < 1) {
    throw new ErrorDeNegocio("INTENTO_INVALIDO", `Número de intento inválido: ${String(intento)}.`);
  }
  if (intento > INTENTOS_MAXIMOS) return null;
  // Desde el intento 7 ya se pasa del máximo; se evita calcular potencias grandes.
  return intento > 7
    ? ESPERA_MAXIMA_MS
    : Math.min(ESPERA_INICIAL_MS * 2 ** (intento - 1), ESPERA_MAXIMA_MS);
}

/** Espera entre consultas de una boleta desde la 21, y hasta cuándo se consulta. */
export const ESPERA_RESUMEN_MS = 2 * 3_600_000;
export const TOPE_RESUMEN_MS = 72 * 3_600_000;

/**
 * Espera antes de la consulta `intento` del comprobante o de su baja (casos RB-01 a RB-05,
 * 2026-12-30). Las 20 primeras, como `esperaReintento`. Después, una factura se detiene (null) y
 * una boleta sigue cada 2 h hasta 72 h después de `desde` (la emisión, o el envío de la baja): la
 * última cae justo a las 72 h, con tiempo para resolverla antes del plazo de baja.
 */
export function esperaConsulta(
  doc: { tipoDocumento: TipoComprobanteElectronico; serie: string },
  { intento, desde, ahora }: { intento: number; desde: Date; ahora: Date },
): number | null {
  const espera = esperaReintento(intento);
  if (espera !== null || !vaEnResumenDiario(doc)) return espera;
  const restante = desde.getTime() + TOPE_RESUMEN_MS - ahora.getTime();
  return restante <= 0 ? null : Math.min(ESPERA_RESUMEN_MS, restante);
}

/** Lo nuestro que se compara con la cadena del QR de Nubefact. */
export interface DocumentoAComparar {
  tipoDocumento: TipoComprobanteElectronico;
  serie: string;
  correlativo: number;
  igv: string;
  total: string;
  /** `AAAA-MM-DD`. */
  fechaEmision: string;
  cliente: { tipoDocumento: string; numeroDocumento: string };
}

const MONTO = /^\d+(\.\d+)?$/;

function mismoMonto(texto: string, nuestro: string): boolean {
  return MONTO.test(texto) && comparar(monto(texto), monto(nuestro)) === 0;
}

/** `DD-MM-AAAA` o `AAAA-MM-DD` → `AAAA-MM-DD`; null si no es ninguna. */
function fechaIso(texto: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return texto;
  const m = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(texto);
  return m ? `${m[3] ?? ""}-${m[2] ?? ""}-${m[1] ?? ""}` : null;
}

/**
 * Error 23 «ya existe» (revisión 2026-11-27): si la cadena del QR que devuelve la consulta es
 * nuestro documento. Compara tipo, serie, número, IGV, total, fecha y documento del cliente
 * (salvo VARIOS). Una cadena ausente o ilegible da false: nunca se acepta lo que no se confirma.
 * Campos: RUC | tipo | serie | número | IGV | total | fecha | tipo doc. | número doc. | hash.
 */
export function esMismoDocumento(cadenaQr: string | null, nuestro: DocumentoAComparar): boolean {
  if (cadenaQr === null) return false;
  const campos = cadenaQr.split("|").map((c) => c.trim());
  const [, tipo, serie, numero, igv, total, fecha, tipoCliente, numeroCliente] = campos;
  if (
    tipo === undefined ||
    serie === undefined ||
    numero === undefined ||
    igv === undefined ||
    total === undefined ||
    fecha === undefined ||
    tipoCliente === undefined ||
    numeroCliente === undefined
  ) {
    return false;
  }
  const clienteCoincide =
    nuestro.cliente.tipoDocumento === "0" ||
    (tipoCliente === nuestro.cliente.tipoDocumento &&
      numeroCliente === nuestro.cliente.numeroDocumento.trim());
  return (
    tipo === nuestro.tipoDocumento &&
    serie === nuestro.serie &&
    /^\d+$/.test(numero) &&
    Number.parseInt(numero, 10) === nuestro.correlativo &&
    mismoMonto(igv, nuestro.igv) &&
    mismoMonto(total, nuestro.total) &&
    fechaIso(fecha) === nuestro.fechaEmision &&
    clienteCoincide
  );
}

/** Cuerpo de `generar_anulacion` (comunicación de baja). */
export interface AnulacionNubefact {
  operacion: "generar_anulacion";
  tipo_de_comprobante: 1 | 2 | 3;
  serie: string;
  numero: number;
  motivo: string;
  codigo_unico: "";
}

/** Arma la baja. El motivo va limpio y entre 1 y 100 caracteres (`MOTIVO_BAJA_INVALIDO`). */
export function armarAnulacion(
  documento: { tipoDocumento: TipoComprobanteElectronico; serie: string; correlativo: number },
  motivo: string,
): AnulacionNubefact {
  const limpio = limpiarTexto(motivo, Number.MAX_SAFE_INTEGER);
  const largo = Array.from(limpio).length;
  if (largo === 0 || largo > 100) {
    throw new ErrorDeNegocio(
      "MOTIVO_BAJA_INVALIDO",
      "El motivo de la baja debe tener entre 1 y 100 caracteres.",
    );
  }
  return {
    operacion: "generar_anulacion",
    tipo_de_comprobante: tipoComprobanteNubefact(documento.tipoDocumento),
    serie: documento.serie,
    numero: documento.correlativo,
    motivo: limpio,
    codigo_unico: "",
  };
}

/** Respuesta de `generar_anulacion` y `consultar_anulacion`. */
export interface RespuestaBajaNubefact {
  sunat_ticket_numero: string | null;
  aceptada_por_sunat: boolean;
  sunat_description: string | null;
  sunat_note: string | null;
  sunat_responsecode: string | null;
  sunat_soap_error: string | null;
}

export interface ResultadoBaja {
  /** `aceptada`: el comprobante pasa a `de_baja`. `rechazada`: sigue como estaba. */
  resultado: "aceptada" | "en_proceso" | "rechazada";
  ticket: string | null;
  codigoRespuesta: string | null;
  descripcionRespuesta: string | null;
}

export function interpretarRespuestaBaja(r: RespuestaBajaNubefact): ResultadoBaja {
  const codigoRespuesta = vacioANulo(r.sunat_responsecode);
  const resultado = r.aceptada_por_sunat
    ? "aceptada"
    : esRechazo(codigoNumerico(codigoRespuesta))
      ? "rechazada"
      : "en_proceso";
  return {
    resultado,
    ticket: vacioANulo(r.sunat_ticket_numero),
    codigoRespuesta,
    descripcionRespuesta: descripcion(r.sunat_description, r.sunat_note, r.sunat_soap_error),
  };
}
