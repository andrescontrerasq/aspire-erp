// POS (docs/modulos/pos.md): reglas puras de la venta, el descuento, el cobro y la devolución
// (entrega A).
export {
  calcularLineaVenta,
  techoADecimos,
  totalesVenta,
  type AfectacionIgvVenta,
  type DescuentoPedido,
  type LineaVentaCalculada,
  type MontosVenta,
} from "./montos";
export { repartirDescuentoTotal, type RepartoDescuentoTotal } from "./descuento-total";
export {
  aprobacionDescuento,
  MOTIVOS_DESCUENTO,
  porcentajeDescuento,
  validarAprobadorDescuento,
  type AprobacionDescuento,
  type MotivoDescuento,
  type PoliticaDescuento,
} from "./descuentos";
export {
  aprobacionVale,
  esBajoCosto,
  estadoSolicitud,
  validarAprobadorBajoCosto,
  venceEnSolicitud,
  VIGENCIA_SOLICITUD_MS,
  type EstadoSolicitud,
  type LineaPorAprobar,
  type Solicitud,
} from "./aprobaciones";
export { vendedoraQueAtendio } from "./atendio";
export {
  UMBRAL_BOLETA_IDENTIFICADA,
  validarClienteComprobante,
  type ClienteDeVenta,
  type TipoComprobanteVenta,
  type TipoDocumentoIdentidad,
} from "./comprobante";
export {
  MEDIOS_PAGO,
  validarPagos,
  type MedioPago,
  type PagoIngresado,
  type PagoRegistrado,
} from "./pagos";
export {
  calcularDevolucion,
  PLAZO_DEVOLUCION_DIAS,
  VIGENCIA_SALDO_DIAS,
  type DevolucionCalculada,
  type LineaDevuelta,
  type LineaVendida,
  type MontosDevueltos,
  type MotivoDevolucion,
  type MotivoNotaCredito,
} from "./devolucion";
export { validarPagoConNota, validarReembolso, type NotaCreditoSaldo } from "./saldo-nota";
