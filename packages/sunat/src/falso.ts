// Doble de Nubefact en memoria para pruebas de integración y e2e (docs/modulos/facturacion.md,
// sección 9). Se porta como Nubefact en lo que importa al ERP: recuerda lo emitido (un repetido
// devuelve el 23), consulta lo que tiene (si no, el 24), responde las bajas con un ticket y se le
// pueden programar fallos. Nunca llama a la red.
import type {
  AnulacionNubefact,
  DocumentoNubefact,
  FalloNubefact,
  GuiaNubefact,
  IdentificadorNubefact,
  ProveedorComprobantes,
  ProveedorGuias,
  RespuestaBajaNubefact,
  RespuestaGuiaNubefact,
  RespuestaNubefact,
  ResultadoGuia,
  ResultadoLlamada,
} from "@aspire/core";

/** Cómo responde SUNAT a lo que se emite: aceptado, sin respuesta aún (boleta) o rechazado. */
export type RespuestaSimulada = "aceptado" | "enviado" | "rechazado";

export interface LlamadaRegistrada {
  operacion: "emitir" | "consultar" | "anular" | "consultarAnulacion";
  id: IdentificadorNubefact;
}

export interface ProveedorFalso {
  proveedor: ProveedorComprobantes;
  /** Lo que «Nubefact» tiene guardado, por `tipo-serie-numero`. */
  emitidos: ReadonlyMap<string, DocumentoNubefact>;
  llamadas: readonly LlamadaRegistrada[];
  /** Las próximas `veces` llamadas (de cualquier operación) fallan así. */
  fallarProximas: (fallo: FalloNubefact, veces?: number) => void;
  /** Cambia la respuesta de SUNAT a lo que se emita desde ahora. */
  responderComo: (respuesta: RespuestaSimulada) => void;
}

const RUC_EMISOR = "20000000001";
const TIPO_SUNAT = { 1: "01", 2: "03", 3: "07" } as const;

function clave(id: IdentificadorNubefact): string {
  return `${String(id.tipo_de_comprobante)}-${id.serie}-${String(id.numero)}`;
}

function respuestaDe(
  doc: DocumentoNubefact,
  simulada: RespuestaSimulada,
  anulado: boolean,
): RespuestaNubefact {
  const nombre = `${doc.serie}-${String(doc.numero)}`;
  const hash = `falso-${clave(doc)}`;
  const qr = [
    RUC_EMISOR,
    TIPO_SUNAT[doc.tipo_de_comprobante],
    doc.serie,
    String(doc.numero).padStart(8, "0"),
    doc.total_igv,
    doc.total,
    doc.fecha_de_emision,
    doc.cliente_tipo_de_documento,
    doc.cliente_numero_de_documento,
    hash,
    "",
  ].join(" | ");
  const base = {
    sunat_note: null,
    sunat_soap_error: "",
    enlace: `https://falso.nubefact.local/cpe/${hash}`,
    enlace_del_pdf: `https://falso.nubefact.local/cpe/${hash}.pdf`,
    enlace_del_xml: `https://falso.nubefact.local/cpe/${hash}.xml`,
    enlace_del_cdr: simulada === "aceptado" ? `https://falso.nubefact.local/cpe/${hash}.cdr` : "",
    cadena_para_codigo_qr: qr,
    codigo_hash: hash,
  };
  if (simulada === "rechazado") {
    return {
      ...base,
      aceptada_por_sunat: false,
      sunat_responsecode: "2017",
      sunat_description: `El comprobante ${nombre} fue rechazado (simulado).`,
    };
  }
  if (simulada === "enviado" && !anulado) {
    return {
      ...base,
      aceptada_por_sunat: false,
      sunat_responsecode: null,
      sunat_description: null,
    };
  }
  return {
    ...base,
    aceptada_por_sunat: true,
    sunat_responsecode: "0",
    sunat_description: `El comprobante ${nombre} ha sido aceptado (simulado).`,
  };
}

function negarseEnProduccion(): void {
  if (process.env.NODE_ENV === "production" && process.env.ASPIRE_PERMITIR_FALSO !== "1") {
    // Las e2e corren contra el build de producción (ADR 0014) y lo habilitan a propósito.
    throw new Error("El proveedor falso de Nubefact no se usa en producción.");
  }
}

