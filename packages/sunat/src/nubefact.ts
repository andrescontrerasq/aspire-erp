// Adaptador de Nubefact (docs/modulos/facturacion.md, secciones 3 y 6). Solo transporte:
// arma el JSON, llama por HTTPS con el token, valida la respuesta con Zod y devuelve el fallo
// clasificable. Las reglas (qué se declara, qué estado queda) viven en `@aspire/core`.
//
// Seguridad: la ruta (identifica la cuenta) y el token nunca salen en un mensaje de fallo.
import { randomUUID } from "node:crypto";
import type {
  AnulacionNubefact,
  DocumentoNubefact,
  FalloNubefact,
  IdentificadorNubefact,
  OpcionesLlamada,
  ProveedorComprobantes,
  RespuestaBajaNubefact,
  RespuestaNubefact,
  ResultadoLlamada,
} from "@aspire/core";
import { z } from "zod";

export const TIMEOUT_POR_DEFECTO_MS = 15_000;
const LARGO_MAXIMO_MENSAJE = 500;
/** Una respuesta de Nubefact pesa unos KB; más de 1 MB no es una respuesta válida. */
const LARGO_MAXIMO_RESPUESTA = 1_000_000;

export interface ConfigNubefact {
  /** `NUBEFACT_RUTA`: la URL de la API de la cuenta. */
  ruta: string;
  /** `NUBEFACT_TOKEN`. */
  token: string;
  /** Tope por llamada si la llamada no pide otro. */
  timeoutMs?: number;
  /** Para pruebas; por defecto, el `fetch` global. */
  fetch?: typeof fetch;
}

/** Campos que Nubefact espera como número JSON (en la cabecera y en cada línea). */
const CAMPOS_NUMERICOS = new Set([
  "porcentaje_de_igv",
  "total_gravada",
  "total_exonerada",
  "total_inafecta",
  "total_igv",
  "total_descuento",
  "total_anticipo",
  "total",
  "cantidad",
  "valor_unitario",
  "precio_unitario",
  "descuento",
  "subtotal",
  "igv",
]);

const NUMERO_DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * JSON con los montos como números exactos: `"59.90"` sale `59.90`, sin pasar por `float`
 * (que daría `59.9` o redondearía el valor unitario de 10 decimales). Un campo numérico vacío
 * (`""`) queda como texto vacío, que Nubefact lee como «no aplica».
 */
export function serializarParaNubefact(cuerpo: unknown): string {
  const marca = `@@numero-${randomUUID()}@@`;
  const texto = JSON.stringify(cuerpo, (clave, valor: unknown) => {
    if (!CAMPOS_NUMERICOS.has(clave) || typeof valor !== "string" || valor === "") return valor;
    if (!NUMERO_DECIMAL.test(valor)) {
      throw new Error(`Monto con formato inválido en «${clave}»: «${valor}».`);
    }
    return `${marca}${valor}`;
  });
  return texto.replace(new RegExp(`"${marca}(-?\\d+(?:\\.\\d+)?)"`, "g"), "$1");
}

/** Texto que puede llegar como texto, número, null o no venir. */
const textoONulo = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => (v === null || v === undefined ? null : String(v)));

const esquemaRespuesta = z.object({
  // Obligatorios: sin ellos no se puede comprobar que la respuesta sea de nuestro documento.
  tipo_de_comprobante: z.number(),
  serie: z.string(),
  numero: z.number(),
  aceptada_por_sunat: z.boolean(),
  sunat_description: textoONulo,
  sunat_note: textoONulo,
  sunat_responsecode: textoONulo,
  sunat_soap_error: textoONulo,
  enlace: textoONulo,
  enlace_del_pdf: textoONulo,
  enlace_del_xml: textoONulo,
  enlace_del_cdr: textoONulo,
  cadena_para_codigo_qr: textoONulo,
  codigo_hash: textoONulo,
});

const esquemaBaja = z.object({
  numero: z.number(),
  sunat_ticket_numero: textoONulo,
  aceptada_por_sunat: z.boolean(),
  sunat_description: textoONulo,
  sunat_note: textoONulo,
  sunat_responsecode: textoONulo,
  sunat_soap_error: textoONulo,
});

const esquemaError = z.object({
  errors: z.unknown(),
  codigo: z.union([z.number().int(), z.string().regex(/^\d+$/).transform(Number)]),
});

function esLocal(url: URL): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

