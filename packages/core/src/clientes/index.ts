// Clientes (docs/modulos/pos.md, sección 5): por ahora, lo que usa la caja. El módulo completo
// (listas por cliente, edición, exportación) llega después.
export {
  esquemaClienteRapido,
  MAX_NUMERO_DOCUMENTO,
  problemaDocumento,
  tipoDocumentoProbable,
  TIPOS_DOCUMENTO_CLIENTE,
  type DatosClienteRapido,
  type TipoDocumentoCliente,
} from "./cliente-rapido";
export {
  CAMPOS_CONTACTO,
  darConsentimientoFechaNacimiento,
  darConsentimientoMarketing,
  detectarDuplicados,
  diferenciasContacto,
  exigirDocumentoEditable,
  guardarFechaNacimiento,
  normalizarNombre,
  normalizarTelefono,
  retirarConsentimientoFechaNacimiento,
  retirarConsentimientoMarketing,
  validarListaAsignable,
  type AvisoDuplicado,
  type CambioContacto,
  type CampoContacto,
  type CandidataDuplicados,
  type ClienteParaDuplicados,
  type DatosContacto,
  type EstadoConsentimientos,
  type ListaAsignable,
  type ResultadoDuplicados,
  type TipoAvisoDuplicado,
} from "./reglas";
export {
  buscarClientesPorDocumento,
  leerClienteEnCaja,
  buscarClientesParaPedido,
  registrarClienteParaPedido,
  registrarClienteRapido,
  type ClienteEnCaja,
  type ClienteParaPedido,
} from "./servicio-clientes";
