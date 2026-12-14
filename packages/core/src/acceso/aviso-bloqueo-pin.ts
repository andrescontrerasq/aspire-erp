// Aviso del encabezado cuando se bloquea un PIN de aprobación (docs/modulos/pos.md, sección 7,
// «Bloqueo del PIN por caja», casos PC-7 a PC-9; aprobado el 2026-12-13): «5 PIN errados para
// Rosa en Caja 1, por Ana, 19:02».
// - Lo ven el admin (todos, también los de fuera de caja) y la encargada de esa tienda: quien tiene
//   `ventas.aprobar` en el local del bloqueo. Fuera de caja no hay local: solo el admin.
// - Cualquiera que lo ve lo marca como visto; deja de verse para todos y queda en la auditoría.
// **Revisión manual** (permisos).
import { obtenerDb } from "@aspire/db";
import { caja, pinIntento, usuario } from "@aspire/db/schema";
import { and, count, desc, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { registrarAuditoria } from "../auditoria";
import { localesPermitidos, type Actor } from "./permisos";

/** Cuántos bloqueos se nombran en el aviso; el resto solo se cuenta. */
export const MAX_BLOQUEOS_AVISO = 5;

export interface BloqueoPinAvisado {
  id: string;
  aprobador: string;
  /** Nombre de la caja; nulo si el PIN se pidió fuera de una caja («Quitar 2FA»). */
  caja: string | null;
  solicitante: string;
  bloqueadoEn: Date;
}

export interface AvisoBloqueoPin {
  total: number;
  /** Los más recientes, hasta `MAX_BLOQUEOS_AVISO`. */
  bloqueos: BloqueoPinAvisado[];
}

/** Bloqueos sin ver que el actor puede ver; `null` si no ve ninguno. */
function visiblesPara(actor: Actor, ahora: Date): SQL | null {
  const sinVer = and(isNotNull(pinIntento.bloqueadoEn), isNull(pinIntento.avisoVistoEn));
  const alcance = localesPermitidos(actor, "ventas.aprobar", ahora);
  if (alcance === "todos") return sinVer ?? null;
  if (alcance.length === 0) return null;
  return and(sinVer, inArray(pinIntento.localId, [...alcance])) ?? null;
}

/**
 * El aviso del encabezado; `null` para quien no aprueba en ninguna tienda y cuando no hay nada que
 * avisar. `aprobadores` limita la lectura (pruebas).
 */
export async function avisoBloqueoPin(
  actor: Actor,
  opciones: { ahora?: Date; aprobadores?: readonly string[] } = {},
): Promise<AvisoBloqueoPin | null> {
  const visibles = visiblesPara(actor, opciones.ahora ?? new Date());
  if (!visibles) return null;
  const filtro = opciones.aprobadores
    ? and(visibles, inArray(pinIntento.aprobadorId, [...opciones.aprobadores]))
    : visibles;
  const db = obtenerDb();
  const [cuenta] = await db.select({ n: count() }).from(pinIntento).where(filtro);
  const total = cuenta?.n ?? 0;
  if (total === 0) return null;
  const aprobador = alias(usuario, "aprobador");
  const solicitante = alias(usuario, "solicitante");
  const filas = await db
    .select({
      id: pinIntento.id,
      aprobador: aprobador.name,
      caja: caja.nombre,
      solicitante: solicitante.name,
      bloqueadoEn: pinIntento.bloqueadoEn,
    })
    .from(pinIntento)
    .innerJoin(aprobador, eq(aprobador.id, pinIntento.aprobadorId))
    .innerJoin(solicitante, eq(solicitante.id, pinIntento.bloqueoSolicitadoPor))
    .leftJoin(caja, eq(caja.id, pinIntento.cajaId))
    .where(filtro)
    .orderBy(desc(pinIntento.bloqueadoEn), desc(pinIntento.id))
    .limit(MAX_BLOQUEOS_AVISO);
  return {
    total,
    bloqueos: filas.map((f) => ({
      id: f.id,
      aprobador: f.aprobador,
      caja: f.caja,
      solicitante: f.solicitante,
      // El filtro exige `bloqueado_en`; el tipo de la columna sigue siendo opcional.
      bloqueadoEn: f.bloqueadoEn ?? new Date(0),
    })),
  };
}

const esquemaIds = z.array(z.uuid()).min(1).max(50);

/**
 * «Marcar como visto» los bloqueos del aviso (los ids que se mostraron, para no marcar uno que llegó
 * después). Solo marca los que el actor puede ver y siguen sin ver; devuelve cuántos.
 */
export async function marcarAvisoBloqueoPinVisto(
  actor: Actor,
  ids: readonly string[],
  opciones: { ip?: string | null; ahora?: Date } = {},
): Promise<{ marcados: number }> {
  const lista = esquemaIds.parse(ids);
  const ahora = opciones.ahora ?? new Date();
  const visibles = visiblesPara(actor, ahora);
  if (!visibles) return { marcados: 0 };
  return obtenerDb().transaction(async (tx) => {
    const marcados = await tx
      .update(pinIntento)
      .set({ avisoVistoEn: ahora, avisoVistoPor: actor.id, updatedAt: sql`now()` })
      .where(and(visibles, inArray(pinIntento.id, lista)))
      .returning({ id: pinIntento.id, aprobadorId: pinIntento.aprobadorId });
    if (marcados.length > 0) {
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "modificar",
        entidad: "pin_intento",
        entidadId: null,
        despues: {
          avisosDeBloqueoVistos: marcados.length,
          aprobadores: [...new Set(marcados.map((m) => m.aprobadorId))],
        },
        ip: opciones.ip ?? null,
      });
    }
    return { marcados: marcados.length };
  });
}
