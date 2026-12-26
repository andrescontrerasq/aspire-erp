/**
 * Cliente del proveedor de facturación electrónica (PSE): Nubefact (decisión de Andrés,
 * 2026-11-27; docs/modulos/facturacion.md). Los contratos `ProveedorComprobantes` y
 * `ProveedorGuias` y las reglas viven en `@aspire/core`; este paquete solo implementa el transporte. Para pruebas y e2e,
 * el doble en memoria está en `@aspire/sunat/falso`.
 */
export {
  leerFacturacionDesde,
  proveedorDesdeEntorno,
  proveedorGuiasDesdeEntorno,
  type ModoNubefact,
} from "./entorno";
export { crearProveedorGuiasNubefact } from "./guias";
export { configDesdeEntorno, crearProveedorNubefact, type ConfigEntornoNubefact } from "./nubefact";
export { TIMEOUT_POR_DEFECTO_MS, serializarParaNubefact, type ConfigNubefact } from "./transporte";
