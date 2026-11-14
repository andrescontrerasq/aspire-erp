// Montos de la liberación de compras (docs/modulos/compras.md, sección 5). Solo el admin los
// cambia; el cambio rige para las compras que se envíen a liberación después.
import { obtenerDb } from "@aspire/db";
import { politicaLiberacionCompra } from "@aspire/db/schema";
import { asc } from "drizzle-orm";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import type { PoliticaLiberacion } from "./liberacion";
import { esquemaPoliticaLiberacion } from "./proveedores";

/**
 * Lee los montos vigentes. Para los servicios de compras (dentro de su transacción); las
 * pantallas usan `obtenerPoliticaLiberacion`.
 */
export async function leerPoliticaLiberacion(db: Ejecutor): Promise<PoliticaLiberacion> {
  const filas = await db
    .select({
      nivel: politicaLiberacionCompra.nivel,
      montoHasta: politicaLiberacionCompra.montoHasta,
    })
    .from(politicaLiberacionCompra)
    .orderBy(asc(politicaLiberacionCompra.nivel));
  const limiteNivel1 = filas.find((f) => f.nivel === 1)?.montoHasta;
  const limiteNivel2 = filas.find((f) => f.nivel === 2)?.montoHasta;
  if (limiteNivel1 === undefined || limiteNivel2 === undefined) {
    throw new Error("Faltan los montos de liberación de compras: corre pnpm db:seed.");
  }
  return { limiteNivel1, limiteNivel2 };
}

export async function obtenerPoliticaLiberacion(actor: Actor): Promise<PoliticaLiberacion> {
  autorizar(actor, "maestros.gestionar");
  return leerPoliticaLiberacion(obtenerDb());
}

export async function cambiarPoliticaLiberacion(
  actor: Actor,
  entrada: PoliticaLiberacion,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  const datos = esquemaPoliticaLiberacion.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    // Bloquea las filas: dos cambios simultáneos no se pisan.
    await tx.select().from(politicaLiberacionCompra).for("update");
    const antes = await leerPoliticaLiberacion(tx);
    for (const [nivel, montoHasta] of [
      [1, datos.limiteNivel1],
      [2, datos.limiteNivel2],
    ] as const) {
      await tx
        .insert(politicaLiberacionCompra)
        .values({ nivel, montoHasta })
        .onConflictDoUpdate({
          target: politicaLiberacionCompra.nivel,
          set: { montoHasta, updatedAt: new Date() },
        });
    }
    const despues = await leerPoliticaLiberacion(tx);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "politica_liberacion_compra",
      antes,
      despues,
      ip,
    });
  });
}
