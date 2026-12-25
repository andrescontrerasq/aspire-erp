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
export {
  UMBRAL_BOLETA_IDENTIFICADA,
  validarClienteComprobante,
  type ClienteDeVenta,
  type TipoComprobanteVenta,
  type TipoDocumentoIdentidad,
} from "./ventas/comprobante";
export { validarPagoConNota, type NotaCreditoSaldo } from "./ventas/saldo-nota";
export {
  esquemaClienteRapido,
  MAX_NUMERO_DOCUMENTO,
  problemaDocumento,
  tipoDocumentoProbable,
  TIPOS_DOCUMENTO_CLIENTE,
  type DatosClienteRapido,
  type TipoDocumentoCliente,
} from "./clientes/cliente-rapido";
export {
  MEDIOS_ARQUEO,
  MEDIOS_TURNO,
  NOMBRE_MEDIO_ARQUEO,
  type FilaArqueo,
  type MedioArqueo,
  type MedioTurno,
} from "./caja/arqueo";
export { estadoEnCaja, type EstadoEnCaja } from "./facturacion/comun";
export { taparDatosConductor } from "./facturacion/guia-conductor";
export { segundosRestantes, vencePronto, type EstadoPedido } from "./pedidos/reglas";
export { destinosDeTipo, type DestinoEnvio } from "./envios/reglas";
export type { HabitosCliente, SegmentoFicha } from "./crm/reglas";
