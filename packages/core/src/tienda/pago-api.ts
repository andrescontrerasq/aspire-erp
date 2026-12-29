// Reglas puras de las rutas de pago de la API (docs/modulos/pago-web.md, secciones 3 y 8; casos
// PG-01, PG-02 y PG-15). Sin base de datos: las usa `servicio-pago-api.ts`.
import { hayDineroRetenido, type CobroDePedidoWeb } from "./cobro-a-revisar";
import type { EstadoPedidoWeb } from "./pedido-web";

export type ErrorFormularioPago =
  "pedido_vencido" | "pedido_cancelado" | "pedido_pagado" | "pago_recibido";

export type DecisionFormularioPago =
  { tipo: "pedir" } | { tipo: "rechazar"; error: ErrorFormularioPago };

/**
 * ¿Se puede pedir el formulario de pago? Solo un pedido que espera el pago con la reserva vigente
 * (PG-01). La reserva vence a la hora exacta de `vence_en`, aunque la tarea del worker aún no lo
 * haya marcado (como `decidirCancelacion`). Un pedido despachado ya está pagado (PG-02).
 * Con un cobro aprobado sin devolver no se cobra otra vez, venza o no la reserva (sección 12).
 */
export function decidirFormularioPago(
  pedido: { estado: EstadoPedidoWeb; venceEn: Date; cobros: readonly CobroDePedidoWeb[] },
  ahora: Date,
): DecisionFormularioPago {
  const yaPagado = pedido.estado === "pagado" || pedido.estado === "despachado";
  if (!yaPagado && hayDineroRetenido(pedido.cobros)) {
    return { tipo: "rechazar", error: "pago_recibido" };
  }
  switch (pedido.estado) {
    case "esperando_pago":
      return ahora.getTime() >= pedido.venceEn.getTime()
        ? { tipo: "rechazar", error: "pedido_vencido" }
        : { tipo: "pedir" };
    case "vencido":
      return { tipo: "rechazar", error: "pedido_vencido" };
    case "cancelado":
      return { tipo: "rechazar", error: "pedido_cancelado" };
    case "pagado":
    case "despachado":
      return { tipo: "rechazar", error: "pedido_pagado" };
  }
}

/** Número del comprobante como lo ve la clienta: `B004-00000001` (PG-15). */
export function numeroComprobanteWeb(serie: string, correlativo: number): string {
  return `${serie}-${String(correlativo).padStart(8, "0")}`;
}
