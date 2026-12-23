// Facturación electrónica (docs/modulos/facturacion.md): reglas puras (entrega B), envío (D2) y
// lo que decide el worker (D3).
export {
  COLA_CONCILIAR_COMPROBANTES,
  COLA_EMITIR_COMPROBANTE,
  CRON_CONCILIAR,
  ESPERA_OCUPADO_MS,
  MINUTOS_SIN_INTENTO,
  accionDelWorker,
  type AccionDelWorker,
} from "./cola";
export {
  enmascararCorreo,
  estadoEnCaja,
  limpiarTexto,
  tipoComprobanteNubefact,
  type EstadoEnCaja,
  type TipoComprobanteElectronico,
} from "./comun";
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
  bajaYaRegistrada,
  rechazoPorLaCuenta,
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
  emitirEnCaja,
  pausarSiEsDeLaCuenta,
  procesarComprobante,
  type EstadoSunat,
  type MotivoDetencion,
  type OpcionesEnvio,
  type OrigenEnvio,
  type ResultadoEnvio,
  type SiguientePaso,
} from "./servicio-envio";
export {
  FILTROS_ESTADO_COMPROBANTE,
  LIMITE_LISTA_COMPROBANTES,
  TEXTO_DETENCION,
  esquemaFiltrosComprobantes,
  leerComprobante,
  contarPorRevisar,
  listarComprobantes,
  puedeVerListaComprobantes,
  reintentarComprobante,
  type DetalleComprobante,
  type FilaComprobante,
  type FiltroEstadoComprobante,
  type FiltrosComprobantes,
  type IntentoEnvio,
} from "./servicio-comprobantes";
export {
  DETENCIONES_DE_LA_CUENTA,
  DIAS_POR_REVISAR,
  inicioPorRevisar,
  sigueDetenido,
  textoPorRevisar,
} from "./avisos";
export {
  avisosFacturacion,
  leerEstadoCola,
  pausarCola,
  reanudarCola,
  type AvisosFacturacion,
  type EstadoCola,
} from "./servicio-cola";
