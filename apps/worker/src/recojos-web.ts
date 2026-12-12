// Tareas del recojo del pedido web (docs/modulos/pago-web.md, P12, DW-05 a DW-07; correo.md CO-08;
// entrega 5.2a). Cada minuto:
// 1. los recojos sin retirar desde las 22:00 del día 7 se cancelan solos: nota de crédito 01,
//    stock de vuelta, devolución por la pasarela y correo (sin usuario, ADR 0021);
// 2. los que llegaron al día 5 a las 10:00 reciben su recordatorio, una sola vez.
// Primero se cancela: un recojo vencido no recibe recordatorio.
//
// La regla vive en `core`; aquí solo se programa y se cuenta. Los registros llevan ids y cuántos,
// nunca datos de la clienta.

export const COLA_RECOJOS_WEB = "pedidos_web_recojos";

export const COLAS_RECOJOS_WEB = {
  minuto: {
    name: COLA_RECOJOS_WEB,
    // Una a la vez; si falla, la del minuto siguiente la repite (las dos tareas son idempotentes).
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cronMinuto: "* * * * *",
} as const;

export interface DependenciasRecojosWeb {
  cancelar: () => Promise<{ cancelados: number; errores: number }>;
  recordar: () => Promise<{ recordados: number }>;
}

/**
 * Un trabajo del minuto. Si cancelar falla, el recordatorio igual corre (no manda nada a un recojo
 * vencido: lo filtra `core`) y el error se lanza al final.
 */
export async function manejarRecojosWeb(
  deps: DependenciasRecojosWeb,
): Promise<{ cancelados: number; errores: number; recordados: number }> {
  const cancelar = await deps.cancelar().then(
    (r) => ({ ok: true as const, ...r }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  const { recordados } = await deps.recordar();
  if (!cancelar.ok) {
    throw cancelar.error instanceof Error ? cancelar.error : new Error(String(cancelar.error));
  }
  return { cancelados: cancelar.cancelados, errores: cancelar.errores, recordados };
}
