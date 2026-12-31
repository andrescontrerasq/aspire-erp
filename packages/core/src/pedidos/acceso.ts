// Quién puede tocar o ver un pedido por mensaje (docs/modulos/pedidos-mensaje.md, sección 10).
// Aparte de los servicios para que otros módulos lo consulten sin depender de ellos.
import { almacen, pedidoMensaje } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import {
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  type Accion,
  type Actor,
} from "../acceso/permisos";
import type { Ejecutor } from "../auditoria";

export interface DatosDeAcceso {
  atendidoPor: string;
  /** Local del almacén de origen. */
  localOrigenId: string | null;
  localRecojoId: string | null;
}

/**
 * Autoriza una acción sobre un pedido. La `ventas_online` solo toca los suyos; la encargada, los
 * de su tienda (origen o recojo). Lanza `ErrorNoAutorizado`.
 */
export function autorizarSobrePedido(
  actor: Actor,
  accion: Accion,
  p: DatosDeAcceso,
  ahora: Date,
): void {
  if (actor.rol === "ventas_online" && p.atendidoPor !== actor.id) {
    throw new ErrorNoAutorizado(accion, "rol");
  }
  const locales = localesPermitidos(actor, accion, ahora);
  if (locales === "todos") {
    // Valida también que el usuario esté activo y vigente.
    autorizar(actor, accion, { ahora });
    return;
  }
  const propio = [p.localOrigenId, p.localRecojoId].find((id) => id && locales.includes(id));
  autorizar(actor, accion, { localId: propio ?? p.localOrigenId ?? "", ahora });
}

/**
 * Si la venta nació de un pedido por mensaje que el actor puede ver (`pedidos.ver`): entonces
 * también ve su boleta o factura (sección 17.2). `null` si la venta no es de un pedido por mensaje.
 */
export async function vePedidoDeVenta(
  db: Ejecutor,
  actor: Actor,
  ventaId: string,
  ahora: Date = new Date(),
): Promise<boolean | null> {
  const [p] = await db
    .select({
      atendidoPor: pedidoMensaje.atendidoPor,
      localOrigenId: almacen.localId,
      localRecojoId: pedidoMensaje.localRecojoId,
    })
    .from(pedidoMensaje)
    .innerJoin(almacen, eq(almacen.id, pedidoMensaje.almacenOrigenId))
    .where(eq(pedidoMensaje.ventaId, ventaId));
  if (!p) return null;
  try {
    autorizarSobrePedido(actor, "pedidos.ver", p, ahora);
    return true;
  } catch (error) {
    if (error instanceof ErrorNoAutorizado) return false;
    throw error;
  }
}
