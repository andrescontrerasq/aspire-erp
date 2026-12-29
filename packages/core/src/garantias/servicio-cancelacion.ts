// Lo que el derecho de cancelación necesita de los casos de garantía (docs/modulos/clientes.md,
// sección 14.8, C24 a C26; migración 0064): clientes no toca la tabla. Del caso se borran el nombre
// y el teléfono; la venta, el producto, la falla, la resolución y los costos quedan.
import { obtenerDb } from "@aspire/db";
import { garantiaCaso } from "@aspire/db/schema";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import type { Tx } from "../catalogo/productos";
import {
  DIAS_BORRADO_CASO_GARANTIA,
  fechaBorradoCaso,
  tocaBorrar,
} from "../clientes/cancelacion-web";
import type { EstadoCaso } from "./reglas";

export interface CasoConContacto {
  id: string;
  numero: string;
  estado: EstadoCaso;
}

/** Bloquea y devuelve los casos que aún guardan un contacto, por ficha o por número de caso. */
export async function bloquearCasosDePersona(
  tx: Tx,
  persona: { clienteIds: readonly string[]; casoNumero: string | null },
): Promise<CasoConContacto[]> {
  const condiciones = [
    ...(persona.clienteIds.length > 0
      ? [inArray(garantiaCaso.clienteId, [...persona.clienteIds])]
      : []),
    ...(persona.casoNumero ? [eq(garantiaCaso.numero, persona.casoNumero)] : []),
  ];
  if (condiciones.length === 0) return [];
  return tx
    .select({ id: garantiaCaso.id, numero: garantiaCaso.numero, estado: garantiaCaso.estado })
    .from(garantiaCaso)
    .where(and(isNull(garantiaCaso.contactoBorradoEn), or(...condiciones)))
    .orderBy(asc(garantiaCaso.id))
    .for("update");
}

/** El caso de ese número, para registrar una solicitud sin ficha (C16). */
export async function casoPorNumero(
  tx: Ejecutor,
  numero: string,
): Promise<{ id: string; clienteId: string | null } | null> {
  const [c] = await tx
    .select({ id: garantiaCaso.id, clienteId: garantiaCaso.clienteId })
    .from(garantiaCaso)
    .where(eq(garantiaCaso.numero, numero));
  return c ?? null;
}

/** C25: borra el nombre y el teléfono. La base solo lo admite con el caso cerrado o anulado. */
export async function borrarContactoDeCasos(
  tx: Ejecutor,
  ids: readonly string[],
  ahora: Date,
): Promise<number> {
  if (ids.length === 0) return 0;
  const filas = await tx
    .update(garantiaCaso)
    .set({ contactoNombre: null, contactoTelefono: null, contactoBorradoEn: ahora })
    .where(and(inArray(garantiaCaso.id, [...ids]), isNull(garantiaCaso.contactoBorradoEn)))
    .returning({ id: garantiaCaso.id });
  return filas.length;
}

const DIA_MS = 24 * 60 * 60_000;

/** C26: borra el contacto de los casos cerrados o anulados que ya cumplieron su plazo. */
export async function borrarContactosVencidos(
  opciones: { ahora?: Date; soloContar?: boolean; lote?: number } = {},
): Promise<{ casos: number }> {
  const ahora = opciones.ahora ?? new Date();
  const lote = opciones.lote ?? 200;
  const corte = new Date(ahora.getTime() - (DIAS_BORRADO_CASO_GARANTIA - 1) * DIA_MS);
  const terminado = sql<Date | null>`coalesce(${garantiaCaso.cerradoEn}, ${garantiaCaso.anuladoEn})`;
  let casos = 0;
  let desde: string | null = null;
  for (;;) {
    const ultimo: string | null = await obtenerDb().transaction(async (tx) => {
      const filas = await tx
        .select({
          id: garantiaCaso.id,
          estado: garantiaCaso.estado,
          cerradoEn: garantiaCaso.cerradoEn,
          anuladoEn: garantiaCaso.anuladoEn,
        })
        .from(garantiaCaso)
        .where(
          and(
            isNull(garantiaCaso.contactoBorradoEn),
            inArray(garantiaCaso.estado, ["cerrado", "anulado"]),
            lte(terminado, corte.toISOString()),
            desde ? gt(garantiaCaso.id, desde) : undefined,
          ),
        )
        .orderBy(asc(garantiaCaso.id))
        .limit(lote)
        .for("update", { skipLocked: true });
      const ids = filas
        .filter((c) =>
          tocaBorrar(
            fechaBorradoCaso({ estado: c.estado, terminadoEn: c.cerradoEn ?? c.anuladoEn }),
            ahora,
          ),
        )
        .map((c) => c.id);
      casos += ids.length;
      if (!opciones.soloContar && ids.length > 0) {
        await borrarContactoDeCasos(tx, ids, ahora);
        await registrarAuditoria(tx, {
          usuarioId: null,
          accion: "anonimizar",
          entidad: "garantia_caso",
          despues: { automatico: true, casos: ids.length },
        });
      }
      return filas.length === lote ? filas[filas.length - 1]!.id : null;
    });
    if (!ultimo) return { casos };
    desde = ultimo;
  }
}