function validarConfig(config: ConfigNubefact): URL {
  let url: URL;
  try {
    url = new URL(config.ruta);
  } catch {
    throw new Error("La ruta de Nubefact (NUBEFACT_RUTA) no es una URL válida.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && esLocal(url))) {
    throw new Error("La ruta de Nubefact debe usar https (http solo para un servidor local).");
  }
  if (config.token.trim() === "") {
    throw new Error("Falta el token de Nubefact (NUBEFACT_TOKEN).");
  }
  return url;
}

export function crearProveedorNubefact(config: ConfigNubefact): ProveedorComprobantes {
  const url = validarConfig(config);
  const token = config.token.trim();
  const llamarFetch = config.fetch ?? fetch;
  const timeoutPorDefecto = config.timeoutMs ?? TIMEOUT_POR_DEFECTO_MS;

  /** Quita el token y la ruta de cualquier texto que vaya a un mensaje, y lo acorta. */
  function sanear(texto: string): string {
    // La ruta tal como se configuró y normalizada, y cada tramo largo de su camino (el
    // identificador de la cuenta), por si Nubefact los repite de otra forma.
    const secretos = [
      token,
      config.ruta.trim(),
      url.href,
      ...url.pathname.split("/").filter((tramo) => tramo.length >= 8),
    ];
    let limpio = texto;
    for (const secreto of secretos) limpio = limpio.split(secreto).join("[oculto]");
    return limpio.length > LARGO_MAXIMO_MENSAJE
      ? `${limpio.slice(0, LARGO_MAXIMO_MENSAJE - 1)}…`
      : limpio;
  }

  function fallo<T>(f: FalloNubefact, mensaje: string): ResultadoLlamada<T> {
    return { ok: false, fallo: f, mensaje: sanear(mensaje) };
  }

  async function llamar<T>(
    cuerpo: string,
    leer: (datos: unknown) => ResultadoLlamada<T>,
    opciones: OpcionesLlamada | undefined,
  ): Promise<ResultadoLlamada<T>> {
    const timeoutMs = opciones?.timeoutMs ?? timeoutPorDefecto;
    let estado: number;
    let texto: string;
    try {
      const res = await llamarFetch(url, {
        method: "POST",
        headers: {
          Authorization: token,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: cuerpo,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      estado = res.status;
      texto = await res.text();
      if (texto.length > LARGO_MAXIMO_RESPUESTA) {
        return fallo(
          { tipo: "respuesta_invalida" },
          "La respuesta de Nubefact es demasiado grande.",
        );
      }
    } catch (error) {
      const nombre = error instanceof Error ? error.name : "Error";
      if (nombre === "TimeoutError" || nombre === "AbortError") {
        return fallo({ tipo: "timeout" }, `Nubefact no respondió en ${String(timeoutMs)} ms.`);
      }
      // Solo el código del sistema (ECONNREFUSED, ENOTFOUND…): el mensaje completo trae la URL.
      const causa =
        error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
      const codigo = typeof causa?.code === "string" ? ` (${causa.code})` : "";
      return fallo({ tipo: "red" }, `No se pudo conectar con Nubefact: ${nombre}${codigo}.`);
    }

    let datos: unknown;
    try {
      datos = JSON.parse(texto);
    } catch {
      if (estado < 200 || estado >= 300) {
        return fallo({ tipo: "http", estado }, `Nubefact respondió HTTP ${String(estado)}.`);
      }
      return fallo({ tipo: "respuesta_invalida" }, "Nubefact respondió algo que no es JSON.");
    }

    const error = esquemaError.safeParse(datos);
    if (error.success) {
      const detalle = typeof error.data.errors === "string" ? error.data.errors : "sin detalle";
      return fallo(
        // Solo el 21 lleva el texto: con él `core` distingue un problema de la cuenta.
        error.data.codigo === 21 && typeof error.data.errors === "string"
          ? { tipo: "nubefact", codigo: error.data.codigo, detalle: sanear(error.data.errors) }
          : { tipo: "nubefact", codigo: error.data.codigo },
        `Nubefact ${String(error.data.codigo)}: ${detalle}`,
      );
    }
    if (estado < 200 || estado >= 300) {
      return fallo({ tipo: "http", estado }, `Nubefact respondió HTTP ${String(estado)}.`);
    }
    return leer(datos);
  }

  /** Lee la respuesta y comprueba que sea del documento pedido. */
  function leerComprobante(id: IdentificadorNubefact) {
    return (datos: unknown): ResultadoLlamada<RespuestaNubefact> => {
      const r = esquemaRespuesta.safeParse(datos);
      if (!r.success) {
        const campos = r.error.issues.map((i) => i.path.join(".")).join(", ");
        return fallo(
          { tipo: "respuesta_invalida" },
          `Respuesta de Nubefact incompleta: ${campos}.`,
        );
      }
      const { tipo_de_comprobante, serie, numero, ...respuesta } = r.data;
      if (
        (tipo_de_comprobante !== undefined && tipo_de_comprobante !== id.tipo_de_comprobante) ||
        (serie !== undefined && serie !== id.serie) ||
        (numero !== undefined && numero !== id.numero)
      ) {
        return fallo(
          { tipo: "respuesta_invalida" },
          `Nubefact respondió por otro documento (${serie ?? "?"}-${String(numero ?? "?")}).`,
        );
      }
      return { ok: true, respuesta };
    };
  }

  function leerBaja(id: IdentificadorNubefact) {
    return (datos: unknown): ResultadoLlamada<RespuestaBajaNubefact> => {
      const r = esquemaBaja.safeParse(datos);
      if (!r.success) {
        const campos = r.error.issues.map((i) => i.path.join(".")).join(", ");
        return fallo({ tipo: "respuesta_invalida" }, `Respuesta de baja incompleta: ${campos}.`);
      }
      const { numero, ...respuesta } = r.data;
      if (numero !== undefined && numero !== id.numero) {
        return fallo(
          { tipo: "respuesta_invalida" },
          `Nubefact respondió la baja de otro número (${String(numero)}).`,
        );
      }
      return { ok: true, respuesta };
    };
  }

  function identificador(d: IdentificadorNubefact): IdentificadorNubefact {
    return { tipo_de_comprobante: d.tipo_de_comprobante, serie: d.serie, numero: d.numero };
  }

  return {
    async emitir(documento: DocumentoNubefact, opciones?: OpcionesLlamada) {
      const cuerpo = serializarParaNubefact(documento);
      return await llamar(cuerpo, leerComprobante(identificador(documento)), opciones);
    },
    async consultar(id: IdentificadorNubefact, opciones?: OpcionesLlamada) {
      const cuerpo = serializarParaNubefact({
        operacion: "consultar_comprobante",
        ...identificador(id),
      });
      return await llamar(cuerpo, leerComprobante(id), opciones);
    },
    async anular(anulacion: AnulacionNubefact, opciones?: OpcionesLlamada) {
      return await llamar(
        serializarParaNubefact(anulacion),
        leerBaja(identificador(anulacion)),
        opciones,
      );
    },
    async consultarAnulacion(id: IdentificadorNubefact, opciones?: OpcionesLlamada) {
      const cuerpo = serializarParaNubefact({
        operacion: "consultar_anulacion",
        ...identificador(id),
      });
      return await llamar(cuerpo, leerBaja(id), opciones);
    },
  };
}

export interface ConfigEntornoNubefact {
  ruta: string;
  token: string;
  modo: "demo" | "produccion";
}

/**
 * Lee `NUBEFACT_RUTA`, `NUBEFACT_TOKEN` y `NUBEFACT_MODO`. El modo `produccion` solo vale con
 * `NODE_ENV=production`: así un equipo de desarrollo no emite comprobantes reales por error.
 * Los mensajes nombran la variable, nunca su valor.
 */
export function configDesdeEntorno(
  env: Readonly<Record<string, string | undefined>>,
): ConfigEntornoNubefact {
  const ruta = env.NUBEFACT_RUTA?.trim() ?? "";
  const token = env.NUBEFACT_TOKEN?.trim() ?? "";
  const modo = env.NUBEFACT_MODO?.trim() ?? "";
  if (ruta === "") throw new Error("Falta la variable de entorno NUBEFACT_RUTA.");
  if (token === "") throw new Error("Falta la variable de entorno NUBEFACT_TOKEN.");
  if (modo !== "demo" && modo !== "produccion") {
    throw new Error('NUBEFACT_MODO debe ser "demo" o "produccion".');
  }
  if (modo === "produccion" && env.NODE_ENV !== "production") {
    throw new Error(
      "NUBEFACT_MODO=produccion solo se permite con NODE_ENV=production (emitiría comprobantes reales).",
    );
  }
  return { ruta, token, modo };
}
