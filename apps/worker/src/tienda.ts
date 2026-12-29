// Publicador de eventos hacia la tienda virtual (docs/modulos/tienda.md, secciones 4.3 a 4.5;
// entrega W1b3b). Toma lotes del `outbox`, los firma y los envía a `POST /api/eventos` de la
// tienda; con lo que ella contesta, deja cada evento enviado, para reintentar o fallido.
//
// - La spec manda: si la tienda no contesta o falla (5xx), se reintenta con espera creciente hasta
//   24 h; un evento que no pasa su esquema (`rechazado`, o 422 del lote) no se reintenta.
// - El POS nunca espera a la web: esto corre en el worker, aparte de las ventas.
// - Nada sensible en el registro: ni el secreto, ni la firma, ni la URL, ni el cuerpo de los
//   eventos o de las respuestas. Solo ids, tipos y conteos.
import {
  CABECERA_FIRMA,
  MAX_EVENTOS_POR_LOTE,
  firmarCuerpo,
  respuestaEventos,
  solicitudEventos,
} from "@aspire/contratos";
import type { EventoParaEnviar } from "@aspire/core";
import { leerSiNo } from "./entorno";

export interface ConfigTienda {
  url: string;
  secreto: string;
  intervaloMs: number;
  timeoutMs: number;
}

const LARGO_MINIMO_SECRETO = 16;
const HOSTS_LOCALES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function enteroEnRango(
  env: Readonly<Record<string, string | undefined>>,
  variable: string,
  porDefecto: number,
  minimo: number,
  maximo: number,
): number {
  const valor = env[variable]?.trim();
  if (valor === undefined || valor === "") return porDefecto;
  const numero = /^\d+$/.test(valor) ? Number(valor) : Number.NaN;
  if (!Number.isInteger(numero) || numero < minimo || numero > maximo) {
    throw new Error(`${variable} debe ser un entero de ${String(minimo)} a ${String(maximo)}.`);
  }
  return numero;
}

/**
 * Lee la configuración del publicador. Sin `TIENDA_EVENTOS_URL` devuelve `null`: la tienda no está
 * conectada y los eventos quedan pendientes. Con URL, el secreto es obligatorio. Los mensajes de
 * error nombran la variable y nunca repiten su valor.
 */
export function leerConfigTienda(
  env: Readonly<Record<string, string | undefined>>,
): ConfigTienda | null {
  const url = env.TIENDA_EVENTOS_URL?.trim();
  if (!url) return null;

  let analizada: URL;
  try {
    analizada = new URL(url);
  } catch {
    throw new Error("TIENDA_EVENTOS_URL no es una URL válida.");
  }
  if (analizada.username !== "" || analizada.password !== "") {
    throw new Error("TIENDA_EVENTOS_URL no debe llevar usuario ni clave.");
  }
  const esLocal =
    HOSTS_LOCALES.has(analizada.hostname) || analizada.hostname.endsWith(".localhost");
  const permitida =
    analizada.protocol === "https:" ||
    (analizada.protocol === "http:" && esLocal && env.NODE_ENV !== "production");
  if (!permitida) {
    throw new Error(
      "TIENDA_EVENTOS_URL debe ser https (http solo hacia localhost y fuera de producción).",
    );
  }

  const secreto = env.TIENDA_SECRETO_FIRMA?.trim() ?? "";
  if (secreto.length < LARGO_MINIMO_SECRETO) {
    throw new Error(
      `TIENDA_SECRETO_FIRMA falta o tiene menos de ${String(LARGO_MINIMO_SECRETO)} caracteres.`,
    );
  }

  return {
    url,
    secreto,
    intervaloMs: enteroEnRango(env, "TIENDA_INTERVALO_SEGUNDOS", 5, 1, 60) * 1000,
    timeoutMs: enteroEnRango(env, "TIENDA_TIMEOUT_SEGUNDOS", 10, 1, 30) * 1000,
  };
}

const ACEPTA_PEDIDO_ANONIMIZADO = "TIENDA_ACEPTA_PEDIDO_ANONIMIZADO";

/**
 * Los tipos de evento que no se envían todavía (docs/modulos/clientes.md, 14.8). Una tienda sin el
 * contrato nuevo rechazaría `pedido_anonimizado`: por defecto se retiene, pendiente en el `outbox`.
 */
export function leerTiposRetenidos(env: Readonly<Record<string, string | undefined>>): string[] {
  return leerSiNo(env, ACEPTA_PEDIDO_ANONIMIZADO) ? [] : ["pedido_anonimizado"];
}

