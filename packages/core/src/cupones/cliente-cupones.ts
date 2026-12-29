import { cupon, cuponUso } from "@aspire/db/schema";
import { and, count, eq, gt, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";
import { filaACupon } from "./servicio";
import type { DocumentoCupon, UsoCupon } from "./tipos";
import { cuponesReutilizables } from "./uso";

/**
 * F10: los usos de cupón de la ficha absorbida pasan a la que queda (clientes no toca la tabla
 * de cupones). El documento de cada uso no cambia: es el que se dio al usarlo. Devuelve los ids.
 */
export async function moverUsosDeCuponDeCliente(
  tx: Ejecutor,
  origenId: string,
  destinoId: string,
): Promise<string[]> {
  const filas = await tx
    .update(cuponUso)
    .set({ clienteId: destinoId })
    .where(eq(cuponUso.clienteId, origenId))
    .returning({ id: cuponUso.id });
  return filas.map((f) => f.id).sort();
}

/** Con qué se buscan los usos de una persona (clientes.md 14.8, C22). */
export interface UsosDePersona {
  clienteIds: readonly string[];
  documentos: readonly DocumentoCupon[];
  pedidoWebIds: readonly string[];
}

/** Los usos que aún guardan un documento, por ficha, por documento o por pedido web. */
function usosConDocumento(p: UsosDePersona): SQL | null {
  const condiciones = [
    ...(p.clienteIds.length > 0 ? [inArray(cuponUso.clienteId, [...p.clienteIds])] : []),
    ...(p.pedidoWebIds.length > 0 ? [inArray(cuponUso.pedidoWebId, [...p.pedidoWebIds])] : []),
    ...p.documentos.map(
      (d) =>
        sql`(${cuponUso.tipoDocumento} = ${d.tipo} and upper(${cuponUso.numeroDocumento}) = ${d.numero.trim().toUpperCase()})`,
    ),
  ];
  return condiciones.length === 0
    ? null
    : and(isNotNull(cuponUso.numeroDocumento), or(...condiciones))!;
}

/** C22: borra el documento de sus usos. El cupón, el descuento y las fechas quedan. */
export async function borrarDocumentoDeUsos(tx: Ejecutor, p: UsosDePersona): Promise<number> {
  const donde = usosConDocumento(p);
  if (!donde) return 0;
  const filas = await tx
    .update(cuponUso)
    .set({ tipoDocumento: null, numeroDocumento: null })
    .where(donde)
    .returning({ id: cuponUso.id });
  return filas.length;
}

/** C23: los códigos que la persona podría volver a usar al borrarse su documento. */
export async function cuponesReutilizablesDe(
  tx: Ejecutor,
  p: UsosDePersona,
  ahora: Date,
): Promise<string[]> {
  const donde = usosConDocumento(p);
  if (!donde) return [];
  const usos = await tx.select().from(cuponUso).where(donde);
  const ids = [...new Set(usos.map((u) => u.cuponId))];
  if (ids.length === 0) return [];
  const cupones = await tx.select().from(cupon).where(inArray(cupon.id, ids)).orderBy(cupon.codigo);
  const vivos = await tx
    .select({ cuponId: cuponUso.cuponId, usos: count() })
    .from(cuponUso)
    .where(
      and(
        inArray(cuponUso.cuponId, ids),
        or(
          eq(cuponUso.estado, "consumido"),
          and(eq(cuponUso.estado, "reservado"), gt(cuponUso.venceEn, ahora)),
        ),
      ),
    )
    .groupBy(cuponUso.cuponId);
  return cuponesReutilizables(
    cupones.map((c) => ({
      cupon: filaACupon(c),
      usosDeLaPersona: usos.filter((u) => u.cuponId === c.id) satisfies UsoCupon[],
      usosVivos: vivos.find((v) => v.cuponId === c.id)?.usos ?? 0,
    })),
    ahora,
  );
}
