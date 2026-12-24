// Proveedor de comprobantes programable para las pruebas de integración de `facturacion`.
// `core` no puede depender de `@aspire/sunat` (sunat ya depende de core: sería un ciclo), así que
// aquí hay un doble mínimo: recuerda lo emitido (un repetido devuelve el 23 y una consulta de lo
// que no tiene, el 24), da un ticket a cada baja y deja programar la respuesta de cada llamada.
import type { DocumentoNubefact } from "../facturacion/documento";
import type {
  IdentificadorNubefact,
  OpcionesLlamada,
  ProveedorComprobantes,
  ResultadoLlamada,
} from "../facturacion/proveedor";
import type {
  AnulacionNubefact,
  FalloNubefact,
  RespuestaBajaNubefact,
  RespuestaNubefact,
} from "../facturacion/respuesta";

type Operacion = "emitir" | "consultar" | "anular" | "consultarAnulacion";

export interface LlamadaDePrueba {
  operacion: Operacion;
  id: IdentificadorNubefact;
  /** El cuerpo recibido: el documento en `emitir`, la anulación en `anular`. */
  cuerpo: DocumentoNubefact | AnulacionNubefact | null;
  opciones: OpcionesLlamada | undefined;
}

/** Cómo responde SUNAT a una emisión o una consulta. */
/** `rechazado_cuenta`: rechazo 2010, el emisor no está activo (revisión 2026-12-23). */
export type RespuestaSunat =
  "aceptado" | "observado" | "enviado" | "rechazado" | "rechazado_cuenta";
/** Cómo responde SUNAT a una baja. */
export type RespuestaBaja = "aceptada" | "en_proceso" | "rechazada";

type Programada =
  | { tipo: "fallo"; fallo: FalloNubefact }
  | { tipo: "sunat"; respuesta: RespuestaSunat }
  | { tipo: "baja"; respuesta: RespuestaBaja }
  /** Para el 23 con otro documento: la consulta devuelve esta cadena del QR. */
  | { tipo: "qr"; cadena: string | null };

export interface ProveedorDePrueba {
  proveedor: ProveedorComprobantes;
  llamadas: readonly LlamadaDePrueba[];
  /** Lo que «Nubefact» tiene guardado, por `tipo-serie-numero`. */
  emitidos: ReadonlyMap<string, DocumentoNubefact>;
  /** La próxima llamada a `operacion` responde así (en orden, una por llamada). */
  programar: (operacion: Operacion, ...respuestas: Programada[]) => void;
  /** Cuánto tarda cada llamada (para probar dos procesos a la vez). */
  retrasoMs: number;
  /** Marca como ya emitido en «Nubefact» un documento (el reintento recibirá el 23). */
  yaEmitido: (documento: DocumentoNubefact) => void;
  /** Marca como ya dado de baja en «Nubefact» un documento (la consulta de la baja lo encuentra). */
  yaAnulado: (id: IdentificadorNubefact) => void;
}

export const falla = (fallo: FalloNubefact): Programada => ({ tipo: "fallo", fallo });
export const sunat = (respuesta: RespuestaSunat): Programada => ({ tipo: "sunat", respuesta });
export const baja = (respuesta: RespuestaBaja): Programada => ({ tipo: "baja", respuesta });
export const qrAjeno = (cadena: string | null): Programada => ({ tipo: "qr", cadena });

const RUC_EMISOR = "20000000001";
const TIPO_SUNAT = { 1: "01", 2: "03", 3: "07" } as const;

function clave(id: IdentificadorNubefact): string {
  return `${String(id.tipo_de_comprobante)}-${id.serie}-${String(id.numero)}`;
}

function cadenaQr(doc: DocumentoNubefact): string {
  return [
    RUC_EMISOR,
    TIPO_SUNAT[doc.tipo_de_comprobante],
    doc.serie,
    String(doc.numero).padStart(8, "0"),
    doc.total_igv,
    doc.total,
    doc.fecha_de_emision,
    doc.cliente_tipo_de_documento,
    doc.cliente_numero_de_documento,
    `hash-${clave(doc)}`,
  ].join(" | ");
}

function respuestaSunat(
  doc: DocumentoNubefact,
  r: RespuestaSunat,
  qr: string | null = cadenaQr(doc),
): RespuestaNubefact {
  const hash = `hash-${clave(doc)}`;
  const enlace = `https://prueba.local/cpe/${hash}`;
  return {
    aceptada_por_sunat: r === "aceptado" || r === "observado",
    sunat_description: r === "enviado" ? null : `Respuesta simulada: ${r}.`,
    sunat_note: r === "observado" ? "Observación simulada." : null,
    sunat_responsecode:
      r === "rechazado"
        ? "2017"
        : r === "rechazado_cuenta"
          ? "2010"
          : r === "observado"
            ? "4252"
            : r === "aceptado"
              ? "0"
              : null,
    sunat_soap_error: null,
    enlace,
    enlace_del_pdf: `${enlace}.pdf`,
    enlace_del_xml: `${enlace}.xml`,
    enlace_del_cdr: r === "aceptado" || r === "observado" ? `${enlace}.cdr` : null,
    cadena_para_codigo_qr: qr,
    codigo_hash: hash,
  };
}

