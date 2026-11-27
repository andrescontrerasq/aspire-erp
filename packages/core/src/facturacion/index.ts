// Facturación electrónica (docs/modulos/facturacion.md): reglas puras de la entrega A.
export { planDeBajas, type ComprobantePorBaja, type LoteBaja, type PlanDeBajas } from "./bajas";
export { documentoElectronico } from "./documento";
export { siguienteEstadoSunat } from "./estado-sunat";
export { calcularLineaBolsa, ICBPER_POR_BOLSA, type LineaBolsaCalculada } from "./icbper";
export { montoEnLetras } from "./letras";
export { normalizarPlaca, validarTraslado, type DatosTraslado } from "./traslado";
export type {
  ComprobanteGuardado,
  DocumentoElectronico,
  EstadoSunat,
  FechaLima,
  LineaComprobanteGuardada,
  LineaDocumentoElectronico,
  TipoComprobanteElectronico,
} from "./tipos";