/** Lo que usa el publicador; así se prueba sin base ni red. */
export interface DependenciasTienda {
  config: ConfigTienda;
  tomar: (entrada: { limite: number; ahora: Date }) => Promise<EventoParaEnviar[]>;
  marcarEnviado: (id: string) => Promise<void>;
  registrarFallo: (entrada: {
    id: string;
    estadoHttp: number | null;
    error: string;
    ahora: Date;
  }) => Promise<"reintentar" | "fallido">;
  /** Para pruebas; por defecto, el `fetch` global. */
  fetch?: typeof fetch;
  ahora?: () => Date;
  registro?: (linea: string) => void;
  /** Eventos por lote (hasta 100). */
  limiteLote?: number;
}

export interface ResultadoLote {
  tomados: number;
  enviados: number;
  reintentos: number;
  fallidos: number;
}

const SIN_RESULTADO: ResultadoLote = { tomados: 0, enviados: 0, reintentos: 0, fallidos: 0 };

function esTiempoAgotado(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** Toma un lote, lo firma, lo envía y registra qué pasó con cada evento. */
export async function enviarLote(deps: DependenciasTienda): Promise<ResultadoLote> {
  const ahora = deps.ahora?.() ?? new Date();
  const registro = deps.registro ?? (() => undefined);
  const limite = Math.min(deps.limiteLote ?? MAX_EVENTOS_POR_LOTE, MAX_EVENTOS_POR_LOTE);

  const lote = await deps.tomar({ limite, ahora });
  if (lote.length === 0) return SIN_RESULTADO;

  const resultado: ResultadoLote = {
    tomados: lote.length,
    enviados: 0,
    reintentos: 0,
    fallidos: 0,
  };

  const enviado = async (evento: EventoParaEnviar) => {
    await deps.marcarEnviado(evento.id);
    resultado.enviados += 1;
  };
  const fallo = async (evento: EventoParaEnviar, estadoHttp: number | null, error: string) => {
    const veredicto = await deps.registrarFallo({
      id: evento.id,
      estadoHttp,
      error: error.slice(0, 200),
      ahora,
    });
    if (veredicto === "fallido") {
      resultado.fallidos += 1;
      registro(
        `[alerta] evento ${evento.id} (${evento.evento.tipo}) quedó fallido: la reconciliación nocturna lo corrige.`,
      );
    } else {
      resultado.reintentos += 1;
    }
  };
  const fallarTodos = async (estadoHttp: number | null, error: string) => {
    for (const evento of lote) await fallo(evento, estadoHttp, error);
  };

  const cuerpo = JSON.stringify(solicitudEventos.parse({ eventos: lote.map((e) => e.evento) }));
  const firma = firmarCuerpo({
    secreto: deps.config.secreto,
    cuerpo,
    segundos: Math.floor(ahora.getTime() / 1000),
  });

  let respuesta: Response;
  try {
    respuesta = await (deps.fetch ?? fetch)(deps.config.url, {
      method: "POST",
      headers: { "content-type": "application/json", [CABECERA_FIRMA]: firma },
      body: cuerpo,
      // Una redirección podría llevar los eventos a otro servidor: se trata como fallo.
      redirect: "error",
      signal: AbortSignal.timeout(deps.config.timeoutMs),
    });
  } catch (error) {
    await fallarTodos(
      null,
      esTiempoAgotado(error)
        ? "La tienda no contestó a tiempo."
        : "No se pudo conectar con la tienda.",
    );
    registro(`[worker] tienda: ${resumen(resultado)}`);
    return resultado;
  }

  if (respuesta.status < 200 || respuesta.status >= 300) {
    // El cuerpo no se lee ni se guarda: solo importa el estado.
    await respuesta.body?.cancel().catch(() => undefined);
    await fallarTodos(respuesta.status, `La tienda respondió ${String(respuesta.status)}.`);
    registro(`[worker] tienda: ${resumen(resultado)} (estado ${String(respuesta.status)})`);
    return resultado;
  }

  let contestado: ReturnType<typeof respuestaEventos.safeParse>;
  try {
    contestado = respuestaEventos.safeParse(JSON.parse(await respuesta.text()));
  } catch {
    contestado = respuestaEventos.safeParse(undefined);
  }
  if (!contestado.success) {
    await fallarTodos(null, "La respuesta de la tienda no es válida.");
    registro(`[worker] tienda: ${resumen(resultado)}`);
    return resultado;
  }

  const porId = new Map(contestado.data.resultados.map((r) => [r.id, r]));
  for (const evento of lote) {
    const r = porId.get(evento.id);
    if (!r) {
      await fallo(evento, null, "La tienda no devolvió resultado para este evento.");
    } else if (r.resultado === "rechazado") {
      await fallo(evento, 422, r.motivo ?? "Rechazado por la tienda.");
    } else {
      await enviado(evento);
    }
  }
  registro(`[worker] tienda: ${resumen(resultado)}`);
  return resultado;
}

function resumen(r: ResultadoLote): string {
  return `${String(r.enviados)} enviados, ${String(r.reintentos)} por reintentar, ${String(r.fallidos)} fallidos de ${String(r.tomados)}.`;
}

/**
 * Envía lotes seguidos mientras vengan llenos (hay atraso) y hasta `maxLotes`, para que un cambio
 * masivo no acapare el worker. Se detiene si la tienda no contesta: espera a la próxima tanda.
 */
export async function publicarPendientes(
  deps: DependenciasTienda,
  opciones: { maxLotes: number },
): Promise<ResultadoLote> {
  const limite = Math.min(deps.limiteLote ?? MAX_EVENTOS_POR_LOTE, MAX_EVENTOS_POR_LOTE);
  const total: ResultadoLote = { ...SIN_RESULTADO };
  for (let i = 0; i < opciones.maxLotes; i++) {
    const r = await enviarLote(deps);
    total.tomados += r.tomados;
    total.enviados += r.enviados;
    total.reintentos += r.reintentos;
    total.fallidos += r.fallidos;
    if (r.tomados < limite || r.reintentos > 0) break;
  }
  return total;
}

const MAX_LOTES_POR_TANDA = 10;
const UN_DIA_MS = 24 * 3600_000;

/** Revisa el `outbox` cada `intervaloMs`. Devuelve una función que lo detiene. */
export function iniciarPublicador(deps: DependenciasTienda): () => void {
  const registro = deps.registro ?? (() => undefined);
  let detenido = false;
  let temporizador: NodeJS.Timeout | undefined;

  const tanda = async () => {
    try {
      await publicarPendientes(deps, { maxLotes: MAX_LOTES_POR_TANDA });
    } catch (error) {
      // Solo el tipo del error: el mensaje de la base podría traer valores de la consulta.
      registro(
        `[worker] tienda: error inesperado (${error instanceof Error ? error.name : "desconocido"}); se reintenta en la próxima tanda.`,
      );
    }
    if (!detenido) temporizador = setTimeout(() => void tanda(), deps.config.intervaloMs);
  };
  temporizador = setTimeout(() => void tanda(), 0);

  return () => {
    detenido = true;
    clearTimeout(temporizador);
  };
}

/** Corre al arrancar y después una vez al día; un error solo deja su tipo en el registro. */
function cadaDia(
  tarea: () => Promise<number>,
  registro: (linea: string) => void,
  textos: { hay: (n: number) => string; error: string },
): () => void {
  const correr = () => {
    tarea().then(
      (n) => {
        if (n > 0) registro(`[worker] tienda: ${textos.hay(n)}`);
      },
      (error: unknown) => {
        registro(
          `[worker] tienda: ${textos.error} (${error instanceof Error ? error.name : "desconocido"}).`,
        );
      },
    );
  };
  correr();
  const intervalo = setInterval(correr, UN_DIA_MS);
  intervalo.unref();
  return () => clearInterval(intervalo);
}

/** Depura lo enviado con más de 30 días: al arrancar y después una vez al día. */
export function iniciarDepuracion(
  depurar: () => Promise<number>,
  registro: (linea: string) => void,
): () => void {
  return cadaDia(depurar, registro, {
    hay: (n) => `${String(n)} evento(s) viejo(s) depurado(s).`,
    error: "no se pudo depurar",
  });
}

/** Cuántos eventos siguen retenidos, para que quien despliega sepa que faltan por salir. */
export function iniciarAvisoRetenidos(
  contar: () => Promise<number>,
  registro: (linea: string) => void,
): () => void {
  return cadaDia(contar, registro, {
    hay: (n) =>
      `${String(n)} evento(s) «pedido_anonimizado» retenido(s); salen con ${ACEPTA_PEDIDO_ANONIMIZADO}=si.`,
    error: "no se pudo contar lo retenido",
  });
}
