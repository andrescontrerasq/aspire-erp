// Despachar un pedido pagado desde el central y entregar un recojo en la tienda, entrega B2c de
// docs/modulos/pedidos-mensaje.md (sección 8). La salida de stock ya ocurrió al confirmar el pago:
// aquí no se mueve el kardex.
import { obtenerDb } from "@aspire/db";
import { pedidoMensaje } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio, exigir } from "../errores";
import { asignarSeriesDeVenta } from "../series/servicio";
import { validarTransicionPedido } from "./reglas";
import { bloquearPedido, registrarEstado } from "./servicio-pedidos";

export interface DatosDespacho {
  /** Courier o motorizado que lleva el pedido. */
  courier: string;
  /** Número de guía del courier. */
  guia: string;
  /** Las series de lo que va en el paquete, por SKU con serie (garantias.md 4.4). */
  series?: Readonly<Record<string, readonly string[]>>;
}

/**
 * Marca como `despachado` un pedido `pagado` de entrega `despacho` y anota courier y guía.
 * Acción `pedidos.despachar` (operaciones y admin). Lanza `TRANSICION_INVALIDA`,
 * `ENTREGA_NO_ES_DESPACHO`, `COURIER_REQUERIDO` y `GUIA_REQUERIDA`.
 */
export async function despacharPedido(
  actor: Actor,
  pedidoId: string,
  datos: DatosDespacho,
  ip: string | null,
  opciones: { ahora?: Date } = {},
): Promise<void> {
  const ahora = opciones.ahora ?? new Date();
  autorizar(actor, "pedidos.despachar", { ahora });
  const courier = datos.courier.trim();
  const guia = datos.guia.trim();
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    if (p.entrega !== "despacho") {
      throw new ErrorDeNegocio(
        "ENTREGA_NO_ES_DESPACHO",
        "Este pedido es un recojo: lo entrega la tienda.",
      );
    }
    validarTransicionPedido(p.estado, "despachado");
    if (courier === "") {
      throw new ErrorDeNegocio("COURIER_REQUERIDO", "Anota el courier o motorizado.");
    }
    if (guia === "") {
      throw new ErrorDeNegocio("GUIA_REQUERIDA", "Anota el número de guía.");
    }
    // GS-12: no sale sin sus series.
    await asignarSeriesDeVenta(tx, {
      actorId: actor.id,
      ventaId: exigir(p.ventaId, "Un pedido pagado sin venta."),
      seriesPorSku: datos.series ?? {},
      fecha: ahora,
    });
    await tx
      .update(pedidoMensaje)
      .set({
        estado: "despachado",
        courier,
        guiaCourier: guia,
        despachadoPor: actor.id,
        despachadoEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(pedidoMensaje.id, pedidoId));
    await registrarEstado(tx, pedidoId, "despachado", actor.id, ahora);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "despachar",
      entidad: "pedido_mensaje",
      entidadId: pedidoId,
      despues: { courier, guia },
      ip,
    });
  });
}

/**
 * Marca como `despachado` un recojo `pagado`: la cliente lo retiró. Acción
 * `pedidos.entregar_recojo`: el admin, y la encargada o vendedora del local de recojo. Lanza
 * `TRANSICION_INVALIDA` y `ENTREGA_NO_ES_RECOJO`.
 */
export async function entregarRecojo(
  actor: Actor,
  pedidoId: string,
  ip: string | null,
  /** Las series de lo que se entrega, por SKU con serie (garantias.md 4.4). */
  seriesPorSku: Readonly<Record<string, readonly string[]>> = {},
): Promise<void> {
  const ahora = new Date();
  await obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    autorizar(actor, "pedidos.entregar_recojo", {
      localId: p.localRecojoId ?? p.localOrigenId ?? "",
      ahora,
    });
    if (p.entrega !== "recojo") {
      throw new ErrorDeNegocio(
        "ENTREGA_NO_ES_RECOJO",
        "Este pedido es un despacho: lo envía el almacén central.",
      );
    }
    validarTransicionPedido(p.estado, "despachado");
    await asignarSeriesDeVenta(tx, {
      actorId: actor.id,
      ventaId: exigir(p.ventaId, "Un pedido pagado sin venta."),
      seriesPorSku,
      fecha: ahora,
    });
    await tx
      .update(pedidoMensaje)
      .set({
        estado: "despachado",
        despachadoPor: actor.id,
        despachadoEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(pedidoMensaje.id, pedidoId));
    await registrarEstado(tx, pedidoId, "despachado", actor.id, ahora);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "despachar",
      entidad: "pedido_mensaje",
      entidadId: pedidoId,
      despues: { recojo: true },
      ip,
    });
  });
}
