/**
 * Correo transaccional (docs/modulos/correo.md, entrega 5.3): interfaz con adaptadores Resend
 * (producción) y archivo (local y CI), política de reintentos y plantillas. Sin base de datos:
 * la cola `correo` y el worker llegan en otras entregas. El simulador está en `@aspire/correo/simulador`.
 */
export { crearProveedorArchivo, type ConfigArchivo } from "./archivo";
export { proveedorCorreoDesdeEntorno, type ModoCorreo } from "./entorno";
export { enmascararDocumento } from "./formato";
export {
  alertaTienda,
  armarCorreo,
  armarCorreoCobro,
  avisoVencimientoPuntos,
  codigoPuntos,
  codigoVerificacion,
  comprobante,
  listoParaRecoger,
  pagoEnRevision,
  pagoResuelto,
  pedidoCancelado,
  pedidoConfirmado,
  pedidoDespachado,
  recordatorioRecojo,
  terminosPuntos,
  type CorreoArmado,
  type DatosAlertaTienda,
  type DatosAvisoVencimientoPuntos,
  type DatosCodigoPuntos,
  type DatosCodigoVerificacion,
  type DatosComprobante,
  type DatosCorreo,
  type DatosCorreoCobro,
  type DatosPagoEnRevision,
  type DatosPagoResuelto,
  type DatosPedidoCancelado,
  type DatosPedidoConfirmado,
  type DatosPedidoDespachado,
  type DatosRecojo,
  type DatosRecordatorioRecojo,
  type DatosTerminosPuntos,
  type EntregaPedido,
  type LineaPedido,
  type MotivoCancelacion,
  type TipoCorreo,
} from "./plantillas";
export { crearProveedorResend, type ConfigResend } from "./resend";
export { siguienteIntento, type DecisionReintento } from "./reintentos";
export {
  ErrorPermanente,
  ErrorTemporal,
  type CorreoEnviado,
  type CorreoParaEnviar,
  type ProveedorCorreo,
} from "./tipos";
