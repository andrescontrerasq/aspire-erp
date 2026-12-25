// Datos comunes de los casos GR-01 a GR-52 (docs/modulos/facturacion.md, 13.14). Ficticios.
import type { GuiaParaEmitir, TrasladoIngresado } from "./guia";
import type { RespuestaGuiaNubefact } from "./guia-respuesta";

export const RUC_EMPRESA = "20999999990";
export const RUC_TRANSPORTISTA = "20600695771";
export const HOY = "2027-01-15";

export const CONDUCTOR = {
  tipoDocumento: "1",
  numeroDocumento: "12345678",
  nombres: "José",
  apellidos: "Pérez de la Cruz",
  licencia: "Q12345678",
} as const;

/** Traslado base: vehículo de la empresa. */
export function traslado(cambios: Partial<TrasladoIngresado> = {}): TrasladoIngresado {
  return {
    forma: "vehiculo_propio",
    pesoBrutoKg: "8.5",
    bultos: 2,
    fechaTraslado: HOY,
    vehiculoM1L: false,
    placa: "ABC123",
    conductor: CONDUCTOR,
    transportista: null,
    ...cambios,
  };
}

/** TR-A: CEN → TDA1, 10 × SKU-1 y 5 × SKU-2. */
export function guia(cambios: Partial<GuiaParaEmitir> = {}): GuiaParaEmitir {
  return {
    serie: "T001",
    correlativo: 1,
    fechaEmision: HOY,
    numeroTransferencia: "TR-000123",
    empresa: {
      ruc: RUC_EMPRESA,
      razonSocial: "Empresa Ficticia S.A.C.",
      direccionFiscal: "Av. Siempre Viva 123, Lima",
    },
    partida: {
      localId: "CEN",
      direccion: "Jr. Central 100",
      ubigeo: "150101",
      codigoEstablecimiento: "0000",
    },
    llegada: {
      localId: "TDA1",
      direccion: "Av. Tienda 200",
      ubigeo: "150122",
      codigoEstablecimiento: "0001",
    },
    traslado: traslado(),
    lineas: [
      { codigo: "SKU-1", descripcion: "Pelota, Marca A, 5, Blanco", cantidad: 10 },
      { codigo: "SKU-2", descripcion: "Polo, Marca B, M, Azul", cantidad: 5 },
    ],
    ...cambios,
  };
}

/** Respuesta de `generar_guia`: Nubefact la tiene y SUNAT aún no responde. */
export function respuestaGuia(cambios: Partial<RespuestaGuiaNubefact> = {}): RespuestaGuiaNubefact {
  return {
    tipo_de_comprobante: 7,
    serie: "T001",
    numero: 1,
    aceptada_por_sunat: false,
    sunat_description: null,
    sunat_note: null,
    sunat_responsecode: null,
    sunat_soap_error: null,
    enlace: "",
    enlace_del_pdf: "",
    enlace_del_xml: "",
    enlace_del_cdr: "",
    cadena_para_codigo_qr: "",
    ...cambios,
  };
}

export function respuestaAceptada(
  cambios: Partial<RespuestaGuiaNubefact> = {},
): RespuestaGuiaNubefact {
  return respuestaGuia({
    aceptada_por_sunat: true,
    sunat_responsecode: "0",
    enlace_del_pdf: "https://nubefact.test/guia/abc.pdf",
    enlace_del_xml: "https://nubefact.test/guia/abc.xml",
    enlace_del_cdr: "https://nubefact.test/guia/abc.cdr",
    cadena_para_codigo_qr: "https://sunat.test/descargaqr?hashqr=abc",
    ...cambios,
  });
}
