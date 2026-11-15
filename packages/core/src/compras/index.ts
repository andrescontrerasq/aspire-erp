// Compras locales (docs/modulos/compras.md): reglas puras (entrega A), proveedores y montos de
// liberación (entrega B1), órdenes, liberación y recepciones (entrega B2) y factura del
// proveedor (entrega B3).
export {
  calcularLineaCompra,
  costoUnitarioCompra,
  montosRecepcionDeOrden,
  totalesCompra,
  type AfectacionIgvCompra,
  type EntradaPrecio,
  type LineaCompraCalculada,
  type MontosLinea,
} from "./montos";
export {
  nivelesRequeridos,
  validarLiberacion,
  validarRechazo,
  type CompraPorLiberar,
  type NivelesLiberacion,
  type PoliticaLiberacion,
  type QuienLibera,
} from "./liberacion";
export {
  compararRecepcion,
  estadoInicialRecepcion,
  estadoOrdenSegunRecibido,
  notaLoQueNoEntro,
  validarAccionOrden,
  validarLineasOrden,
  type AccionOrden,
  type AvanceLinea,
  type EstadoOrden,
  type EstadoRecepcion,
  type LineaCantidadCompra,
  type LineaOrdenAvance,
  type ResultadoRecepcionCompra,
} from "./orden";
export {
  costoFacturado,
  cuadrarFactura,
  diferenciasDeCantidad,
  diferenciasDeCosto,
  proponerLineasFactura,
  TOLERANCIA_CUADRE_FACTURA,
  type CuadreFactura,
  type DiferenciaDeCantidad,
  type DiferenciaDeCosto,
  type LineaPropuestaFactura,
  type LineaRecibidaParaFactura,
} from "./factura";
export { esquemaPoliticaLiberacion, esquemaProveedor, type DatosProveedor } from "./proveedores";
export {
  cambiarEstadoProveedor,
  crearProveedor,
  editarProveedor,
  listarProveedores,
  obtenerProveedor,
  type ProveedorResumen,
} from "./servicio-proveedores";
export { cambiarPoliticaLiberacion, obtenerPoliticaLiberacion } from "./servicio-politica";
export { esquemaLineaCompra, type DatosLineaCompra } from "./servicio-comun";
export {
  anularOrden,
  cerrarOrden,
  copiarOrden,
  crearOrden,
  editarOrden,
  enviarOrdenALiberacion,
  esquemaOrden,
  liberarOrden,
  rechazarOrden,
  retirarOrdenABorrador,
  type DatosOrden,
} from "./servicio-ordenes";
export {
  crearRecepcionSinOrden,
  esquemaRecepcionDeOrden,
  esquemaRecepcionSinOrden,
  liberarRecepcion,
  rechazarRecepcion,
  recibirOrden,
  type DatosRecepcionDeOrden,
  type DatosRecepcionSinOrden,
  type ResultadoRecepcionDeOrden,
} from "./servicio-recepciones";
export {
  esquemaFiltrosOrdenes,
  esquemaFiltrosRecepciones,
  listarOrdenes,
  listarOrdenesPorRecibir,
  listarPorLiberar,
  listarRecepciones,
  obtenerHojaOrden,
  obtenerOrden,
  obtenerOrdenParaRecibir,
  obtenerRecepcion,
  obtenerRecepcionParaEtiquetas,
  referenciasCostoCompra,
  type CompraPorLiberarVista,
  type HojaOrden,
  type FiltrosOrdenes,
  type FiltrosRecepciones,
  type LiberacionVista,
  type LineaOrdenVista,
  type OrdenDetalle,
  type OrdenParaRecibir,
  type OrdenPorRecibir,
  type OrdenResumen,
  type RecepcionDetalle,
  type RecepcionParaEtiquetas,
  type RecepcionResumen,
  type ReferenciaCostoCompra,
} from "./consultas-compras";
export {
  anularFactura,
  esquemaFactura,
  esquemaLineaFactura,
  proponerFactura,
  registrarFactura,
  type DatosFactura,
} from "./servicio-facturas";
export {
  esquemaFiltrosFacturas,
  listarDiferenciasDeFacturas,
  listarFacturas,
  obtenerFactura,
  type DiferenciasFactura,
  type FacturaDetalle,
  type FacturaResumen,
  type FilaDiferenciaFactura,
  type FiltrosFacturas,
  type LineaFacturaVista,
  type LineaGastoVista,
} from "./consultas-facturas";
