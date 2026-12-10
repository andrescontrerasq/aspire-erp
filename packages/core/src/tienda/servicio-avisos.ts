// Aviso de eventos fallidos en el encabezado del ERP (docs/modulos/tienda.md, sección 8, punto 29;
// entrega 1.3 del roadmap maestro).
//
// - Un evento queda `fallido` cuando la tienda lo rechaza por esquema (`422`) o cuando pasan 24 h de
//   reintentos sin respuesta. El aviso lo ven `admin` y `operaciones` (`tienda.eventos`).
// - Un evento `fallido` no se modifica nunca (trigger de la migración 0025). «Reintentar» encola una
//   copia del mismo evento (mismo tipo, entidad y datos) con una `version` nueva: la tienda aplica
//   siempre la versión más alta, así que la copia deja atrás al fallido.
// - Por eso el aviso cuenta solo los fallidos «vigentes»: los que siguen siendo el último evento de
//   su entidad. Cualquier evento más nuevo de la misma entidad (la copia o un cambio posterior) lo
//   resuelve. Si la copia vuelve a fallar, ella es la vigente y el aviso vuelve.
// **Revisión manual** (permiso nuevo y escritura en el `outbox`).
import { obtenerDb } from "@aspire/db";
import { outbox } from "@aspire/db/schema";
import { and, asc, inArray, sql, type SQL } from "drizzle-orm";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { encolarEvento, EventoInvalido } from "./servicio-outbox";

/** Fallido y sin un evento más nuevo de la misma entidad. */
function fallidoVigente(): SQL {
  return sql`${outbox.estado} = 'fallido' and not exists (
    select 1 from "erp"."outbox" "mas_nuevo"
    where "mas_nuevo"."tipo" = ${outbox.tipo}
      and "mas_nuevo"."entidad_id" = ${outbox.entidadId}
      and "mas_nuevo"."version" > ${outbox.version}
  )`;
}

function filtros(entidades: readonly string[] | undefined): SQL | undefined {
  return entidades
    ? and(fallidoVigente(), inArray(outbox.entidadId, [...entidades]))
    : fallidoVigente();
}

export interface AvisosTienda {
  /** Eventos fallidos vigentes. */
  fallidos: number;
  /** Cuántos por tipo de evento (`precio`, `producto`, `disponibilidad`…), de más a menos. */
  porTipo: { tipo: string; cantidad: number }[];
  /** El motivo del fallido más reciente (corto y sin datos personales) y cuándo se creó el evento. */
  ultimo: { error: string | null; creadoEn: Date } | null;
}

/**
 * El aviso del encabezado; `null` para quien no tiene `tienda.eventos` y también cuando no hay
 * fallidos (no hay nada que mostrar). `entidades` limita la lectura (pruebas).
 */
export async function avisosTienda(
  actor: Actor,
  opciones: { entidades?: readonly string[] } = {},
): Promise<AvisosTienda | null> {
  if (!puedeEnAlgunLocal(actor, "tienda.eventos")) return null;
  const db = obtenerDb();
  const where = filtros(opciones.entidades);
  const [porTipo, [ultimo]] = await Promise.all([
    db
      .select({ tipo: outbox.tipo, cantidad: sql<number>`count(*)::int` })
      .from(outbox)
      .where(where)
      .groupBy(outbox.tipo)
      .orderBy(sql`count(*) desc`, asc(outbox.tipo)),
    db
      .select({ error: outbox.ultimoError, creadoEn: outbox.createdAt })
      .from(outbox)
      .where(where)
      .orderBy(sql`${outbox.version} desc`)
      .limit(1),
  ]);
  const fallidos = porTipo.reduce((suma, t) => suma + t.cantidad, 0);
  if (fallidos === 0) return null;
  return {
    fallidos,
    porTipo,
    ultimo: ultimo ?? null,
  };
}

export interface ResultadoReintento {
  /** Copias encoladas (salen en la próxima vuelta del publicador). */
  reintentados: number;
  /** Fallidos cuyos datos ya no pasan el contrato vigente: no se copian; los corrige la reconciliación. */
  noValidos: number;
}

/** Límite por clic: un atraso enorme se reintenta en varias vueltas, no en una transacción gigante. */
const MAXIMO_POR_REINTENTO = 1000;

/**
 * Vuelve a encolar los fallidos vigentes. Queda en la auditoría (entidad `outbox`).
 * Lanza `ErrorDeNegocio`: `NO_AUTORIZADO`.
 */
export async function reintentarEventosFallidos(
  actor: Actor,
  opciones: { ip?: string | null; entidades?: readonly string[] } = {},
): Promise<ResultadoReintento> {
  autorizar(actor, "tienda.eventos");
  return obtenerDb().transaction(async (tx) => {
    // Dos clics a la vez no duplican copias: el segundo espera y ya no ve fallidos vigentes.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('erp.outbox.reintentar'))`);
    const fallidos = await tx
      .select({
        id: outbox.id,
        tipo: outbox.tipo,
        entidadId: outbox.entidadId,
        datos: outbox.datos,
      })
      .from(outbox)
      .where(filtros(opciones.entidades))
      .orderBy(asc(outbox.version))
      .limit(MAXIMO_POR_REINTENTO);

    const copiados: string[] = [];
    let noValidos = 0;
    for (const f of fallidos) {
      try {
        await encolarEvento(tx, { tipo: f.tipo, entidadId: f.entidadId, datos: f.datos });
        copiados.push(f.id);
      } catch (error) {
        // `encolarEvento` valida antes de escribir: la transacción sigue sana.
        if (!(error instanceof EventoInvalido)) throw error;
        noValidos += 1;
      }
    }

    if (fallidos.length > 0) {
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "modificar",
        entidad: "outbox",
        entidadId: null,
        antes: { fallidos: fallidos.length },
        despues: { reintentados: copiados.length, noValidos },
        ip: opciones.ip ?? null,
      });
    }
    return { reintentados: copiados.length, noValidos };
  });
}
