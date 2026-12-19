// Lo que la caja necesita de las ventas de un turno (regla de oro 1: el módulo `caja` no toca las
// tablas de ventas, devoluciones ni aprobaciones; usa estas funciones). Sin autorización: las
// llama `caja` después de autorizar, dentro de su transacción.
import { aprobacion, devolucion, venta, ventaPago } from "@aspire/db/schema";
import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { Ejecutor } from "../auditoria";
import type { DatosResumenTurno } from "../caja/arqueo";

/**
 * Ventas del turno (con sus pagos vigentes: sin `reemplazado_en`) y reembolsos en caja. Las
 * anuladas vienen marcadas: no cuentan en lo esperado. La venta que regulariza un adelanto
 * (personalización) cuenta solo el saldo: el adelanto ya se contó en su propio turno.
 */
export async function ventasDelTurnoParaArqueo(
  db: Ejecutor,
  turnoId: string,
): Promise<Pick<DatosResumenTurno, "ventas" | "reembolsos">> {
  const ventas = await db
    .select({
      id: venta.id,
      total: sql<string>`(${venta.total} - ${venta.totalAnticipo})::numeric(14,2)::text`,
      estado: venta.estado,
    })
    .from(venta)
    .where(eq(venta.turnoCajaId, turnoId));
  const pagos =
    ventas.length === 0
      ? []
      : await db
          .select({
            ventaId: ventaPago.ventaId,
            medio: ventaPago.medioPago,
            monto: ventaPago.monto,
          })
          .from(ventaPago)
          .where(
            and(
              inArray(
                ventaPago.ventaId,
                ventas.map((v) => v.id),
              ),
              isNull(ventaPago.reemplazadoEn),
            ),
          );
  const reembolsos = await db
    .select({ medio: devolucion.reembolsoMedioPago, monto: devolucion.reembolsoMonto })
    .from(devolucion)
    .where(and(eq(devolucion.turnoCajaId, turnoId), isNotNull(devolucion.reembolsoMedioPago)));
  return {
    ventas: ventas.map((v) => ({
      total: v.total,
      anulada: v.estado === "anulada",
      pagos: pagos.filter((p) => p.ventaId === v.id).map(({ medio, monto }) => ({ medio, monto })),
    })),
    // La pasarela nunca devuelve desde un turno (solo la venta web, sin caja; ADR 0021).
    reembolsos: reembolsos.flatMap((r) =>
      r.medio && r.medio !== "pasarela" && r.monto ? [{ medio: r.medio, monto: r.monto }] : [],
    ),
  };
}

/**
 * Cantidad y total de las ventas no anuladas de cada turno (los turnos sin ventas no vienen). Sin
 * el adelanto ya regularizado, como en el arqueo.
 */
export async function ventasPorTurno(
  db: Ejecutor,
  turnoIds: readonly string[],
): Promise<Map<string, { cantidad: number; total: string }>> {
  if (turnoIds.length === 0) return new Map();
  const filas = await db
    .select({
      turnoId: venta.turnoCajaId,
      cantidad: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${venta.total} - ${venta.totalAnticipo}), 0)::numeric(14,2)::text`,
    })
    .from(venta)
    .where(and(inArray(venta.turnoCajaId, [...turnoIds]), ne(venta.estado, "anulada")))
    .groupBy(venta.turnoCajaId);
  return new Map(
    filas.flatMap((f) =>
      f.turnoId ? [[f.turnoId, { cantidad: f.cantidad, total: f.total }] as const] : [],
    ),
  );
}

/** Al cerrar el turno, las solicitudes «Por aprobar» que siguen pendientes en la caja vencen. */
export async function vencerSolicitudesDeCaja(
  db: Ejecutor,
  cajaId: string,
  ahora: Date,
): Promise<void> {
  await db
    .update(aprobacion)
    .set({ estado: "vencida", updatedAt: ahora })
    .where(and(eq(aprobacion.cajaId, cajaId), eq(aprobacion.estado, "pendiente")));
}