function respuestaBaja(ticket: string, r: RespuestaBaja): RespuestaBajaNubefact {
  return {
    sunat_ticket_numero: ticket,
    aceptada_por_sunat: r === "aceptada",
    sunat_description: `Baja simulada: ${r}.`,
    sunat_note: null,
    sunat_responsecode: r === "aceptada" ? "0" : r === "rechazada" ? "2324" : null,
    sunat_soap_error: null,
  };
}

function errorNubefact<T>(codigo: number): ResultadoLlamada<T> {
  return {
    ok: false,
    fallo: { tipo: "nubefact", codigo },
    mensaje: `Nubefact ${String(codigo)} (simulado).`,
  };
}

export function crearProveedorDePrueba(): ProveedorDePrueba {
  const emitidos = new Map<string, DocumentoNubefact>();
  const bajas = new Map<string, string>();
  const llamadas: LlamadaDePrueba[] = [];
  const cola = new Map<Operacion, Programada[]>();
  let ticket = 5_000;

  const prueba: ProveedorDePrueba = {
    llamadas,
    emitidos,
    retrasoMs: 0,
    programar(operacion, ...respuestas) {
      cola.set(operacion, [...(cola.get(operacion) ?? []), ...respuestas]);
    },
    yaEmitido(documento) {
      emitidos.set(clave(documento), structuredClone(documento));
    },
    yaAnulado(id) {
      bajas.set(clave(id), String(ticket++));
    },
    proveedor: {} as ProveedorComprobantes,
  };

  async function registrar(
    operacion: Operacion,
    id: IdentificadorNubefact,
    cuerpo: LlamadaDePrueba["cuerpo"],
    opciones: OpcionesLlamada | undefined,
  ): Promise<Programada | undefined> {
    llamadas.push({
      operacion,
      id: { tipo_de_comprobante: id.tipo_de_comprobante, serie: id.serie, numero: id.numero },
      cuerpo: cuerpo ? structuredClone(cuerpo) : null,
      opciones,
    });
    if (prueba.retrasoMs > 0) {
      await new Promise((resolver) => setTimeout(resolver, prueba.retrasoMs));
    }
    return cola.get(operacion)?.shift();
  }

  function fallo<T>(p: Programada | undefined): ResultadoLlamada<T> | null {
    return p?.tipo === "fallo"
      ? { ok: false, fallo: p.fallo, mensaje: `Fallo simulado: ${p.fallo.tipo}.` }
      : null;
  }

  prueba.proveedor = {
    async emitir(documento, opciones) {
      const p = await registrar("emitir", documento, documento, opciones);
      const f = fallo<RespuestaNubefact>(p);
      if (f) return f;
      const k = clave(documento);
      if (emitidos.has(k)) return errorNubefact(23);
      emitidos.set(k, structuredClone(documento));
      return {
        ok: true,
        respuesta: respuestaSunat(documento, p?.tipo === "sunat" ? p.respuesta : "aceptado"),
      };
    },
    async consultar(id, opciones) {
      const p = await registrar("consultar", id, null, opciones);
      const f = fallo<RespuestaNubefact>(p);
      if (f) return f;
      const doc = emitidos.get(clave(id));
      if (!doc) return errorNubefact(24);
      if (p?.tipo === "qr")
        return { ok: true, respuesta: respuestaSunat(doc, "aceptado", p.cadena) };
      return {
        ok: true,
        respuesta: respuestaSunat(doc, p?.tipo === "sunat" ? p.respuesta : "aceptado"),
      };
    },
    async anular(anulacion, opciones) {
      const p = await registrar("anular", anulacion, anulacion, opciones);
      const f = fallo<RespuestaBajaNubefact>(p);
      if (f) return f;
      if (!emitidos.has(clave(anulacion))) return errorNubefact(24);
      const t = String(ticket++);
      bajas.set(clave(anulacion), t);
      return {
        ok: true,
        respuesta: respuestaBaja(t, p?.tipo === "baja" ? p.respuesta : "aceptada"),
      };
    },
    async consultarAnulacion(id, opciones) {
      const p = await registrar("consultarAnulacion", id, null, opciones);
      const f = fallo<RespuestaBajaNubefact>(p);
      if (f) return f;
      const t = bajas.get(clave(id));
      if (!t) return errorNubefact(24);
      return {
        ok: true,
        respuesta: respuestaBaja(t, p?.tipo === "baja" ? p.respuesta : "aceptada"),
      };
    },
  };
  return prueba;
}
