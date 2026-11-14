// Compras locales (docs/modulos/compras.md): reglas puras (entrega A), proveedores y montos de
// liberación (entrega B1).
export {
  calcularLineaCompra,
  costoUnitarioCompra,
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
  cuadrarFactura,
  diferenciasDeCosto,
  TOLERANCIA_CUADRE_FACTURA,
  type CuadreFactura,
  type DiferenciaDeCosto,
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