export function crearProveedorFalso(
  opciones: { respuesta?: RespuestaSimulada } = {},
): ProveedorFalso {
  negarseEnProduccion();
  const emitidos = new Map<string, DocumentoNubefact>();
  const respuestas = new Map<string, RespuestaSimulada>();
  const bajas = new Map<string, { ticket: string; consultada: boolean }>();
  const llamadas: LlamadaRegistrada[] = [];
  const fallos: FalloNubefact[] = [];
  let simulada: RespuestaSimulada = opciones.respuesta ?? "aceptado";
  let ticket = 1_000_000;

  function registrar<T>(
    operacion: LlamadaRegistrada["operacion"],
    id: IdentificadorNubefact,
  ): ResultadoLlamada<T> | null {
    llamadas.push({
      operacion,
      id: { tipo_de_comprobante: id.tipo_de_comprobante, serie: id.serie, numero: id.numero },
    });
    const fallo = fallos.shift();
    return fallo ? { ok: false, fallo, mensaje: `Fallo simulado: ${fallo.tipo}.` } : null;
  }

  function errorNubefact<T>(codigo: number, mensaje: string): ResultadoLlamada<T> {
    return {
      ok: false,
      fallo: { tipo: "nubefact", codigo },
      mensaje: `Nubefact ${String(codigo)}: ${mensaje}`,
    };
  }

  const proveedor: ProveedorComprobantes = {
    emitir(documento) {
      const programado = registrar<RespuestaNubefact>("emitir", documento);
      if (programado) return Promise.resolve(programado);
      const k = clave(documento);
      if (emitidos.has(k)) {
        return Promise.resolve(errorNubefact(23, "Este documento ya existe en NubeFacT"));
      }
      // Copia: si quien llama cambia su objeto después, «Nubefact» conserva lo recibido.
      emitidos.set(k, structuredClone(documento));
      respuestas.set(k, simulada);
      return Promise.resolve({ ok: true, respuesta: respuestaDe(documento, simulada, false) });
    },
    consultar(id) {
      const programado = registrar<RespuestaNubefact>("consultar", id);
      if (programado) return Promise.resolve(programado);
      const doc = emitidos.get(clave(id));
      if (!doc) return Promise.resolve(errorNubefact(24, "El documento no existe"));
      // Al consultar, la boleta que esperaba el resumen ya está aceptada.
      const guardada = respuestas.get(clave(id)) ?? "aceptado";
      const ahora = guardada === "enviado" ? "aceptado" : guardada;
      respuestas.set(clave(id), ahora);
      return Promise.resolve({ ok: true, respuesta: respuestaDe(doc, ahora, false) });
    },
    anular(anulacion: AnulacionNubefact) {
      const programado = registrar<RespuestaBajaNubefact>("anular", anulacion);
      if (programado) return Promise.resolve(programado);
      if (!emitidos.has(clave(anulacion))) {
        return Promise.resolve(errorNubefact(24, "El documento no existe"));
      }
      ticket += 1;
      bajas.set(clave(anulacion), { ticket: String(ticket), consultada: false });
      return Promise.resolve({
        ok: true,
        respuesta: {
          sunat_ticket_numero: String(ticket),
          aceptada_por_sunat: false,
          sunat_description: null,
          sunat_note: null,
          sunat_responsecode: null,
          sunat_soap_error: "",
        },
      });
    },
    consultarAnulacion(id) {
      const programado = registrar<RespuestaBajaNubefact>("consultarAnulacion", id);
      if (programado) return Promise.resolve(programado);
      const baja = bajas.get(clave(id));
      if (!baja) return Promise.resolve(errorNubefact(24, "La anulación no existe"));
      baja.consultada = true;
      return Promise.resolve({
        ok: true,
        respuesta: {
          sunat_ticket_numero: baja.ticket,
          aceptada_por_sunat: true,
          sunat_description: "La Comunicación de baja ha sido aceptada (simulado).",
          sunat_note: null,
          sunat_responsecode: "0",
          sunat_soap_error: "",
        },
      });
    },
  };

  return {
    proveedor,
    emitidos,
    llamadas,
    fallarProximas(fallo, veces = 1) {
      for (let i = 0; i < veces; i += 1) fallos.push(fallo);
    },
    responderComo(respuesta) {
      simulada = respuesta;
    },
  };
}

