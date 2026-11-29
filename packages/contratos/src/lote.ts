import { z } from "zod";
import { Uuid } from "./comunes";
import { esquemaEvento } from "./eventos";

// Envío de eventos por lotes al `POST /api/eventos` de la tienda (docs/modulos/tienda.md,
// sección 4.5: hasta 100 por envío). La tienda contesta qué pasó con cada evento.

export const MAX_EVENTOS_POR_LOTE = 100;

/** Lo que el ERP envía. Un evento que no cumple el contrato invalida el lote entero. */
export const solicitudEventos = z
  .strictObject({
    eventos: z.array(esquemaEvento).min(1).max(MAX_EVENTOS_POR_LOTE),
  })
  .refine((l) => new Set(l.eventos.map((e) => e.id)).size === l.eventos.length, {
    message: "Un lote no puede repetir el id de un evento",
    path: ["eventos"],
  });

/**
 * Lo que contesta la tienda, un resultado por evento:
 * - `aplicado`: se guardó.
 * - `duplicado`: ese `id` ya se había procesado (200 sin hacer nada, sección 4.4).
 * - `ignorado`: llegó una `version` menor o igual a la ya aplicada.
 * - `rechazado`: no pasa el esquema; el ERP no lo reintenta y lo marca `fallido`.
 */
export const respuestaEventos = z.strictObject({
  resultados: z
    .array(
      z.strictObject({
        id: Uuid,
        resultado: z.enum(["aplicado", "duplicado", "ignorado", "rechazado"]),
        /** Motivo corto de un rechazo, sin datos personales. */
        motivo: z.string().max(200).optional(),
      }),
    )
    .min(1)
    .max(MAX_EVENTOS_POR_LOTE),
});

export type SolicitudEventos = z.infer<typeof solicitudEventos>;
export type RespuestaEventos = z.infer<typeof respuestaEventos>;
