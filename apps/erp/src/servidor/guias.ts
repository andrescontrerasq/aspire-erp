// El proveedor de guías de remisión del entorno (`NUBEFACT_MODO`), para «Emitir guía», «Consultar
// ahora» y «Descartar» (docs/modulos/facturacion.md, 13.8).
import type { ProveedorGuias } from "@aspire/core";
import { proveedorGuiasDesdeEntorno } from "@aspire/sunat";

/** Hay alguien esperando en la pantalla: si Nubefact no contesta a tiempo, sigue el worker. */
export const TOPE_GUIA_MS = 10_000;

let proveedor: ProveedorGuias | null = null;

export function proveedorDeGuias(): ProveedorGuias {
  proveedor ??= proveedorGuiasDesdeEntorno(process.env).proveedor;
  return proveedor;
}
