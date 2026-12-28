// POS (docs/modulos/pos.md): reglas puras de la venta, el descuento, el cobro y la devolución
// (entrega A) y sus servicios (entregas B2 y B3).
export {
  calcularLineaVenta,
  techoADecimos,
  totalesVenta,
  esLineaDeIngreso,
  type AfectacionIgvVenta,
  type DescuentoPedido,
  type LineaVentaCalculada,
  type MontosVenta,
} from "./montos";
export {
  calcularLineaBolsa,
  repartirSinBolsas,
  resumenBolsas,
  sinBolsas,
  tarifaIcbperVigente,
  totalesVentaConBolsas,
  type LineaBolsaCalculada,
  type MontosVentaConBolsas,
  type ResumenBolsas,
  type TarifaIcbper,
} from "./bolsas";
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
  pideNumeroOperacion,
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
export {
  estadoSaldoNota,
  validarPagoConNota,
  validarReembolso,
  type EstadoSaldoNota,
  type NotaCreditoSaldo,
} from "./saldo-nota";
export {
  aprobarConPin,
  cancelarSolicitudes,
  consultarSolicitudes,
  listarAprobadores,
  listarPorAprobar,
  responderAprobacion,
  solicitarAprobacion,
  type Aprobador,
  type AprobacionesDeLinea,
  type AprobacionesPedidas,
  type EstadoAprobacion,
  type LineaAAprobar,
  type LineaPorAprobarVista,
  type SolicitudPorAprobar,
} from "./servicio-aprobaciones";
export { registrarVenta, type DatosVenta, type VentaRegistrada } from "./servicio-venta";
export {
  buscarVentaParaDevolver,
  cotizarDevolucion,
  registrarDevolucion,
  type DatosDevolucion,
  type DevolucionCotizada,
  type DevolucionRegistrada,
  type LineaParaDevolver,
  type VentaParaDevolver,
} from "./servicio-devolucion";
export { consultarNotaCredito, type NotaCreditoConsultada } from "./servicio-nota-credito";
export { leerHojaNotaCredito, type HojaNotaCredito } from "./servicio-hoja-nota";
export {
  listarVentasDelTurno,
  type PagoDelTurno,
  type VentaDelTurno,
  type VentasDelTurno,
} from "./servicio-ventas-turno";
export {
  necesitaAprobadorParaDevolver,
  validarAnulacion,
  validarAprobadorDeDevolucion,
  validarAprobadorDeVenta,
  validarCorreccionPago,
} from "./anulacion";
export {
  anularVenta,
  corregirMedioPago,
  type DatosAnulacion,
  type DatosCorreccionPago,
  type PagoCorregido,
  type VentaAnulada,
} from "./servicio-anulacion";
export {
  listarBolsasParaVender,
  type BolsasParaVender,
  buscarParaVender,
  cotizarVenta,
  listarQuienesAtienden,
  type Cotizacion,
  type DatosCotizacion,
  type LineaCotizada,
  type QuienAtiende,
  type ResultadoBusquedaVenta,
  type SkuParaVender,
} from "./servicio-carrito";
export {
  confirmarCodigoCanjeEnCaja,
  inscribirEnPuntosEnCaja,
  liberarCanjeEnCaja,
  pedirCodigoCanjeEnCaja,
} from "./servicio-puntos-caja";
export {
  leerTicket,
  POLITICA_TICKET,
  type LineaTicket,
  type PagoTicket,
  type Ticket,
} from "./servicio-ticket";
export {
  ESTADOS_SALDO_LISTA,
  esquemaFiltrosDevoluciones,
  esquemaFiltrosSaldos,
  LIMITE_REPORTE_DEVOLUCIONES,
  listarDevoluciones,
  listarSaldosNotas,
  type EstadoSaldoLista,
  type FiltrosDevoluciones,
  type FiltrosSaldos,
  type FilaDevolucion,
  type ResumenDevoluciones,
  type ResumenSaldos,
  type SaldoNotaCredito,
} from "./servicio-reportes-devoluciones";
export { clienteTieneVentas } from "./cliente-ventas";
