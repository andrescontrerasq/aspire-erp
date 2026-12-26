/**
 * Pasarela de pago de la tienda web (docs/modulos/pago-web.md, sección 3): la interfaz
 * `Pasarela`, la verificación de la firma del aviso y el adaptador de Izipay. Las reglas (qué
 * hacer con cada aviso) viven en `@aspire/core`. Para pruebas y desarrollo, el simulador está
 * en `@aspire/pasarela/simulador`.
 */
export * from "./tipos";
export { firmaValida, leerRespuesta, verificarConLlaves, type LlavesFirma } from "./firma";
export {
  crearPasarelaIzipay,
  TIMEOUT_IZIPAY_MS,
  URL_IZIPAY_POR_DEFECTO,
  type ConfigIzipay,
} from "./izipay";
export {
  configIzipayDesdeEntorno,
  pasarelaDelWorkerDesdeEntorno,
  pasarelaDesdeEntorno,
} from "./entorno";
