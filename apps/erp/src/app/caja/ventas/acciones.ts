"use server";

// Acciones de «Ventas del turno» (docs/modulos/pos.md, secciones 6 y 8; entrega C3a): anular una
// venta y corregir el medio de un pago, las dos con el PIN de otra persona (revisión, punto 26).
// Toda la autorización y la validación la hace `core`, con la caja del token del equipo.
import {
  anularVenta,
  corregirMedioPago,
  type DatosAnulacion,
  type DatosCorreccionPago,
  type PagoCorregido,
  type VentaAnulada,
} from "@aspire/core";
import { tokenEquipo } from "@/servidor/caja";
import { obtenerIp } from "@/servidor/sesion";
import { responder, type Respuesta } from "../respuesta";

export async function accionAnularVenta(datos: DatosAnulacion): Promise<Respuesta<VentaAnulada>> {
  return responder(async (actor) =>
    anularVenta(actor, await tokenEquipo(), datos, await obtenerIp()),
  );
}

export async function accionCorregirPago(
  datos: DatosCorreccionPago,
): Promise<Respuesta<PagoCorregido>> {
  return responder(async (actor) =>
    corregirMedioPago(actor, await tokenEquipo(), datos, await obtenerIp()),
  );
}
