import { z } from "zod";

/** Dinero en el contrato: texto con exactamente 2 decimales (`"59.90"`), nunca un número. */
export const Monto = z.string().regex(/^\d+\.\d{2}$/, "Monto con 2 decimales, como texto");

/** Lo que ve la clienta del stock: un nivel, nunca la cantidad (sección 4.6). */
export const NivelDisponibilidad = z.enum(["disponible", "ultimas", "agotado"]);

/** `Idempotency-Key` de `POST /v1/pedidos`. */
export const ClaveIdempotencia = z.uuid();

export const Uuid = z.uuid();

/** Fecha y hora en UTC, por ejemplo `2026-12-01T15:04:05.123Z`. */
export const FechaHora = z.iso.datetime();

/** Número de pedido web, por ejemplo `PW-000001`. */
export const NumeroPedidoWeb = z.string().regex(/^PW-\d{6}$/);
