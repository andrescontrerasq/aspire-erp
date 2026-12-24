// Primer intento de envío al cobrar (docs/modulos/facturacion.md, sección 12: tope de 5 s).
// La venta ya está confirmada cuando se llama: pase lo que pase aquí, el cobro no se revierte.
// Si Nubefact no contesta a tiempo, el comprobante sigue `pendiente` y el worker lo toma en la
// revisión de cada minuto (la bandeja de salida es el propio comprobante; entrega D3).
//
// Sin `FACTURACION_DESDE`, o antes de esa fecha, la caja no llama a Nubefact: el comprobante
// queda `pendiente` y lo envía el worker cuando corresponda.
import {
  emitirEnCaja,
  textoDeError,
  type EstadoSunat,
  type ProveedorComprobantes,
} from "@aspire/core";
import { leerFacturacionDesde, proveedorDesdeEntorno } from "@aspire/sunat";

export const TOPE_COBRO_MS = 5_000;

let proveedor: ProveedorComprobantes | null = null;
let desde: Date | null = null;

/**
 * El proveedor del entorno (`NUBEFACT_MODO`). Lo usan el cobro y el reintento manual de
 * «Comprobantes»; el reintento no mira `FACTURACION_DESDE`: lo pide alguien a propósito.
 */
export function proveedorDeFacturacion(): ProveedorComprobantes {
  proveedor ??= proveedorDesdeEntorno(process.env).proveedor;
  return proveedor;
}

function obtenerConfiguracion() {
  desde ??= leerFacturacionDesde(process.env);
  return { proveedor: proveedorDeFacturacion(), desde };
}

/**
 * Intenta emitir el comprobante de una venta recién cobrada. Devuelve su estado ante SUNAT
 * (`pendiente` si no se pudo: el ticket sale «en proceso»). Un fallo de configuración o de base
 * se registra (solo el id, sin datos de la cliente) y no se propaga a la caja.
 */
export async function emitirAlCobrar(comprobanteId: string): Promise<EstadoSunat> {
  try {
    const { proveedor, desde } = obtenerConfiguracion();
    if (Date.now() < desde.getTime()) return "pendiente";
    // Con la cola pausada no llama a Nubefact; un problema de la cuenta la pausa (2026-12-23).
    const r = await emitirEnCaja(comprobanteId, { proveedor, timeoutMs: TOPE_COBRO_MS });
    return r.estado;
  } catch (error) {
    // Sin el mensaje: el de un error de la base trae los datos de la clienta (PW-45).
    console.error(
      `[caja] no se pudo enviar el comprobante ${comprobanteId} al cobrar; lo hará el worker.`,
      textoDeError(error),
    );
    return "pendiente";
  }
}
