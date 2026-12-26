// Cuándo un comprobante sigue detenido, en SQL y en código (docs/modulos/facturacion.md, sección 8,
// punto 5; E2b). Uno detenido por la cuenta (`pausar_cola`) deja de estarlo cuando el admin
// reanuda la cola después de su último intento (Andrés, 2026-11-28): lo usan la revisión del
// worker, `procesarComprobante` y la lista de comprobantes, para que los tres digan lo mismo.
import { colaFacturacion, DETENCIONES_ENVIO_SUNAT } from "@aspire/db/schema";
import { sql, type SQL } from "drizzle-orm";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { DETENCIONES_DE_LA_CUENTA } from "./avisos";
import type { MotivoDetencion } from "./servicio-envio";

const lista = (valores: readonly string[]) =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );

/**
 * Condición SQL «el último intento detiene el comprobante». `alias` es la fila del último intento
 * (`siguiente` y `created_at` de `envio_sunat`). Con un intento nulo da nulo: usar `coalesce`.
 */
export function ultimoIntentoDetiene(alias: string): SQL {
  const u = sql.raw(alias);
  return sql`(${u}.siguiente in (${lista(DETENCIONES_ENVIO_SUNAT)})
    and not (${u}.siguiente in (${lista(DETENCIONES_DE_LA_CUENTA)})
      and ${u}.created_at <= coalesce(
        (select ${colaFacturacion.reanudadaEn} from ${colaFacturacion}), '-infinity'::timestamptz)))`;
}

/** Cuándo se reanudó la cola por última vez; `null` si nunca. */
export async function leerReanudadaEn(db: Ejecutor): Promise<Date | null> {
  const [fila] = await db
    .select({ reanudadaEn: colaFacturacion.reanudadaEn })
    .from(colaFacturacion);
  return fila?.reanudadaEn ?? null;
}

/** Si la cola está pausada ahora. */
export async function colaPausadaEn(db: Ejecutor): Promise<boolean> {
  const [fila] = await db.select({ pausada: colaFacturacion.pausada }).from(colaFacturacion);
  return fila?.pausada ?? false;
}

/** Qué la pausó: un comprobante o una guía de remisión (la cuenta de Nubefact es una sola). */
export type CausaPausa = { motivo: MotivoDetencion } & (
  | { comprobanteId: string; guiaRemisionId?: undefined }
  | { guiaRemisionId: string; comprobanteId?: undefined }
);

/**
 * Pausa la cola dentro de `tx`. Si ya estaba pausada no cambia nada: el primer motivo, comprobante
 * y hora son los que sirven para revisar. Devuelve si la pausó ahora.
 */
export async function pausarColaEn(tx: Ejecutor, entrada: CausaPausa): Promise<boolean> {
  const documento = {
    comprobanteId: entrada.comprobanteId ?? null,
    guiaRemisionId: entrada.guiaRemisionId ?? null,
  };
  const filas = await tx
    .insert(colaFacturacion)
    .values({
      pausada: true,
      motivo: entrada.motivo,
      ...documento,
      pausadaEn: sql`now()`,
    })
    .onConflictDoUpdate({
      target: colaFacturacion.unica,
      set: {
        pausada: true,
        motivo: entrada.motivo,
        ...documento,
        pausadaEn: sql`now()`,
        updatedAt: sql`now()`,
      },
      setWhere: sql`not ${colaFacturacion.pausada}`,
    })
    .returning({ id: colaFacturacion.id });
  const fila = filas[0];
  if (!fila) return false;
  await registrarAuditoria(tx, {
    usuarioId: null,
    accion: "modificar",
    entidad: "cola_facturacion",
    entidadId: fila.id,
    antes: { pausada: false },
    despues: { pausada: true, motivo: entrada.motivo, ...documento },
  });
  return true;
}
