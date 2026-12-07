// Tarea que vence las reservas de los pedidos por mensaje (docs/modulos/pedidos-mensaje.md,
// sección 5; entrega C2a): cada minuto, los pedidos `esperando_pago` cuya hora llegó pasan a
// `vencido` y liberan su reserva. El stock ya estaba libre desde esa hora (se evalúa por la hora,
// no por esta tarea); esto solo pone al día el estado que ve la vendedora.
//
// La regla vive en `core` (`vencerReservas`); aquí solo se programa y se cuenta. Los registros
// llevan únicamente cuántos pedidos pasaron a vencidos, nunca datos de la cliente.

export const COLA_VENCER_RESERVAS = "vencer_reservas_pedidos";
/** Cada minuto. */
export const CRON_VENCER_RESERVAS = "* * * * *";

export interface DependenciasPedidos {
  vencer: () => Promise<{ pedidos: number }>;
}

/** Un trabajo de la cola: vence lo que toca y devuelve cuántos pedidos pasaron a vencidos. */
export async function manejarVencerReservas(deps: DependenciasPedidos): Promise<number> {
  const { pedidos } = await deps.vencer();
  return pedidos;
}

export const COLAS_PEDIDOS = {
  vencer: {
    name: COLA_VENCER_RESERVAS,
    // Una revisión a la vez; si falla, la del minuto siguiente la repite (es idempotente).
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cron: CRON_VENCER_RESERVAS,
} as const;
