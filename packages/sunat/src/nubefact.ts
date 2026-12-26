// Adaptador de Nubefact (docs/modulos/facturacion.md, secciones 3 y 6). Solo transporte:
// arma el JSON, valida la respuesta con Zod y devuelve el fallo clasificable. Las reglas (qué se
// declara, qué estado queda) viven en `@aspire/core`; la llamada, en `transporte.ts`.
import type {
  AnulacionNubefact,
  DocumentoNubefact,
  IdentificadorNubefact,
  OpcionesLlamada,
  ProveedorComprobantes,
  RespuestaBajaNubefact,
  RespuestaNubefact,
  ResultadoLlamada,
} from "@aspire/core";
import { z } from "zod";
import {
  crearTransporteNubefact,
  serializarParaNubefact,
  textoONulo,
  type ConfigNubefact,
} from "./transporte";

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

// Sin `numero`: en la baja es el de la comunicación (RA-AAAAMMDD-numero), no el del comprobante, y
// no sirve para comprobar que la respuesta es de este documento (revisión 2026-12-23). Zod lo
// descarta junto con los demás campos que no se usan.
const esquemaBaja = z.object({
  sunat_ticket_numero: textoONulo,
  aceptada_por_sunat: z.boolean(),
  sunat_description: textoONulo,
  sunat_note: textoONulo,
  sunat_responsecode: textoONulo,
  sunat_soap_error: textoONulo,
});

export function crearProveedorNubefact(config: ConfigNubefact): ProveedorComprobantes {
  const { fallo, llamar } = crearTransporteNubefact(config);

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

  function leerBaja() {
    return (datos: unknown): ResultadoLlamada<RespuestaBajaNubefact> => {
      const r = esquemaBaja.safeParse(datos);
      if (!r.success) {
        const campos = r.error.issues.map((i) => i.path.join(".")).join(", ");
        return fallo({ tipo: "respuesta_invalida" }, `Respuesta de baja incompleta: ${campos}.`);
      }
      return { ok: true, respuesta: r.data };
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
      return await llamar(serializarParaNubefact(anulacion), leerBaja(), opciones);
    },
    async consultarAnulacion(id: IdentificadorNubefact, opciones?: OpcionesLlamada) {
      const cuerpo = serializarParaNubefact({
        operacion: "consultar_anulacion",
        ...identificador(id),
      });
      return await llamar(cuerpo, leerBaja(), opciones);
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
