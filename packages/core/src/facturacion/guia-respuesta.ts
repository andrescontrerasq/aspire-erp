// Qué significa cada respuesta de Nubefact sobre una guía y qué sigue (docs/modulos/facturacion.md,
// 13.8). Funciones puras. Son dos pasos: `generar_guia` casi siempre deja la guía `enviado` y el
// resultado llega con `consultar_guia`. Los códigos se leen igual que los de los comprobantes.
import { esFechaValida } from "./documento";
import { masDias } from "./guia";
import { esGuiaViva, permiteEnviar, puedePasarA, type EstadoGuia } from "./guia-envio";
import type { ResultadoLlamada } from "./proveedor";
import {
  clasificarErrorNubefact,
  esperaReintento,
  INTENTOS_MAXIMOS,
  interpretarRespuestaEmision,
  rechazoPorLaCuenta,
  type FalloNubefact,
  type RespuestaNubefact,
  type ResultadoEmision,
} from "./respuesta";

/** Respuesta de `generar_guia` y `consultar_guia` (ya validada por el adaptador). */
export interface RespuestaGuiaNubefact extends Omit<RespuestaNubefact, "codigo_hash"> {
  tipo_de_comprobante: number;
  serie: string;
  numero: number;
}

export type ResultadoGuia = ResultadoLlamada<RespuestaGuiaNubefact>;

/** Compatible con `SiguientePaso` de los comprobantes: lo ejecuta `accionDelWorker`. */
export type SiguientePasoGuia =
  | { tipo: "nada" }
  | { tipo: "reintentar" | "consultar"; esperaMs: number }
  | {
      tipo: "detenido";
      motivo:
        "corregir" | "fuera_de_plazo" | "pausar_cola" | "intentos_agotados" | "correlativo_usado";
    };

export interface PasoGuia {
  /** El estado en que queda la guía. */
  estado: EstadoGuia;
  siguiente: SiguientePasoGuia;
  /** Lo que se guarda de la respuesta; `null` si no hubo una válida. */
  datos: Omit<ResultadoEmision, "estado" | "hash"> | null;
  fallo: FalloNubefact | null;
  /** La guía sustituida también fue aceptada: avisar que hay dos para la transferencia (GR-47). */
  dosGuias: boolean;
}

export const CONSULTAS_GUIA_MAXIMAS = 60;
/** Consultas a los 5, 10, 20 y 40 s; después, cada 60 s. */
const PRIMERAS_ESPERAS_MS = [5_000, 5_000, 10_000, 20_000] as const;
const ESPERA_CONSULTA_MS = 60_000;

/** Espera antes de la siguiente consulta; `null` cuando ya se hicieron las 60. */
export function esperaConsultaGuia(consultasHechas: number): number | null {
  if (consultasHechas >= CONSULTAS_GUIA_MAXIMAS) return null;
  return PRIMERAS_ESPERAS_MS[consultasHechas] ?? ESPERA_CONSULTA_MS;
}

/** Nubefact acepta la emisión hasta 1 día después. Se revisa antes de cada intento. */
export function guiaFueraDePlazo(fechaEmision: string, hoy: string): boolean {
  return !esFechaValida(fechaEmision) || hoy > masDias(fechaEmision, 1);
}

/**
 * Si un intento de emisión pudo dejar la guía registrada en Nubefact: respondió bien o no se sabe
 * (red, timeout, HTTP 5xx, código 40…). Decide si un 23 es nuestro (GR-28, GR-29) y si se puede
 * descartar (GR-35).
 */
export function pudoLlegar(resultado: ResultadoGuia): boolean {
  if (resultado.ok) return true;
  const { fallo } = resultado;
  if (fallo.tipo === "http" && fallo.estado === 429) return false;
  return clasificarErrorNubefact(fallo) === "reintentar";
}

const detenido = (
  motivo: Extract<SiguientePasoGuia, { tipo: "detenido" }>["motivo"],
): SiguientePasoGuia => ({ tipo: "detenido", motivo });

function consultarDespues(consultasHechas: number): SiguientePasoGuia {
  const esperaMs = esperaConsultaGuia(consultasHechas);
  return esperaMs === null ? detenido("intentos_agotados") : { tipo: "consultar", esperaMs };
}

function reintentarEmision(intento: number): SiguientePasoGuia {
  const esperaMs = intento >= INTENTOS_MAXIMOS ? null : esperaReintento(intento);
  return esperaMs === null ? detenido("intentos_agotados") : { tipo: "reintentar", esperaMs };
}

/** Una respuesta de otra guía no se toma en cuenta (GR-34). */
function comprobarNumero(
  resultado: ResultadoGuia,
  nuestra: { serie: string; correlativo: number },
): ResultadoGuia {
  if (!resultado.ok) return resultado;
  const r = resultado.respuesta;
  if (
    r.tipo_de_comprobante === 7 &&
    r.serie === nuestra.serie &&
    r.numero === nuestra.correlativo
  ) {
    return resultado;
  }
  return {
    ok: false,
    fallo: { tipo: "respuesta_invalida" },
    mensaje: "La respuesta es de otra guía.",
  };
}

