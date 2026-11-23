// Lo que el navegador puede importar de core: constantes y funciones puras, sin base de datos.
// Las pantallas cliente ("use client") importan de "@aspire/core/cliente", nunca de "@aspire/core".
export {
  ACCIONES,
  ROLES,
  ROLES_CON_LOCAL,
  puedeEnAlgunLocal,
  type Accion,
  type Actor,
  type Rol,
} from "./acceso/permisos";
export { TIPOS_DOCUMENTO_SERIE, type TipoDocumentoSerie } from "./maestros/validaciones";
export { MAX_COPIAS_POR_SKU, MAX_ETIQUETAS_POR_IMPRESION } from "./catalogo/etiquetas";
export { MAX_CANTIDAD_LECTURA } from "./inventario/tomas";
export { PAUSA_REPETIDO_MS, procesarDeteccion, type UltimaDeteccion } from "./inventario/escaneo";
export { aTexto, comparar, monto, restar, sumar, type Monto } from "./dinero";
export { esErrorDeNegocio } from "./errores";
export { MOTIVOS_DESCUENTO, type MotivoDescuento } from "./ventas/motivos-descuento";
export {
  MEDIOS_PAGO,
  pideNumeroOperacion,
  validarPagos,
  type MedioPago,
  type PagoIngresado,
} from "./ventas/pagos";
