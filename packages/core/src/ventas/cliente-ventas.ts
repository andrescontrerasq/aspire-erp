import { aprobacion, comprobante, devolucion, venta, ventaPago } from "@aspire/db/schema";
import { and, count, eq, gt, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";

/** Si el cliente tiene al menos una venta (el módulo de clientes no toca la tabla de ventas). */
export async function clienteTieneVentas(db: Ejecutor, clienteId: string): Promise<boolean> {
  const [fila] = await db
    .select({ id: venta.id })
    .from(venta)
    .where(eq(venta.clienteId, clienteId))
    .limit(1);
  return fila !== undefined;
}

/** Ventas no anuladas a nombre de la ficha (F2: propone como ficha que queda la de más compras). */
export async function comprasDeCliente(db: Ejecutor, clienteId: string): Promise<number> {
  const [fila] = await db
    .select({ n: count() })
    .from(venta)
    .where(and(eq(venta.clienteId, clienteId), ne(venta.estado, "anulada")));
  return fila?.n ?? 0;
}

/** Aprobaciones aún pendientes y vigentes de estas fichas (bloquean la fusión, F6). */
export async function aprobacionesPendientesDeClientes(
  db: Ejecutor,
  clienteIds: readonly string[],
  ahora: Date,
): Promise<number> {
  if (clienteIds.length === 0) return 0;
  const [fila] = await db
    .select({ n: count() })
    .from(aprobacion)
    .where(
      and(
        inArray(aprobacion.clienteId, [...clienteIds]),
        eq(aprobacion.estado, "pendiente"),
        or(isNull(aprobacion.venceEn), gt(aprobacion.venceEn, ahora)),
      ),
    );
  return fila?.n ?? 0;
}

/** F10: las aprobaciones de la ficha absorbida pasan a la que queda. Devuelve los ids movidos. */
export async function moverAprobacionesDeCliente(
  tx: Ejecutor,
  origenId: string,
  destinoId: string,
): Promise<string[]> {
  const filas = await tx
    .update(aprobacion)
    .set({ clienteId: destinoId })
    .where(eq(aprobacion.clienteId, origenId))
    .returning({ id: aprobacion.id });
  return filas.map((f) => f.id).sort();
}

/**
 * Saldo vivo de las notas de crédito de estas fichas: vigentes y sin usar (clientes.md, sección
 * 14, C5). En soles, como texto con 2 decimales.
 */
export async function saldoNotasVigentesDeClientes(
  db: Ejecutor,
  clienteIds: readonly string[],
  ahora: Date,
): Promise<string> {
  if (clienteIds.length === 0) return "0.00";
  const [fila] = await db
    .select({ total: sql<string>`coalesce(sum(${comprobante.total}), 0)::numeric(14,2)::text` })
    .from(comprobante)
    .innerJoin(devolucion, eq(devolucion.id, comprobante.devolucionId))
    .innerJoin(venta, eq(venta.id, devolucion.ventaId))
    .where(
      and(
        eq(comprobante.tipoDocumento, "07"),
        inArray(venta.clienteId, [...clienteIds]),
        gt(devolucion.saldoVenceEn, ahora),
        notExists(
          db
            .select({ uno: sql`1` })
            .from(ventaPago)
            .where(eq(ventaPago.comprobanteId, comprobante.id)),
        ),
      ),
    );
  return fila?.total ?? "0.00";
}
