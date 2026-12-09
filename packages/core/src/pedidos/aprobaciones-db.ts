// Lecturas y cierres de las aprobaciones de un pedido por mensaje que comparten el servicio de
// pedidos y el de aprobaciones (docs/modulos/pedidos-mensaje.md, sección 15). Sin permisos: los
// verifica quien llama.
import { aprobacion } from "@aspire/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "../catalogo/productos";
import type { LineaPorAprobar } from "../ventas";
import { aprobacionDePedidoVale, estadoSolicitudPedido } from "./aprobaciones";

export type FilaAprobacionPedido = typeof aprobacion.$inferSelect;

/** La línea del pedido tal como está guardada hoy. */
export interface LineaDelPedido {
  skuId: string;
  cantidad: number;
  total: string;
}

export async function aprobacionesDelPedido(
  tx: Tx,
  pedidoId: string,
): Promise<FilaAprobacionPedido[]> {
  return tx
    .select()
    .from(aprobacion)
    .where(eq(aprobacion.pedidoId, pedidoId))
    .orderBy(aprobacion.fecha, aprobacion.id);
}

/** Lo que se aprobó o pidió: solo vale para esa línea tal como estaba. */
export function lineaDeLaFila(fila: FilaAprobacionPedido): LineaPorAprobar | null {
  if (!fila.skuId || fila.cantidad === null || fila.totalLinea === null) return null;
  return {
    skuId: fila.skuId,
    cantidad: fila.cantidad,
    total: fila.totalLinea,
    clienteId: fila.clienteId,
  };
}

/** Si lo pedido en `fila` es la línea de hoy (mismo SKU, cantidad, total y clienta). */
export function coincideConLinea(
  fila: FilaAprobacionPedido,
  linea: LineaDelPedido,
  clienteId: string | null,
  ahora: Date,
): boolean {
  const pedida = lineaDeLaFila(fila);
  if (!pedida) return false;
  return aprobacionDePedidoVale(
    // Solo se compara la línea: el estado se mira aparte.
    { estado: "aprobada", venceEn: fila.venceEn ?? ahora, linea: pedida },
    { skuId: linea.skuId, cantidad: linea.cantidad, total: linea.total, clienteId },
    ahora,
  );
}

/** Estado real de la fila ahora: una pendiente cuyo plazo pasó está vencida. */
export function estadoDeLaFila(fila: FilaAprobacionPedido, ahora: Date) {
  return estadoSolicitudPedido({ estado: fila.estado, venceEn: fila.venceEn ?? ahora }, ahora);
}

/**
 * Las solicitudes pendientes que ya no corresponden a ninguna línea del pedido (se editó la
 * cantidad, el descuento o la clienta) quedan vencidas: nadie debe aprobar algo que ya no existe.
 */
export async function vencerSolicitudesObsoletas(
  tx: Tx,
  pedidoId: string,
  lineas: readonly LineaDelPedido[],
  clienteId: string | null,
  ahora: Date,
): Promise<void> {
  const pendientes = (await aprobacionesDelPedido(tx, pedidoId)).filter(
    (f) => f.estado === "pendiente",
  );
  const obsoletas = pendientes
    .filter((f) => !lineas.some((l) => coincideConLinea(f, l, clienteId, ahora)))
    .map((f) => f.id);
  if (obsoletas.length === 0) return;
  await tx
    .update(aprobacion)
    .set({ estado: "vencida", updatedAt: ahora })
    .where(inArray(aprobacion.id, obsoletas));
}

/** Al cancelar el pedido, todo lo que esperaba respuesta queda vencido. */
export async function vencerSolicitudesPendientes(
  tx: Tx,
  pedidoId: string,
  ahora: Date,
): Promise<void> {
  await tx
    .update(aprobacion)
    .set({ estado: "vencida", updatedAt: ahora })
    .where(and(eq(aprobacion.pedidoId, pedidoId), eq(aprobacion.estado, "pendiente")));
}
