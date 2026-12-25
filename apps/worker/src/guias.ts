// Cola `emitir_guia`: las guías de remisión de las transferencias (docs/modulos/facturacion.md,
// 13.8; entrega G3).
//
// Cuándo le toca a cada guía está en la base (`proximo_intento_en`), no en pg-boss: cada 5 s se
// encolan las que llegaron a su hora, un trabajo por guía (`stately` con su id como clave). Hay
// alguien esperando con la mercadería lista, así que no espera a la revisión de cada minuto.
//
// Respeta la pausa común con los comprobantes: pausada, no envía nada; al reanudar, siguen solas.
// Antes de `GUIA_REMISION_DESDE` no toca ninguna guía.
//
// Los registros solo llevan el id de la guía y el motivo: nunca el cuerpo, que tiene los datos del
// conductor.
import { COLA_EMITIR_GUIA, type ResultadoEnvioGuia } from "@aspire/core";
import { z } from "zod";

const datosGuia = z.object({ guiaId: z.uuid() });
export type DatosGuia = z.infer<typeof datosGuia>;

export interface DependenciasGuias {
  cola: {
    send(name: string, data: DatosGuia, options: { singletonKey: string }): Promise<string | null>;
  };
  procesar: (guiaId: string) => Promise<ResultadoEnvioGuia>;
  listar: (entrada: { ahora: Date }) => Promise<{ guiaId: string }[]>;
  alertar: (guiaId: string, motivo: string) => void;
  /** Lee la pausa de la base en cada revisión y en cada trabajo. */
  colaPausada: () => Promise<boolean>;
  /** `GUIA_REMISION_DESDE`. */
  activa: (ahora: Date) => boolean;
  ahora?: () => Date;
}

const puedeEnviar = async (deps: DependenciasGuias, ahora: Date) =>
  deps.activa(ahora) && !(await deps.colaPausada());

/** Encola las guías a las que ya les toca. Las que tienen un trabajo esperando no se duplican. */
export async function encolarGuias(deps: DependenciasGuias): Promise<number> {
  const ahora = deps.ahora?.() ?? new Date();
  if (!(await puedeEnviar(deps, ahora))) return 0;
  let encoladas = 0;
  for (const { guiaId } of await deps.listar({ ahora })) {
    const trabajo = await deps.cola.send(COLA_EMITIR_GUIA, { guiaId }, { singletonKey: guiaId });
    if (trabajo !== null) encoladas += 1;
  }
  return encoladas;
}

/** Un trabajo: `core` decide si emite o consulta, guarda el resultado y pausa la cola si toca. */
export async function manejarGuia(deps: DependenciasGuias, datos: unknown): Promise<void> {
  const { guiaId } = datosGuia.parse(datos);
  if (!(await puedeEnviar(deps, deps.ahora?.() ?? new Date()))) return;
  const r = await deps.procesar(guiaId);
  if (r.siguiente.tipo === "detenido") deps.alertar(guiaId, r.siguiente.motivo);
  if (r.dosGuias) deps.alertar(guiaId, "dos_guias");
}

export const INTERVALO_GUIAS_MS = 5_000;

export const COLAS_GUIAS = {
  emitir: {
    name: COLA_EMITIR_GUIA,
    // Sin reintentos de pg-boss: si el worker falla, la guía sigue en la base con su hora y la
    // siguiente revisión la vuelve a encolar.
    options: { policy: "stately", retryLimit: 0 },
  },
} as const;
