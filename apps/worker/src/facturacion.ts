// Colas de facturación electrónica (docs/modulos/facturacion.md, secciones 5 y 6; entrega D3).
//
// - `emitir_comprobante`: un trabajo por comprobante (política `stately` con su id como clave:
//   uno en cola y uno activo a la vez). Llama a `procesarComprobante` de `core` y hace lo que
//   decide `accionDelWorker`: terminar, volver a encolar con su espera, alertar o pausar.
// - `conciliar_comprobantes`: cada minuto encola los comprobantes sin terminar y sin intento
//   reciente (`listarPorConciliar`). Es la bandeja de salida: la venta no publica trabajos.
// - Cola pausada (E2b): la pausa vive en la base (`cola_facturacion`). Los dos manejadores la leen
//   antes de hacer nada; un trabajo tomado con la cola pausada termina sin enviar y la revisión lo
//   vuelve a encolar cuando el admin la reanuda desde el ERP.
//
// Los registros solo llevan el id del comprobante y el motivo: nunca el documento ni datos de la
// cliente, ni la ruta o el token de Nubefact.
import {
  accionDelWorker,
  COLA_CONCILIAR_COMPROBANTES,
  COLA_EMITIR_COMPROBANTE,
  CRON_CONCILIAR,
  MINUTOS_SIN_INTENTO,
  type MotivoDetencion,
  type ResultadoEnvio,
} from "@aspire/core";
import { z } from "zod";

const datosEmitir = z.object({ comprobanteId: z.uuid() });

export type DatosEmitir = z.infer<typeof datosEmitir>;

/** Lo que usan los manejadores de pg-boss; así se prueban sin base. */
export interface Encolador {
  send(
    name: string,
    data: DatosEmitir,
    options: { singletonKey: string; startAfter?: number },
  ): Promise<string | null>;
}

export interface DependenciasFacturacion {
  cola: Encolador;
  procesar: (comprobanteId: string) => Promise<ResultadoEnvio>;
  listarPorConciliar: (entrada: {
    ahora: Date;
    minutos: number;
    creadosDesde: Date;
  }) => Promise<{ comprobanteId: string }[]>;
  /** `FACTURACION_DESDE`: lo creado antes no se toca. */
  creadosDesde: Date;
  /** Avisa a admin y contador. Hoy, un registro de error (las alertas por correo llegan después). */
  alertar: (comprobanteId: string, motivo: MotivoDetencion) => void;
  /** Guarda la pausa en la base: nada se envía hasta que el admin la reanude desde el ERP. */
  pausar: (comprobanteId: string, motivo: MotivoDetencion) => Promise<void>;
  /** Lee la pausa de la base en cada trabajo y en cada revisión. */
  colaPausada: () => Promise<boolean>;
  ahora?: () => Date;
}

export function encolar(cola: Encolador, comprobanteId: string, esperaSegundos = 0) {
  return cola.send(
    COLA_EMITIR_COMPROBANTE,
    { comprobanteId },
    esperaSegundos > 0
      ? { singletonKey: comprobanteId, startAfter: esperaSegundos }
      : { singletonKey: comprobanteId },
  );
}

/**
 * Procesa un trabajo de emisión. Un error de base o un comprobante que no existe no se traga:
 * se propaga y pg-boss reintenta el trabajo (y lo deja fallido al agotar sus reintentos).
 */
export async function manejarEmitir(deps: DependenciasFacturacion, datos: unknown): Promise<void> {
  const { comprobanteId } = datosEmitir.parse(datos);
  if (await deps.colaPausada()) return;
  const r = await deps.procesar(comprobanteId);
  const accion = accionDelWorker(r.siguiente);
  switch (accion.tipo) {
    case "terminar":
      return;
    case "encolar":
      await encolar(deps.cola, comprobanteId, accion.esperaSegundos);
      return;
    case "alertar":
      deps.alertar(comprobanteId, accion.motivo);
      return;
    case "pausar":
      await deps.pausar(comprobanteId, accion.motivo);
      return;
  }
}

/** Encola los comprobantes sin terminar. Los que ya tienen un trabajo esperando no se duplican. */
export async function manejarConciliar(deps: DependenciasFacturacion): Promise<number> {
  if (await deps.colaPausada()) return 0;
  const ahora = deps.ahora?.() ?? new Date();
  const lista = await deps.listarPorConciliar({
    ahora,
    minutos: MINUTOS_SIN_INTENTO,
    creadosDesde: deps.creadosDesde,
  });
  let encolados = 0;
  for (const { comprobanteId } of lista) {
    if ((await encolar(deps.cola, comprobanteId)) !== null) encolados += 1;
  }
  return encolados;
}

export const COLAS_FACTURACION = {
  emitir: {
    name: COLA_EMITIR_COMPROBANTE,
    // Los reintentos ante Nubefact los decide `core` (espera creciente y tope); los de pg-boss
    // son solo para un fallo del propio worker (la base no responde).
    options: { policy: "stately", retryLimit: 5, retryDelay: 30, retryBackoff: true },
  },
  conciliar: {
    name: COLA_CONCILIAR_COMPROBANTES,
    options: { policy: "exclusive", retryLimit: 0 },
  },
  cron: CRON_CONCILIAR,
} as const;
