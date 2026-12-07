"use server";

// Acciones de la devolución en la caja (docs/modulos/pos.md, sección 9; entrega C3b). La registra
// quien tiene `ventas.devolver`, o la vendedora con el PIN de quien lo tiene (revisión, punto 42).
// Toda la autorización y la validación la hace `core`.
import {
  buscarVentaParaDevolver,
  cotizarDevolucion,
  registrarDevolucion,
  type DatosDevolucion,
  type DevolucionCotizada,
  type DevolucionRegistrada,
  type VentaParaDevolver,
} from "@aspire/core";
import { tokenEquipo } from "@/servidor/caja";
import { obtenerIp } from "@/servidor/sesion";
import { leerNumeroComprobante } from "../numero";
import { responder, type Respuesta } from "../respuesta";

/** Busca la venta por el número de su comprobante («B001-15»), escrito o escaneado del ticket. */
export async function accionBuscarVenta(texto: string): Promise<Respuesta<VentaParaDevolver>> {
  const leido = leerNumeroComprobante(typeof texto === "string" ? texto : "");
  if (!leido) {
    return {
      ok: false,
      error:
        "Escanea el ticket o escribe la serie y el número del comprobante (por ejemplo B001-15).",
    };
  }
  return responder(async (actor) => buscarVentaParaDevolver(actor, leido));
}

export async function accionCotizarDevolucion(datos: {
  ventaId: string;
  lineas: { ventaLineaId: string; cantidad: number }[];
  motivo: "cambio" | "falla";
  incluirEnvio?: boolean;
}): Promise<Respuesta<DevolucionCotizada>> {
  return responder(async (actor) => cotizarDevolucion(actor, datos));
}

export async function accionRegistrarDevolucion(
  datos: DatosDevolucion,
): Promise<Respuesta<DevolucionRegistrada>> {
  return responder(async (actor) =>
    registrarDevolucion(actor, await tokenEquipo(), datos, await obtenerIp()),
  );
}
