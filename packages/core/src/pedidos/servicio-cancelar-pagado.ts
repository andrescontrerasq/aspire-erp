// Cancelar un pedido por mensaje ya pagado que todavía no salió, entrega B2d-1 de
// docs/modulos/pedidos-mensaje.md (sección 14). En una sola transacción: una devolución total con
// su nota de crédito (motivo SUNAT 01), el stock de vuelta al costo de la venta y el reembolso
// anotado. El dinero se devuelve fuera del ERP por Yape o Plin.
import { obtenerDb } from "@aspire/db";
import {
  comprobante,
  comprobanteLinea,
  devolucion,
  devolucionLinea,
  pedidoMensaje,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { autorizar, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria } from "../auditoria";
import { puntosAlDevolver } from "../puntos/servicio-venta";
import { comparar, monto } from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";
import { bloquearExistencias, registrarMovimientos } from "../inventario/servicio-kardex";
import { tomarCorrelativoDeLocal } from "../ventas/servicio-correlativo";
import { bloquearPedido, registrarEstado } from "./servicio-pedidos";

export interface DatosCancelacionPagado {
  motivo: string;
  /** El reembolso que quien cancela hizo (o hará) a la cliente, fuera del ERP. */
  reembolso: { medio: "yape" | "plin"; numeroOperacion: string };
}

export interface PedidoPagadoCancelado {
  devolucionId: string;
  notaCreditoId: string;
  serie: string;
  correlativo: number;
  total: string;
}

/**
 * Cancela un pedido `pagado` (no despachado): nota de crédito total, stock de vuelta y reembolso
 * anotado. Solo `pedidos.cancelar_pagado` (gerente y admin). Lanza `PEDIDO_NO_PAGADO`,
 * `MOTIVO_REQUERIDO`, `MEDIO_INVALIDO` y `OPERACION_INVALIDA`.
 */
export async function cancelarPedidoPagado(
  actor: Actor,
  pedidoId: string,
  datos: DatosCancelacionPagado,
  ip: string | null,
): Promise<PedidoPagadoCancelado> {
  const ahora = new Date();
  autorizar(actor, "pedidos.cancelar_pagado", { ahora });
  const motivo = datos.motivo.trim();
  const medio: string = datos.reembolso.medio;
  const numeroOperacion = datos.reembolso.numeroOperacion.trim();
  return obtenerDb().transaction(async (tx) => {
    const p = await bloquearPedido(tx, pedidoId);
    if (p.estado !== "pagado" || p.ventaId === null) {
      throw new ErrorDeNegocio(
        "PEDIDO_NO_PAGADO",
        "Solo se cancela con reembolso un pedido pagado que todavía no salió.",
      );
    }
    if (motivo === "") {
      throw new ErrorDeNegocio("MOTIVO_REQUERIDO", "Escribe el motivo de la cancelación.");
    }
    if (medio !== "yape" && medio !== "plin") {
      throw new ErrorDeNegocio("MEDIO_INVALIDO", "El reembolso es por Yape o Plin.");
    }
    if (numeroOperacion === "") {
      throw new ErrorDeNegocio("OPERACION_INVALIDA", "Falta el número de operación del reembolso.");
    }

    // La venta se bloquea: nada más la devuelve mientras se cancela.
    const [vendida] = await tx
      .select({
        id: venta.id,
        localId: venta.localId,
        almacenId: venta.almacenId,
        baseImponible: venta.baseImponible,
        igv: venta.igv,
        total: venta.total,
      })
      .from(venta)
      .where(eq(venta.id, p.ventaId))
      .for("update");
    if (!vendida) throw new ErrorDeNegocio("VENTA_NO_ENCONTRADA", "No se encontró la venta.");
    const yaDevuelta = await tx
      .select({ id: devolucion.id })
      .from(devolucion)
      .where(eq(devolucion.ventaId, vendida.id))
      .limit(1);
    if (yaDevuelta.length > 0) {
      throw new ErrorDeNegocio("VENTA_YA_DEVUELTA", "Esta venta ya tiene una devolución.");
    }
    const [original] = await tx
      .select()
      .from(comprobante)
      .where(eq(comprobante.ventaId, vendida.id));
    if (!original) throw new Error("La venta no tiene comprobante.");
    const lineasVenta = await tx
      .select()
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, vendida.id))
      .orderBy(ventaLinea.createdAt, ventaLinea.id);
    const lineasComprobante = await tx
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, original.id));

    const existencias = await bloquearExistencias(
      tx,
      lineasVenta.flatMap((l) =>
        l.skuId ? [{ almacenId: vendida.almacenId, skuId: l.skuId }] : [],
      ),
    );
    const numero = await tomarCorrelativoDeLocal(tx, {
      localId: vendida.localId,
      tipo: "07",
      letra: original.tipoDocumento === "01" ? "F" : "B",
      ahora,
    });

    const devolucionId = randomUUID();
    await tx.insert(devolucion).values({
      id: devolucionId,
      ventaId: vendida.id,
      almacenId: vendida.almacenId,
      fecha: ahora,
      motivo: "cancelacion",
      tipo: "total",
      condicionesConfirmadas: false,
      saldoVenceEn: null,
      reembolsoMedioPago: medio,
      reembolsoMonto: vendida.total,
      reembolsoNumeroOperacion: numeroOperacion,
      turnoCajaId: null,
      baseImponible: vendida.baseImponible,
      igv: vendida.igv,
      total: vendida.total,
      createdBy: actor.id,
    });
    // El envío regalado por un cupón (S/ 0.00, P24 de `cupones.md`) no se devuelve: no hay nada que
    // devolver y `devolucion_linea` no admite una línea de S/ 0.00. El comprobante tampoco lo lleva.
    const devueltas = lineasVenta.filter((l) => comparar(monto(l.total), monto("0")) > 0);
    const lineaIds = devueltas.map(() => randomUUID());
    await tx.insert(devolucionLinea).values(
      devueltas.map((l, i) => ({
        id: lineaIds[i],
        devolucionId,
        ventaLineaId: l.id,
        cantidad: l.cantidad,
        costoUnitario: l.costoUnitario,
        baseImponible: l.baseImponible,
        igv: l.igv,
        total: l.total,
        createdAt: ahora,
      })),
    );

    const notaCreditoId = randomUUID();
    await tx.insert(comprobante).values({
      id: notaCreditoId,
      tipoDocumento: "07",
      serieId: numero.serieId,
      serie: numero.serie,
      correlativo: numero.correlativo,
      fechaEmision: diaEnLima(ahora),
      devolucionId,
      comprobanteReferenciaId: original.id,
      motivoNota: "01",
      clienteTipoDocumento: original.clienteTipoDocumento,
      clienteNumeroDocumento: original.clienteNumeroDocumento,
      clienteNombre: original.clienteNombre,
      clienteDireccion: original.clienteDireccion,
      baseImponible: vendida.baseImponible,
      igv: vendida.igv,
      total: vendida.total,
      createdBy: actor.id,
    });
    await tx.insert(comprobanteLinea).values(
      lineasComprobante.map((l) => ({
        comprobanteId: notaCreditoId,
        skuId: l.skuId,
        descripcion: l.descripcion,
        unidadMedida: l.unidadMedida,
        cantidad: l.cantidad,
        valorUnitario: l.valorUnitario,
        precioUnitario: l.precioUnitario,
        afectacionIgv: l.afectacionIgv,
        baseImponible: l.baseImponible,
        igv: l.igv,
        total: l.total,
        createdAt: ahora,
      })),
    );

    // El stock vuelve al costo de la venta (no al promedio de hoy); el envío no mueve stock.
    await registrarMovimientos(tx, {
      actorId: actor.id,
      existencias,
      fecha: ahora,
      movimientos: devueltas.flatMap((l, i) =>
        l.skuId
          ? [
              {
                almacenId: vendida.almacenId,
                skuId: l.skuId,
                pedido: {
                  tipo: "ingreso_devolucion" as const,
                  cantidad: l.cantidad,
                  costoUnitario: l.costoUnitario,
                },
                origen: {
                  devolucionLineaId: exigir(lineaIds[i], "Falta el id de una línea devuelta."),
                },
                // Antes del despacho no hubo serie: se quita lo que estaba por asignar (4.4).
                seriesPorAsignar: true,
                ventaLineaSerie: l.id,
              },
            ]
          : [],
      ),
    });

    // Puntos: la cancelación devuelve todo (puntos.md, reglas 19 y 20).
    await puntosAlDevolver(tx, { devolucionId, ahora, actorId: actor.id });

    await tx
      .update(pedidoMensaje)
      .set({ estado: "cancelado", motivoCancelacion: motivo, updatedAt: ahora })
      .where(eq(pedidoMensaje.id, pedidoId));
    await registrarEstado(tx, pedidoId, "cancelado", actor.id, ahora);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "cancelar",
      entidad: "pedido_mensaje",
      entidadId: pedidoId,
      antes: { estado: "pagado" },
      despues: {
        motivo,
        notaCredito: `${numero.serie}-${String(numero.correlativo)}`,
        total: vendida.total,
        reembolso: { medio, numeroOperacion },
      },
      ip,
    });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "devolucion",
      entidadId: devolucionId,
      despues: { motivo: "cancelacion", tipo: "total", total: vendida.total },
      ip,
    });
    return {
      devolucionId,
      notaCreditoId,
      serie: numero.serie,
      correlativo: numero.correlativo,
      total: vendida.total,
    };
  });
}
