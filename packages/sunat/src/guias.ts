// Adaptador de Nubefact para la guía de remisión remitente (docs/modulos/facturacion.md, 13.8 y
// 13.12). Solo transporte: qué significa cada respuesta lo decide `@aspire/core`, que también
// comprueba que sea de nuestra guía. Los datos del conductor se tapan aquí, en todo texto que
// venga de Nubefact y antes de cortarlo: después, medio documento ya no se reconocería.
import type {
  DatosConductor,
  GuiaNubefact,
  ProveedorGuias,
  RespuestaGuiaNubefact,
  ResultadoLlamada,
} from "@aspire/core";
import { taparDatosConductor } from "@aspire/core/cliente";
import { z } from "zod";
import {
  crearTransporteNubefact,
  serializarParaNubefact,
  textoONulo,
  type ConfigNubefact,
} from "./transporte";

const esquemaRespuestaGuia = z.object({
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
});

function conductorDe(guia: GuiaNubefact): DatosConductor {
  return {
    numeroDocumento: guia.conductor_documento_numero ?? "",
    licencia: guia.conductor_numero_licencia ?? "",
    nombres: guia.conductor_nombre ?? "",
    apellidos: guia.conductor_apellidos ?? "",
  };
}

export function crearProveedorGuiasNubefact(config: ConfigNubefact): ProveedorGuias {
  // Valida la configuración al crear, no en la primera guía.
  crearTransporteNubefact(config);

  function para(conductor: DatosConductor | null) {
    const tapar = (texto: string) => taparDatosConductor(texto, conductor);
    const taparONulo = (texto: string | null) => (texto === null ? null : tapar(texto));
    const { fallo, llamar } = crearTransporteNubefact(config, tapar);
    const leer = (datos: unknown): ResultadoLlamada<RespuestaGuiaNubefact> => {
      const r = esquemaRespuestaGuia.safeParse(datos);
      if (!r.success) {
        const campos = r.error.issues.map((i) => i.path.join(".")).join(", ");
        return fallo(
          { tipo: "respuesta_invalida" },
          `Respuesta de Nubefact incompleta: ${campos}.`,
        );
      }
      return {
        ok: true,
        respuesta: {
          ...r.data,
          sunat_description: taparONulo(r.data.sunat_description),
          sunat_note: taparONulo(r.data.sunat_note),
          sunat_soap_error: taparONulo(r.data.sunat_soap_error),
        },
      };
    };
    return { llamar, leer };
  }

  return {
    async emitirGuia(guia, opciones) {
      const { llamar, leer } = para(conductorDe(guia));
      return await llamar(serializarParaNubefact(guia), leer, opciones);
    },
    async consultarGuia({ serie, numero, conductor }, opciones) {
      const { llamar, leer } = para(conductor);
      const cuerpo = serializarParaNubefact({
        operacion: "consultar_guia",
        tipo_de_comprobante: 7,
        serie,
        numero,
      });
      return await llamar(cuerpo, leer, opciones);
    },
  };
}
