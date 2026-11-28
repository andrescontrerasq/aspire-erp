// Facturación electrónica (docs/modulos/facturacion.md): reglas puras (entrega B) y envío (D2).
export { limpiarTexto, tipoComprobanteNubefact, type TipoComprobanteElectronico } from "./comun";
export {
  armarDocumentoNubefact,
  type ComprobanteParaEmitir,
  type DocumentoNubefact,
  type ItemNubefact,
  type LineaParaEmitir,
  type ReferenciaNota,
} from "./documento";
export type {
  IdentificadorNubefact,
  OpcionesLlamada,
  ProveedorComprobantes,
  ResultadoLlamada,
} from "./proveedor";
export {
  ESPERA_INICIAL_MS,
  ESPERA_MAXIMA_MS,
  INTENTOS_MAXIMOS,
  armarAnulacion,
  clasificarErrorNubefact,
  esMismoDocumento,
  esperaReintento,
  interpretarRespuestaBaja,
  interpretarRespuestaEmision,
  type AccionAnteFallo,
  type AnulacionNubefact,
  type DocumentoAComparar,
  type EstadoEmision,
  type FalloNubefact,
  type RespuestaBajaNubefact,
  type RespuestaNubefact,
  type ResultadoBaja,
  type ResultadoEmision,
} from "./respuesta";
export {
  listarPorConciliar,
  procesarComprobante,
  type EstadoSunat,
  type MotivoDetencion,
  type OpcionesEnvio,
  type OrigenEnvio,
  type ResultadoEnvio,
  type SiguientePaso,
} from "./servicio-envio";
