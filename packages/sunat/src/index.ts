/**
 * Cliente del proveedor de facturación electrónica (PSE): Nubefact (decisión de Andrés,
 * 2026-11-27; docs/modulos/facturacion.md). El contrato `ProveedorComprobantes` y las reglas
 * viven en `@aspire/core`; este paquete solo implementa el transporte. Para pruebas y e2e,
 * el doble en memoria está en `@aspire/sunat/falso`.
 */
export { leerFacturacionDesde, proveedorDesdeEntorno, type ModoNubefact } from "./entorno";
export {
  TIMEOUT_POR_DEFECTO_MS,
  configDesdeEntorno,
  crearProveedorNubefact,
  serializarParaNubefact,
  type ConfigEntornoNubefact,
  type ConfigNubefact,
} from "./nubefact";
