// Elige el proveedor según el entorno (entrega D3): el worker y la caja usan el mismo.
// `NUBEFACT_MODO=falso` usa el doble en memoria (desarrollo y e2e; el doble mismo se niega en
// producción salvo con `ASPIRE_PERMITIR_FALSO=1`). `demo` y `produccion` usan Nubefact con
// `NUBEFACT_RUTA` y `NUBEFACT_TOKEN` (ver `configDesdeEntorno`).
import type { ProveedorComprobantes, ProveedorGuias } from "@aspire/core";
import { z } from "zod";
import { crearProveedorFalso, crearProveedorGuiasFalso } from "./falso";
import { crearProveedorGuiasNubefact } from "./guias";
import { configDesdeEntorno, crearProveedorNubefact } from "./nubefact";

export type ModoNubefact = "falso" | "demo" | "produccion";

export function proveedorDesdeEntorno(env: Readonly<Record<string, string | undefined>>): {
  proveedor: ProveedorComprobantes;
  modo: ModoNubefact;
} {
  if (env.NUBEFACT_MODO?.trim() === "falso") {
    return { proveedor: crearProveedorFalso().proveedor, modo: "falso" };
  }
  const config = configDesdeEntorno(env);
  return {
    proveedor: crearProveedorNubefact({ ruta: config.ruta, token: config.token }),
    modo: config.modo,
  };
}

/** El de las guías de remisión: misma cuenta, mismas variables y mismas protecciones. */
export function proveedorGuiasDesdeEntorno(env: Readonly<Record<string, string | undefined>>): {
  proveedor: ProveedorGuias;
  modo: ModoNubefact;
} {
  if (env.NUBEFACT_MODO?.trim() === "falso") {
    return { proveedor: crearProveedorGuiasFalso().proveedor, modo: "falso" };
  }
  const { ruta, token, modo } = configDesdeEntorno(env);
  return { proveedor: crearProveedorGuiasNubefact({ ruta, token }), modo };
}

const fechaDesde = z.iso.date();

/**
 * `FACTURACION_DESDE` (AAAA-MM-DD, día de Lima): el worker y la caja solo envían comprobantes creados desde
 * ese día. Obligatoria: sin ella el worker no arranca y la caja no llama a Nubefact. Así nunca envía a Nubefact lo que quedó
 * pendiente de antes (pruebas en desarrollo, ventas previas a activar la facturación).
 */
export function leerFacturacionDesde(env: Readonly<Record<string, string | undefined>>): Date {
  const valor = env.FACTURACION_DESDE?.trim() ?? "";
  const r = fechaDesde.safeParse(valor);
  if (!r.success) {
    throw new Error(
      "FACTURACION_DESDE falta o no es una fecha AAAA-MM-DD: el worker solo envía los comprobantes creados desde ese día.",
    );
  }
  // Lima no tiene horario de verano: el día empieza a las 05:00 UTC.
  return new Date(`${r.data}T00:00:00-05:00`);
}
