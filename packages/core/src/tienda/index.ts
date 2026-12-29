// Frontera con la tienda virtual (docs/modulos/tienda.md): reglas puras (W1b1) y outbox (W1b2).
export * from "./reglas";
export * from "./origen";
export * from "./pedido-web";
export * from "./servicio-pedido-web";
export { localesDeRecojo, vendeEnWeb, type LocalDeRecojo } from "./servicio-locales";
export {
  consultarDisponibilidad,
  LIMITE_INSTANTANEA,
  paginaInstantanea,
  type LineaDisponibilidad,
  type PaginaInstantanea,
  type ResultadoDisponibilidad,
} from "./servicio-api";
export {
  ARRENDAMIENTO_MS,
  contarEventosRetenidos,
  depurar,
  encolarEvento,
  EventoInvalido,
  guardarNivelWeb,
  leerNivelWeb,
  leerNivelWebEn,
  marcarEnviado,
  // `registrarFallo` ya existe en el módulo de acceso (fallos de inicio de sesión).
  registrarFallo as registrarFalloDeEnvio,
  tomarLote,
  type EventoParaEnviar,
  type EventoPorEncolar,
} from "./servicio-outbox";
export {
  autenticarTokenServicio,
  crearTokenServicio,
  desactivarTokenServicio,
  listarTokensServicio,
  type TokenServicioResumen,
} from "./servicio-tokens";
export { generarToken, hashearToken, tieneFormatoDeToken } from "./tokens";
export {
  avisosTienda,
  reintentarEventosFallidos,
  type AvisosTienda,
  type ResultadoReintento,
} from "./servicio-avisos";
export * from "./reglas-reconciliacion";
export {
  avisoReconciliacion,
  marcarReconciliacionVista,
  registrarReconciliacion,
  type AvisoReconciliacion,
  type InformeReconciliacion,
  type ResultadoRegistroReconciliacion,
} from "./servicio-reconciliacion";
export * from "./servicio-bandeja-web";
export * from "./pago-web";
export { borrarPedidosWebVencidos } from "./servicio-cancelacion-web";
export * from "./correo";
export {
  borrarDestinatariosVencidos,
  DIAS_DESTINATARIO_CORREO,
  encolarCorreoPedido,
  enviarCorreosPendientes,
  type RegistroCorreo,
  type ResultadoEnvioCorreos,
} from "./servicio-correo";
export {
  confirmarPagoWeb,
  INTENTOS_DEVOLUCION,
  LARGO_MOTIVO_RESOLUCION,
  mandarDevolucionesPendientes,
  marcarDevolucionHechaAMano,
  pagosDelPedidoWeb,
  procesarAvisoPago,
  procesarAvisosPendientes,
  registrarAvisoPasarela,
  resolverPagoARevisar,
  type PagoWebConfirmado,
  type CierreDeCobro,
  type ResultadoDevoluciones,
  type ResultadoRegistroAviso,
} from "./servicio-pago-web";
export * from "./pago-api";
export * from "./cobro-a-revisar";
export {
  estadoPedidoWeb,
  pedidoParaPago,
  type EstadoPedidoParaTienda,
  type PedidoParaPago,
} from "./servicio-pago-api";
export {
  cancelarPedidoWebPagado,
  cancelarRecojosVencidos,
  despacharPedidoWeb,
  entregarRecojoWeb,
  recordarRecojosWeb,
  type DatosDespachoWeb,
  type PedidoWebCancelado,
} from "./servicio-despacho-web";
export {
  avisosPedidosWeb,
  pendientesPagosWeb,
  type AvisosPedidosWeb,
  type DevolucionFallida,
  type PagoARevisar,
  type PendientesPagosWeb,
  type PorDespacharWeb,
} from "./servicio-avisos-web";
export * from "./mis-compras";
export * from "./servicio-mis-compras";
