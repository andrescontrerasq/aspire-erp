// Informe de la reconciliación nocturna de la tienda (docs/modulos/tienda.md, sección 8.1; entrega
// 1.6 del roadmap maestro).
//
// - `registrarReconciliacion` lo llama `apps/api` (rol aspire_api: solo inserta y lee lo justo para
//   reconocer un reintento). La misma `fecha` y `corrio_en` es el mismo informe.
// - `avisoReconciliacion` y `marcarReconciliacionVista` son del ERP, con el permiso del aviso de
//   eventos (`tienda.eventos`: admin y operaciones). Solo cuentan los informes de tokens activos, y
//   «no corrió» se mira por cada token activo (caso 8, 2026-12-11).
// **Revisión manual** (API pública y escritura desde la tienda).
import { obtenerDb } from "@aspire/db";
import { reconciliacionWeb, tokenServicio } from "@aspire/db/schema";
import { and, asc, eq, inArray, isNull, max, sql, type SQL } from "drizzle-orm";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import {
  TIPOS_DIFERENCIA,
  tokenAtrasado,
  totalDiferencias,
  validarInformeReconciliacion,
  type Diferencias,
  type TipoDiferencia,
} from "./reglas-reconciliacion";

export interface InformeReconciliacion {
  fecha: string;
  corrioEn: Date;
  diferencias: Diferencias;
}

export interface ResultadoRegistroReconciliacion {
  id: string;
  /** `ya_registrado` cuando es un reintento del mismo informe. */
  estado: "registrado" | "ya_registrado";
}

const columnas = {
  producto: reconciliacionWeb.difProducto,
  precio: reconciliacionWeb.difPrecio,
  disponibilidad: reconciliacionWeb.difDisponibilidad,
  tarifa_envio: reconciliacionWeb.difTarifaEnvio,
} as const satisfies Record<TipoDiferencia, unknown>;

/**
 * Guarda el informe que mandó la tienda con su token. Lanza `ErrorDeNegocio`:
 * `RECONCILIACION_INVALIDA` (fecha futura) y `CLAVE_REUTILIZADA` (misma corrida, otros conteos).
 */
export async function registrarReconciliacion(
  tokenId: string,
  informe: InformeReconciliacion,
  ahora: Date = new Date(),
): Promise<ResultadoRegistroReconciliacion> {
  validarInformeReconciliacion(informe, ahora);
  const d = informe.diferencias;
  const db = obtenerDb();
  // SQL a mano para nombrar solo las columnas que aspire_api puede insertar (drizzle lista todas,
  // con `default`, y PostgreSQL pide permiso por cada columna nombrada). Nunca `visto_*`.
  const [nuevo] = await db.execute<{ id: string }>(sql`
    insert into ${reconciliacionWeb} (
      ${sql.identifier("fecha")}, ${sql.identifier("corrio_en")},
      ${sql.identifier("dif_producto")}, ${sql.identifier("dif_precio")},
      ${sql.identifier("dif_disponibilidad")}, ${sql.identifier("dif_tarifa_envio")},
      ${sql.identifier("token_id")}
    ) values (
      ${informe.fecha}, ${informe.corrioEn.toISOString()}, ${d.producto}, ${d.precio},
      ${d.disponibilidad}, ${d.tarifa_envio}, ${tokenId}
    )
    on conflict (${sql.identifier("fecha")}, ${sql.identifier("corrio_en")}) do nothing
    returning ${sql.identifier("id")}`);
  if (nuevo) return { id: nuevo.id, estado: "registrado" };

  const [previo] = await db
    .select({ id: reconciliacionWeb.id, ...columnas })
    .from(reconciliacionWeb)
    .where(
      and(
        eq(reconciliacionWeb.fecha, informe.fecha),
        eq(reconciliacionWeb.corrioEn, informe.corrioEn),
      ),
    );
  if (!previo) throw new Error("El informe chocó con otro que ya no se encuentra.");
  if (TIPOS_DIFERENCIA.some((t) => previo[t] !== d[t])) {
    throw new ErrorDeNegocio(
      "CLAVE_REUTILIZADA",
      "Ya hay un informe de esa corrida con otros conteos.",
    );
  }
  return { id: previo.id, estado: "ya_registrado" };
}

export interface AvisoReconciliacion {
  /**
   * Tokens activos que no informan, cada uno por separado: la fecha de su último informe, o `null`
   * si nunca informó (y se creó hace más de un día). Vacío si todos están al día.
   */
  atrasados: { nombre: string; ultimaFecha: string | null }[];
  /** Informes con diferencias que nadie marcó como vistos. */
  diferencias: {
    informes: number;
    total: number;
    /** Solo los tipos con alguna diferencia, de más a menos. */
    porTipo: { tipo: TipoDiferencia; cantidad: number }[];
    ultimaFecha: string;
  } | null;
}

