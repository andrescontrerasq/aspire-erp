// Tareas del pago web y del correo (docs/modulos/pago-web.md, reglas 5 y 9; correo.md, reglas 2,
// 3 y 7; entrega 5.1b):
// - cada 5 segundos: los avisos de la pasarela que guardó la API se procesan (venta, pago tardío,
//   pago doble, rechazo o «a revisar»). La clienta ve «Procesando pago» unos segundos (P2).
// - cada minuto: las devoluciones `pendiente` se piden a la pasarela (3 intentos, DW-09) y los
//   correos `pendiente` se mandan con su `Idempotency-Key` y sus reintentos (CO-04, CO-05).
// - cada día: se borra el destinatario de los correos enviados hace más de 180 días (CO-12).
//
// La regla vive en `core`; aquí solo se programa y se cuenta. Los registros llevan ids, tipos,
// estados y cuántos; nunca el correo, el nombre, el documento ni datos de la tarjeta (CO-11, PG-14).

export const COLA_DEVOLUCIONES_WEB = "pagos_web_devoluciones";
export const COLA_CORREOS = "correos_enviar";
export const COLA_DESTINATARIOS = "correos_borrar_destinatarios";

/** Cada cuánto se miran los avisos guardados («en segundos», regla 5). */
export const INTERVALO_AVISOS_MS = 5_000;

export const COLAS_PAGOS_WEB = {
  devoluciones: {
    name: COLA_DEVOLUCIONES_WEB,
    // Una a la vez; si falla, la del minuto siguiente la repite (cada fila lleva sus intentos).
    options: { policy: "exclusive", retryLimit: 0 },
  },
  correos: {
    name: COLA_CORREOS,
    options: { policy: "exclusive", retryLimit: 0 },
  },
  destinatarios: {
    name: COLA_DESTINATARIOS,
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cronMinuto: "* * * * *",
  /** Cada día a las 4:30 a. m. de Lima, después de la limpieza de claves. */
  cronDestinatarios: "30 4 * * *",
  zonaHoraria: "America/Lima",
} as const;

type Registro = (linea: string) => void;

export interface DependenciasAvisos {
  procesar: () => Promise<{ procesados: number; resultados: Partial<Record<string, number>> }>;
  registro: Registro;
}

/** Un paso de avisos: procesa lo pendiente y registra cuántos de cada resultado. */
export async function manejarAvisos(deps: DependenciasAvisos): Promise<number> {
  const { procesados, resultados } = await deps.procesar();
  if (procesados > 0) {
    const detalle = Object.entries(resultados)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([resultado, n]) => `${resultado}=${String(n)}`)
      .join(", ");
    deps.registro(`[pagos-web] ${String(procesados)} aviso(s) procesado(s): ${detalle}.`);
    // «A revisar» y «doble» los mira el admin (P5, P6, P18): queda una alerta en el registro.
    const revisar = (resultados.a_revisar ?? 0) + (resultados.doble ?? 0);
    if (revisar > 0) {
      deps.registro(`[alerta] ${String(revisar)} pago(s) web para revisar en el ERP.`);
    }
  }
  return procesados;
}

/**
 * Corre `paso` cada `intervaloMs` sin solaparse: si un paso tarda más que el intervalo, el
 * siguiente espera. Un error se registra (limpio, con `alFallar`) y el siguiente paso lo reintenta.
 * Devuelve cómo detenerlo.
 */
export function repetirCada(
  paso: () => Promise<unknown>,
  intervaloMs: number,
  alFallar: (error: unknown) => void,
): { detener: () => Promise<void> } {
  let corriendo: Promise<void> | null = null;
  const temporizador = setInterval(() => {
    if (corriendo) return;
    corriendo = paso()
      .then(
        () => undefined,
        (error: unknown) => {
          alFallar(error);
        },
      )
      .finally(() => {
        corriendo = null;
      });
  }, intervaloMs);
  return {
    detener: async () => {
      clearInterval(temporizador);
      await corriendo;
    },
  };
}
