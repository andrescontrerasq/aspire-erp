"use server";

import { cancelarPedido, enviarAPago } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// El id llega ligado desde el servidor (`.bind`), pero viaja por el cliente: se valida.
const id = z.uuid();

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function refrescar(pedidoId: string): void {
  revalidatePath(`/ventas/pedidos/${pedidoId}`);
  revalidatePath("/ventas/pedidos");
}

/** Reserva el stock 3 horas y pasa el pedido a `esperando_pago`; el mensaje se ve en el detalle. */
export async function accionEnviarAPago(
  pedidoId: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => enviarAPago(actor, id.parse(pedidoId), ip),
    "Stock reservado por 3 horas. Copia el mensaje y envíalo a la cliente.",
  );
  refrescar(pedidoId);
  return resultado;
}

/** Cancela con motivo y libera la reserva. */
export async function accionCancelarPedido(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => cancelarPedido(actor, id.parse(pedidoId), texto(f, "motivo") ?? "", ip),
    "Pedido cancelado.",
  );
  refrescar(pedidoId);
  return resultado;
}
