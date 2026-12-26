"use server";

import {
  abandonarPedidoPersonalizacion,
  cancelarPedidoPersonalizacion,
  corregirCostoSublimado,
  enviarAlTaller,
  recibirDelTaller,
  rehacerEnTaller,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { tokenEquipo } from "@/servidor/caja";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Pasos del pedido de personalización fuera de la caja (personalizacion.md, 8.5). `core` verifica
// el permiso y la tienda en cada uno; el id llega ligado con `.bind` pero viaja por el cliente.
const id = z.uuid();

async function contexto(pedidoId: string) {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp(), pedido: id.parse(pedidoId) };
}

function costo(f: FormData) {
  return {
    monto: texto(f, "monto")?.replace(",", ".") ?? "",
    conFactura: f.get("conFactura") === "on",
    comprobante: texto(f, "comprobante"),
  };
}

function refrescar(pedidoId: string) {
  revalidatePath(`/ventas/personalizacion/${pedidoId}`);
  revalidatePath("/ventas/personalizacion");
}

export async function accionEnviarAlTaller(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip, pedido } = await contexto(pedidoId);
  const r = await ejecutar(
    () => enviarAlTaller(actor, pedido, { tallerId: texto(f, "tallerId") ?? "" }, ip),
    "Enviado al taller.",
  );
  refrescar(pedido);
  return r;
}

export async function accionRecibirDelTaller(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip, pedido } = await contexto(pedidoId);
  const r = await ejecutar(
    () => recibirDelTaller(actor, pedido, costo(f), ip),
    "Listo para recoger. Avísale a la clienta.",
  );
  refrescar(pedido);
  return r;
}

export async function accionCorregirCosto(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip, pedido } = await contexto(pedidoId);
  const r = await ejecutar(
    () => corregirCostoSublimado(actor, pedido, costo(f), ip),
    "Costo corregido.",
  );
  refrescar(pedido);
  return r;
}

export async function accionRehacer(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip, pedido } = await contexto(pedidoId);
  const r = await ejecutar(
    () => rehacerEnTaller(actor, pedido, texto(f, "motivo") ?? "", ip),
    "Devuelto al taller.",
  );
  refrescar(pedido);
  return r;
}

export async function accionCancelar(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip, pedido } = await contexto(pedidoId);
  const r = await ejecutar(async () => {
    const medio = z
      .enum(["efectivo", "yape", "plin", "tarjeta", "transferencia"])
      .parse(texto(f, "medio"));
    const c = await cancelarPedidoPersonalizacion(
      actor,
      await tokenEquipo(),
      pedido,
      {
        motivo: texto(f, "motivo") ?? "",
        reembolso: { medio, numeroOperacion: texto(f, "numeroOperacion") },
      },
      ip,
    );
    return c;
  }, "Pedido cancelado: se devolvió el adelanto con nota de crédito.");
  refrescar(pedido);
  return r;
}

export async function accionAbandonar(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip, pedido } = await contexto(pedidoId);
  const r = await ejecutar(
    () => abandonarPedidoPersonalizacion(actor, pedido, texto(f, "motivo") ?? "", ip),
    "Pedido dado por no recogido. La prenda salió del stock.",
  );
  refrescar(pedido);
  return r;
}
