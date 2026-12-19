import { sql } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

/**
 * Los documentos de las fichas unidas con la de este documento (clientes.md, F17): la que queda y
 * las que se le unieron, sin el documento propio. Lo usa el límite de cupón por documento (FC-14).
 * Va por la función de la 0050 porque la API valida cupones y no lee la tabla de clientes.
 */
export async function documentosUnidosA(
  db: Ejecutor,
  documento: { tipo: string; numero: string },
): Promise<{ tipo: string; numero: string }[]> {
  const filas = await db.execute<{ tipo_documento: string; numero_documento: string }>(
    sql`select tipo_documento, numero_documento
      from erp.documentos_unidos(${documento.tipo.trim()}::text, ${documento.numero.trim()}::text)`,
  );
  return [...filas].map((f) => ({ tipo: f.tipo_documento, numero: f.numero_documento }));
}
