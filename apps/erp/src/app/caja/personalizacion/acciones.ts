"use server";

import {
  cotizarPedidoPersonalizacion,
  entregarPedidoPersonalizacion,
  type esquemaEntrega,
  registrarPedidoPersonalizacion,
  type CotizacionPedido,
  type DatosRegistroPedido,
  type EstadoSunat,
  type PedidoEntregado,
  type PedidoRegistrado,
} from "@aspire/core";
import { z } from "zod";
import { tokenEquipo } from "@/servidor/caja";
import { emitirAlCobrar } from "@/servidor/facturacion";
import { obtenerIp } from "@/servidor/sesion";
import { responder, type Respuesta } from "../respuesta";

// Personalización en la caja (personalizacion.md, 6.2 y 6.3): cotizar, registrar con el adelanto y
// entregar con el saldo. `core` valida todo con Zod y autoriza con la caja de este equipo.

export async function accionCotizarPedido(datos: {
  clienteId: string;
  lineas: DatosRegistroPedido["lineas"];
}): Promise<Respuesta<CotizacionPedido>> {
  return responder(async (actor) =>
    cotizarPedidoPersonalizacion(actor, await tokenEquipo(), datos),
  );
}

export async function accionRegistrarPedido(
  datos: DatosRegistroPedido,
): Promise<Respuesta<PedidoRegistrado & { estadoSunat: EstadoSunat }>> {
  return responder(async (actor) => {
    const r = await registrarPedidoPersonalizacion(
      actor,
      await tokenEquipo(),
      datos,
      await obtenerIp(),
    );
    // Después del commit: el pedido ya vale aunque Nubefact no conteste (tope de 5 s).
    return { ...r, estadoSunat: await emitirAlCobrar(r.comprobanteId) };
  });
}

export async function accionEntregarPedido(
  pedidoId: string,
  pagos: z.input<typeof esquemaEntrega>["pagos"],
): Promise<Respuesta<PedidoEntregado & { estadoSunat: EstadoSunat }>> {
  return responder(async (actor) => {
    const r = await entregarPedidoPersonalizacion(
      actor,
      await tokenEquipo(),
      z.uuid().parse(pedidoId),
      { pagos },
      await obtenerIp(),
    );
    return { ...r, estadoSunat: await emitirAlCobrar(r.comprobanteId) };
  });
}