/** Cómo responde SUNAT al consultar una guía. `enviado`: todavía no responde. */
export type RespuestaGuiaSimulada = "aceptado" | "observado" | "rechazado" | "enviado";

export interface ProveedorGuiasFalso {
  proveedor: ProveedorGuias;
  /** Las guías que «Nubefact» tiene guardadas, por `serie-numero`. */
  emitidas: ReadonlyMap<string, GuiaNubefact>;
  llamadas: readonly { operacion: "emitir" | "consultar"; serie: string; numero: number }[];
  /** Las próximas `veces` llamadas fallan así, sin guardar nada. */
  fallarProximas: (fallo: FalloNubefact, veces?: number) => void;
  /** La próxima emisión llega y se guarda, pero quien llama ve un timeout (GR-28). */
  perderProximaRespuesta: () => void;
  /** Cambia lo que SUNAT responde a las consultas desde ahora. */
  responderComo: (respuesta: RespuestaGuiaSimulada) => void;
}

function respuestaDeGuia(
  id: { serie: string; numero: number },
  simulada: RespuestaGuiaSimulada,
): RespuestaGuiaNubefact {
  const aceptada = simulada === "aceptado" || simulada === "observado";
  const enlace = aceptada
    ? `https://falso.nubefact.local/guia/${id.serie}-${String(id.numero)}`
    : "";
  const codigo = { aceptado: "0", observado: "4000", rechazado: "2017", enviado: null };
  return {
    tipo_de_comprobante: 7,
    serie: id.serie,
    numero: id.numero,
    aceptada_por_sunat: aceptada,
    sunat_description:
      simulada === "enviado" || simulada === "aceptado" ? null : `Guía: ${simulada} (simulado).`,
    sunat_note: null,
    sunat_responsecode: codigo[simulada],
    sunat_soap_error: null,
    enlace,
    enlace_del_pdf: aceptada ? `${enlace}.pdf` : "",
    enlace_del_xml: aceptada ? `${enlace}.xml` : "",
    enlace_del_cdr: aceptada ? `${enlace}.cdr` : "",
    cadena_para_codigo_qr: aceptada ? `${enlace}?qr` : "",
  };
}

/** Doble de las guías. Como Nubefact, son dos pasos: SUNAT solo responde al consultar. */
export function crearProveedorGuiasFalso(
  opciones: { respuesta?: RespuestaGuiaSimulada } = {},
): ProveedorGuiasFalso {
  negarseEnProduccion();
  const emitidas = new Map<string, GuiaNubefact>();
  const llamadas: { operacion: "emitir" | "consultar"; serie: string; numero: number }[] = [];
  const fallos: FalloNubefact[] = [];
  let simulada = opciones.respuesta ?? "aceptado";
  let perder = false;

  const clave = (id: { serie: string; numero: number }) => `${id.serie}-${String(id.numero)}`;
  const fallar = (fallo: FalloNubefact): Promise<ResultadoGuia> =>
    Promise.resolve({ ok: false, fallo, mensaje: `Fallo simulado: ${fallo.tipo}.` });

  return {
    emitidas,
    llamadas,
    proveedor: {
      emitirGuia(guia) {
        llamadas.push({ operacion: "emitir", serie: guia.serie, numero: guia.numero });
        const programado = fallos.shift();
        if (programado) return fallar(programado);
        if (emitidas.has(clave(guia))) return fallar({ tipo: "nubefact", codigo: 23 });
        emitidas.set(clave(guia), structuredClone(guia));
        if (perder) {
          perder = false;
          return fallar({ tipo: "timeout" });
        }
        return Promise.resolve({ ok: true, respuesta: respuestaDeGuia(guia, "enviado") });
      },
      consultarGuia({ serie, numero }) {
        llamadas.push({ operacion: "consultar", serie, numero });
        const programado = fallos.shift();
        if (programado) return fallar(programado);
        if (!emitidas.has(clave({ serie, numero }))) {
          return fallar({ tipo: "nubefact", codigo: 24 });
        }
        return Promise.resolve({
          ok: true,
          respuesta: respuestaDeGuia({ serie, numero }, simulada),
        });
      },
    },
    fallarProximas(fallo, veces = 1) {
      for (let i = 0; i < veces; i += 1) fallos.push(fallo);
    },
    perderProximaRespuesta() {
      perder = true;
    },
    responderComo(respuesta) {
      simulada = respuesta;
    },
  };
}
