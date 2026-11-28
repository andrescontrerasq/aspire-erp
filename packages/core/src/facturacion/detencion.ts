// Cuándo un comprobante sigue detenido, en SQL y en código (docs/modulos/facturacion.md, sección 8,
// punto 5; E2b). Uno detenido por la cuenta (`pausar_cola`) deja de estarlo cuando el admin
// reanuda la cola después de su último intento (Andrés, 2026-11-28): lo usan la revisión del
// worker, `procesarComprobante` y la lista de comprobantes, para que los tres digan lo mismo.
import { colaFacturacion, DETENCIONES_ENVIO_SUNAT } from "@aspire/db/schema";
import { sql, type SQL } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";
import { DETENCIONES_DE_LA_CUENTA } from "./avisos";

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