/** SUNAT 1033: ese número se registró antes con otros datos. Llega como código o en el texto. */
function esNumeroUsado(r: RespuestaGuiaNubefact): boolean {
  return (
    r.sunat_responsecode?.trim() === "1033" ||
    [r.sunat_description, r.sunat_note, r.sunat_soap_error].some((t) => /^\s*1033\b/.test(t ?? ""))
  );
}

function aplicarRespuesta(
  estadoActual: EstadoGuia,
  r: RespuestaGuiaNubefact,
  consultasHechas: number,
): PasoGuia {
  const { estado: segunSunat, ...resto } = interpretarRespuestaEmision({ ...r, codigo_hash: null });
  const datos: PasoGuia["datos"] = {
    codigoRespuesta: resto.codigoRespuesta,
    descripcionRespuesta: resto.descripcionRespuesta,
    cadenaQr: resto.cadenaQr,
    enlaces: resto.enlaces,
  };
  const numeroUsado = esNumeroUsado(r);
  const leido = numeroUsado ? "enviado" : segunSunat;
  // Un estado final, o la sustituida, no cambia por una respuesta tardía.
  const estado = puedePasarA(estadoActual, leido) ? leido : estadoActual;

  let siguiente: SiguientePasoGuia = { tipo: "nada" };
  if (estadoActual === "sustituida" || esGuiaViva(estado)) {
    if (numeroUsado && !permiteEnviar(estado)) siguiente = detenido("correlativo_usado");
    else if (leido === "enviado" && !permiteEnviar(estado)) {
      siguiente = consultarDespues(consultasHechas);
    }
  }
  if (rechazoPorLaCuenta(leido, resto.codigoRespuesta)) siguiente = detenido("pausar_cola");

  return {
    estado,
    siguiente,
    datos,
    fallo: null,
    dosGuias: estadoActual === "sustituida" && permiteEnviar(leido),
  };
}

/** Lo que sigue tras llamar a `generar_guia` con una guía `pendiente`. */
export function resolverEmisionGuia(
  contexto: {
    serie: string;
    correlativo: number;
    /** Número de este intento de emisión: 1 el primero. */
    intento: number;
    /** Si algún intento anterior de esta guía pudo llegar (`pudoLlegar`). */
    algunIntentoPudoLlegar: boolean;
    consultasHechas: number;
  },
  resultado: ResultadoGuia,
): PasoGuia {
  const r = comprobarNumero(resultado, contexto);
  if (r.ok) return aplicarRespuesta("pendiente", r.respuesta, contexto.consultasHechas);

  const accion = clasificarErrorNubefact(r.fallo);
  let siguiente: SiguientePasoGuia;
  if (accion === "consultar") {
    // 23 «ya existe»: es la nuestra solo si un intento anterior pudo llegar.
    siguiente = contexto.algunIntentoPudoLlegar
      ? { tipo: "consultar", esperaMs: 0 }
      : detenido("correlativo_usado");
  } else if (accion === "reintentar" || accion === "emitir") {
    siguiente = reintentarEmision(contexto.intento);
  } else {
    siguiente = detenido(accion);
  }
  return { estado: "pendiente", siguiente, datos: null, fallo: r.fallo, dosGuias: false };
}

/** Lo que sigue tras llamar a `consultar_guia`. */
export function resolverConsultaGuia(
  contexto: {
    serie: string;
    correlativo: number;
    estado: EstadoGuia;
    /** Consultas hechas, contando esta. */
    consultasHechas: number;
    emisionesHechas: number;
  },
  resultado: ResultadoGuia,
): PasoGuia {
  const { estado, consultasHechas } = contexto;
  const r = comprobarNumero(resultado, contexto);
  if (r.ok) return aplicarRespuesta(estado, r.respuesta, consultasHechas);

  const paso = (siguiente: SiguientePasoGuia, nuevo: EstadoGuia = estado): PasoGuia => ({
    estado: nuevo,
    siguiente,
    datos: null,
    fallo: r.fallo,
    dosGuias: false,
  });
  const accion = clasificarErrorNubefact(r.fallo);
  const porResponder = estado === "pendiente" || estado === "enviado";
  if (accion === "emitir") {
    // 24: nunca llegó. Se emite otra vez con el mismo número (GR-30), salvo que ya no haga falta.
    if (!porResponder) return paso({ tipo: "nada" });
    return paso(
      contexto.emisionesHechas >= INTENTOS_MAXIMOS
        ? detenido("intentos_agotados")
        : { tipo: "reintentar", esperaMs: 0 },
      "pendiente",
    );
  }
  // Un problema de la cuenta pausa la cola siempre; lo demás no importa en una guía ya cerrada.
  if (accion === "pausar_cola") return paso(detenido(accion));
  if (!porResponder && estado !== "sustituida") return paso({ tipo: "nada" });
  return paso(
    accion === "reintentar" || accion === "consultar"
      ? consultarDespues(consultasHechas)
      : detenido(accion),
  );
}