function deTokensActivos(tokens: readonly string[] | undefined): SQL {
  const activos = sql`exists (select 1 from ${tokenServicio} where ${tokenServicio.id} = ${reconciliacionWeb.tokenId} and ${tokenServicio.activo})`;
  return tokens
    ? (and(activos, inArray(reconciliacionWeb.tokenId, [...tokens])) ?? activos)
    : activos;
}

function sinVerConDiferencias(tokens: readonly string[] | undefined): SQL {
  return and(
    deTokensActivos(tokens),
    isNull(reconciliacionWeb.vistoEn),
    sql`${reconciliacionWeb.difProducto} + ${reconciliacionWeb.difPrecio} + ${reconciliacionWeb.difDisponibilidad} + ${reconciliacionWeb.difTarifaEnvio} > 0`,
  ) as SQL;
}

/**
 * El aviso del encabezado; `null` para quien no tiene `tienda.eventos` y cuando no hay nada que
 * avisar. `tokens` limita la lectura (pruebas).
 */
export async function avisoReconciliacion(
  actor: Actor,
  opciones: { ahora?: Date; tokens?: readonly string[] } = {},
): Promise<AvisoReconciliacion | null> {
  if (!puedeEnAlgunLocal(actor, "tienda.eventos")) return null;
  const db = obtenerDb();
  const suma = (c: (typeof columnas)[TipoDiferencia]) => sql<number>`coalesce(sum(${c}), 0)::int`;
  const ahora = opciones.ahora ?? new Date();
  const [porToken, [sinVer]] = await Promise.all([
    // Cada token activo con la fecha de su último informe (null si nunca informó).
    db
      .select({
        nombre: tokenServicio.nombre,
        creadoEn: tokenServicio.createdAt,
        ultimaFecha: max(reconciliacionWeb.fecha),
      })
      .from(tokenServicio)
      .leftJoin(reconciliacionWeb, eq(reconciliacionWeb.tokenId, tokenServicio.id))
      .where(
        opciones.tokens
          ? and(eq(tokenServicio.activo, true), inArray(tokenServicio.id, [...opciones.tokens]))
          : eq(tokenServicio.activo, true),
      )
      .groupBy(tokenServicio.id)
      .orderBy(asc(tokenServicio.nombre)),
    db
      .select({
        informes: sql<number>`count(*)::int`,
        ultimaFecha: max(reconciliacionWeb.fecha),
        producto: suma(reconciliacionWeb.difProducto),
        precio: suma(reconciliacionWeb.difPrecio),
        disponibilidad: suma(reconciliacionWeb.difDisponibilidad),
        tarifa_envio: suma(reconciliacionWeb.difTarifaEnvio),
      })
      .from(reconciliacionWeb)
      .where(sinVerConDiferencias(opciones.tokens)),
  ]);

  const atrasados = porToken
    .filter((t) => tokenAtrasado(t, ahora))
    .map((t) => ({ nombre: t.nombre, ultimaFecha: t.ultimaFecha ?? null }));
  const diferencias =
    sinVer && sinVer.informes > 0 && sinVer.ultimaFecha
      ? {
          informes: sinVer.informes,
          total: totalDiferencias(sinVer),
          porTipo: TIPOS_DIFERENCIA.map((tipo) => ({ tipo, cantidad: sinVer[tipo] }))
            .filter((t) => t.cantidad > 0)
            .sort((a, b) => b.cantidad - a.cantidad),
          ultimaFecha: sinVer.ultimaFecha,
        }
      : null;
  return atrasados.length > 0 || diferencias ? { atrasados, diferencias } : null;
}

/**
 * Marca como vistos los informes con diferencias. Queda en la auditoría. Lanza `ErrorDeNegocio`:
 * `NO_AUTORIZADO`.
 */
export async function marcarReconciliacionVista(
  actor: Actor,
  opciones: { ip?: string | null; tokens?: readonly string[] } = {},
): Promise<{ marcados: number }> {
  autorizar(actor, "tienda.eventos");
  return obtenerDb().transaction(async (tx) => {
    const marcados = await tx
      .update(reconciliacionWeb)
      .set({ vistoEn: sql`now()`, vistoPor: actor.id })
      .where(sinVerConDiferencias(opciones.tokens))
      .returning({ fecha: reconciliacionWeb.fecha });
    if (marcados.length > 0) {
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "modificar",
        entidad: "reconciliacion_web",
        entidadId: null,
        antes: { sinVer: marcados.length },
        despues: {
          vistos: marcados.length,
          fechas: [...new Set(marcados.map((m) => m.fecha))].sort(),
        },
        ip: opciones.ip ?? null,
      });
    }
    return { marcados: marcados.length };
  });
}
