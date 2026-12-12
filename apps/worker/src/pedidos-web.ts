// Tareas del pedido web (docs/modulos/pedido-web.md, reglas 9, 12 y 14; entrega 4.1c):
// - cada minuto: los pedidos `esperando_pago` que llegaron a su hora pasan a `vencido` y liberan
//   su reserva y el uso del cupón; después, los pedidos que la API marcó con niveles pendientes
//   recalculan la disponibilidad web (la API no emite eventos: no escribe el `outbox`).
// - cada día: se borran las claves de idempotencia de más de 30 días.
//
// La regla vive en `core`; aquí solo se programa y se cuenta. Los registros llevan cuántos pedidos
// o claves se tocaron, nunca datos de la clienta.

export const COLA_PEDIDOS_WEB = "pedidos_web_minuto";
/** Cada minuto. */
export const CRON_PEDIDOS_WEB = "* * * * *";

export const COLA_LIMPIAR_CLAVES = "limpiar_claves_idempotencia";
/** Cada día a las 4 a. m. de Lima, después de la limpieza de fotos. */
export const CRON_LIMPIAR_CLAVES = "0 4 * * *";

export interface DependenciasPedidosWeb {
  vencer: () => Promise<{ pedidos: number }>;
  actualizarNiveles: () => Promise<{ pedidos: number }>;
}

/**
 * Un trabajo del minuto: primero vence (eso libera stock y cambia niveles) y después pone al día
 * los niveles de lo pendiente. Si vencer falla, los niveles igual se intentan y el error se lanza
 * al final: un problema en uno no deja al otro sin correr.
 */
export async function manejarPedidosWeb(
  deps: DependenciasPedidosWeb,
): Promise<{ vencidos: number; niveles: number }> {
  const [vencer, niveles] = [
    await deps.vencer().then(
      (r) => ({ ok: true as const, pedidos: r.pedidos }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
    (await deps.actualizarNiveles()).pedidos,
  ];
  if (!vencer.ok) {
    throw vencer.error instanceof Error ? vencer.error : new Error(String(vencer.error));
  }
  return { vencidos: vencer.pedidos, niveles };
}

export const COLAS_PEDIDOS_WEB = {
  minuto: {
    name: COLA_PEDIDOS_WEB,
    // Una a la vez; si falla, la del minuto siguiente la repite (las dos tareas son idempotentes).
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cronMinuto: CRON_PEDIDOS_WEB,
  limpiarClaves: {
    name: COLA_LIMPIAR_CLAVES,
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cronLimpiarClaves: CRON_LIMPIAR_CLAVES,
  zonaHoraria: "America/Lima",
} as const;
