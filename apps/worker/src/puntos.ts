// Vencimiento de puntos (docs/modulos/puntos.md, reglas 23 a 25): una vez al día vence el saldo
// de las cuentas con más de 12 meses sin comprar y encola el aviso de los 30 días. La regla vive
// en `core` (`vencerPuntos`); aquí solo se programa y se cuenta, sin datos de clientes.

export const COLA_VENCER_PUNTOS = "vencer_puntos";
/** Cada día a las 2 a. m. de Lima: vence con la fecha del día y el aviso sale temprano. */
export const CRON_VENCER_PUNTOS = "0 2 * * *";

export interface ResumenVencimientoPuntos {
  vencidas: number;
  puntosVencidos: number;
  avisos: number;
}

export interface DependenciasPuntos {
  vencer: () => Promise<ResumenVencimientoPuntos>;
}

export async function manejarVencerPuntos(
  deps: DependenciasPuntos,
): Promise<ResumenVencimientoPuntos> {
  return deps.vencer();
}

export const COLAS_PUNTOS = {
  vencer: {
    name: COLA_VENCER_PUNTOS,
    // Una a la vez; si falla, la del día siguiente vence lo atrasado con su fecha (regla 25).
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cron: CRON_VENCER_PUNTOS,
  zonaHoraria: "America/Lima",
} as const;
