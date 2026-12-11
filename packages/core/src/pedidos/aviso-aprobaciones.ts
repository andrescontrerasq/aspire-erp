// Aviso del encabezado para quien pidió aprobaciones de un pedido por mensaje
// (docs/modulos/pedidos-mensaje.md, sección 15; entrega 2.3 del roadmap maestro): le dice, en
// cualquier página, que le aprobaron o rechazaron un descuento o una venta bajo costo.
// - Cada quien ve solo lo que pidió (`solicitado_por` = el usuario de la sesión).
// - Se limpia cuando esa misma persona abre el pedido; si lo abre otra (el admin, una
//   encargada), no se marca.
// **Revisión manual** (lectura por usuario).
import { obtenerDb } from "@aspire/db";
import { aprobacion, pedidoMensaje } from "@aspire/db/schema";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { puedeEnAlgunLocal, type Actor } from "../acceso/permisos";

/** Cuántos pedidos se nombran en el aviso; el resto solo se cuenta. */
export const MAX_PEDIDOS_AVISO = 5;

export interface PedidoConRespuesta {
  pedidoId: string;
  numero: string;
  aprobadas: number;
  rechazadas: number;
}

export interface AvisoAprobacionesPedido {
  /** Pedidos con respuestas sin ver (todos, aunque se nombren solo los primeros). */
  totalPedidos: number;
  /** Los primeros `MAX_PEDIDOS_AVISO`, por la respuesta más reciente. */
  pedidos: PedidoConRespuesta[];
}

/** Respuestas de las aprobaciones que pidió el usuario y que aún no vio. */
function sinVerDe(usuarioId: string) {
  return and(
    eq(aprobacion.solicitadoPor, usuarioId),
    isNotNull(aprobacion.pedidoId),
    isNull(aprobacion.vistaPorSolicitanteEn),
    inArray(aprobacion.estado, ["aprobada", "rechazada"]),
  );
}

/**
 * El aviso del encabezado; `null` para quien no ve pedidos y cuando no hay nada que avisar. Solo
 * cuenta las aprobaciones que pidió `actor`. `pedidos` limita la lectura (pruebas).
 */
export async function avisoAprobacionesPedido(
  actor: Actor,
  opciones: { pedidos?: readonly string[] } = {},
): Promise<AvisoAprobacionesPedido | null> {
  if (!puedeEnAlgunLocal(actor, "pedidos.ver")) return null;
  const filas = await obtenerDb()
    .select({
      pedidoId: pedidoMensaje.id,
      numero: pedidoMensaje.numero,
      aprobadas: sql<number>`count(*) filter (where ${aprobacion.estado} = 'aprobada')::int`,
      rechazadas: sql<number>`count(*) filter (where ${aprobacion.estado} = 'rechazada')::int`,
    })
    .from(aprobacion)
    .innerJoin(pedidoMensaje, eq(pedidoMensaje.id, aprobacion.pedidoId))
    .where(
      opciones.pedidos
        ? and(sinVerDe(actor.id), inArray(aprobacion.pedidoId, [...opciones.pedidos]))
        : sinVerDe(actor.id),
    )
    .groupBy(pedidoMensaje.id, pedidoMensaje.numero)
    .orderBy(desc(sql`max(${aprobacion.respondidaEn})`), desc(pedidoMensaje.numero));
  if (filas.length === 0) return null;
  return {
    totalPedidos: filas.length,
    pedidos: filas
      .slice(0, MAX_PEDIDOS_AVISO)
      .map(({ pedidoId, numero, aprobadas, rechazadas }) => ({
        pedidoId,
        numero,
        aprobadas,
        rechazadas,
      })),
  };
}

/**
 * Marca como vistas las respuestas que el usuario pidió en ese pedido (lo llama el detalle al
 * abrirse). Solo toca filas del propio usuario: si quien abre no pidió nada, no cambia nada.
 * Devuelve cuántas marcó.
 */
export async function marcarAprobacionesPedidoVistas(
  actor: Actor,
  pedidoId: string,
  opciones: { ahora?: Date } = {},
): Promise<number> {
  if (!puedeEnAlgunLocal(actor, "pedidos.ver")) return 0;
  const id = z.uuid().parse(pedidoId);
  const ahora = opciones.ahora ?? new Date();
  const marcadas = await obtenerDb()
    .update(aprobacion)
    .set({ vistaPorSolicitanteEn: ahora, updatedAt: ahora })
    .where(and(sinVerDe(actor.id), eq(aprobacion.pedidoId, id)))
    .returning({ id: aprobacion.id });
  return marcadas.length;
}
