// Liberación de una orden de compra o de una compra sin orden (docs/modulos/compras.md,
// sección 5). Aplica `validarLiberacion` con los datos de la base y guarda la decisión; lo que
// pasa después (emitir la orden, entrar al stock) lo hace el servicio de cada documento.
import { liberacionCompra, usuario } from "@aspire/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { autorizar, type Actor } from "../acceso/permisos";
import type { Ejecutor } from "../auditoria";
import type { Tx } from "../inventario/servicio-kardex";
import {
  validarLiberacion,
  validarRechazo,
  type CompraPorLiberar,
  type NivelesLiberacion,
} from "./liberacion";
import type { EstadoOrden, EstadoRecepcion } from "./orden";

export interface DocumentoPorLiberar {
  tipo: "orden" | "recepcion";
  id: string;
  estado: EstadoOrden | EstadoRecepcion;
  createdBy: string;
  nivelesRequeridos: number | null;
  /** La ronda vigente; en una recepción siempre es 0. */
  ronda: number;
}

export interface LiberacionGuardada {
  ronda: number;
  nivel: number;
  decision: "liberada" | "rechazada";
  motivo: string | null;
  usuarioId: string;
  usuario: string;
  fecha: Date;
}

function delDocumento(doc: Pick<DocumentoPorLiberar, "tipo" | "id">) {
  return doc.tipo === "orden"
    ? eq(liberacionCompra.ordenCompraId, doc.id)
    : eq(liberacionCompra.recepcionId, doc.id);
}

/** Todas las liberaciones y rechazos del documento, de todas sus rondas, en orden. */
export async function leerLiberaciones(
  db: Ejecutor,
  doc: Pick<DocumentoPorLiberar, "tipo" | "id">,
): Promise<LiberacionGuardada[]> {
  return db
    .select({
      ronda: liberacionCompra.ronda,
      nivel: liberacionCompra.nivel,
      decision: liberacionCompra.decision,
      motivo: liberacionCompra.motivo,
      usuarioId: liberacionCompra.usuarioId,
      usuario: usuario.name,
      fecha: liberacionCompra.fecha,
    })
    .from(liberacionCompra)
    .innerJoin(usuario, eq(usuario.id, liberacionCompra.usuarioId))
    .where(delDocumento(doc))
    .orderBy(asc(liberacionCompra.ronda), asc(liberacionCompra.nivel));
}

/** El documento como lo ve la regla pura: con el rol de quien lo creó y lo liberado en la ronda. */
export async function comoCompraPorLiberar(
  db: Ejecutor,
  doc: DocumentoPorLiberar,
): Promise<CompraPorLiberar> {
  const [creador] = await db
    .select({ rol: usuario.rol })
    .from(usuario)
    .where(eq(usuario.id, doc.createdBy));
  if (!creador) throw new Error(`No existe el usuario que creó el documento ${doc.id}.`);
  const liberaciones = await db
    .select({ nivel: liberacionCompra.nivel, usuarioId: liberacionCompra.usuarioId })
    .from(liberacionCompra)
    .where(
      and(
        delDocumento(doc),
        eq(liberacionCompra.ronda, doc.ronda),
        eq(liberacionCompra.decision, "liberada"),
      ),
    );
  return {
    estado: doc.estado,
    creadoPor: doc.createdBy,
    creadoPorRol: creador.rol,
    // Sin niveles solo está un borrador, y ese no pasa de la verificación del estado.
    nivelesRequeridos: (doc.nivelesRequeridos ?? 1) as NivelesLiberacion,
    liberaciones,
  };
}

/**
 * Lo mismo que `comoCompraPorLiberar` para muchos documentos, con un número fijo de consultas
 * (una por los creadores y una por cada tipo de documento) en vez de dos por documento.
 * Devuelve una lista en el mismo orden que `docs`.
 */
export async function comoComprasPorLiberar(
  db: Ejecutor,
  docs: readonly DocumentoPorLiberar[],
): Promise<CompraPorLiberar[]> {
  if (docs.length === 0) return [];
  const creadores = await db
    .select({ id: usuario.id, rol: usuario.rol })
    .from(usuario)
    .where(inArray(usuario.id, [...new Set(docs.map((d) => d.createdBy))]));
  const rolDe = new Map(creadores.map((c) => [c.id, c.rol]));

  const idsOrdenes = docs.filter((d) => d.tipo === "orden").map((d) => d.id);
  const idsRecepciones = docs.filter((d) => d.tipo === "recepcion").map((d) => d.id);
  const columnas = {
    nivel: liberacionCompra.nivel,
    usuarioId: liberacionCompra.usuarioId,
    ronda: liberacionCompra.ronda,
  };
  const deOrdenes =
    idsOrdenes.length === 0
      ? []
      : await db
          .select({ ...columnas, documentoId: liberacionCompra.ordenCompraId })
          .from(liberacionCompra)
          .where(
            and(
              inArray(liberacionCompra.ordenCompraId, idsOrdenes),
              eq(liberacionCompra.decision, "liberada"),
            ),
          );
  const deRecepciones =
    idsRecepciones.length === 0
      ? []
      : await db
          .select({ ...columnas, documentoId: liberacionCompra.recepcionId })
          .from(liberacionCompra)
          .where(
            and(
              inArray(liberacionCompra.recepcionId, idsRecepciones),
              eq(liberacionCompra.decision, "liberada"),
            ),
          );
  // Los ids de órdenes y recepciones son UUID distintos: un solo mapa por documento.
  const liberacionesDe = new Map<string, { nivel: number; usuarioId: string; ronda: number }[]>();
  for (const { documentoId, ...liberacion } of [...deOrdenes, ...deRecepciones]) {
    if (documentoId === null) continue;
    const lista = liberacionesDe.get(documentoId) ?? [];
    lista.push(liberacion);
    liberacionesDe.set(documentoId, lista);
  }

  return docs.map((doc) => {
    const creadoPorRol = rolDe.get(doc.createdBy);
    if (!creadoPorRol) throw new Error(`No existe el usuario que creó el documento ${doc.id}.`);
    return {
      estado: doc.estado,
      creadoPor: doc.createdBy,
      creadoPorRol,
      // Sin niveles solo está un borrador, y ese no pasa de la verificación del estado.
      nivelesRequeridos: (doc.nivelesRequeridos ?? 1) as NivelesLiberacion,
      liberaciones: (liberacionesDe.get(doc.id) ?? [])
        .filter((l) => l.ronda === doc.ronda)
        .map(({ nivel, usuarioId }) => ({ nivel, usuarioId })),
    };
  });
}

export type DecisionLiberacion = { tipo: "liberar" } | { tipo: "rechazar"; motivo: string };

/**
 * Guarda la liberación o el rechazo de quien actúa, si le toca darla. El documento debe venir
 * ya bloqueado (`FOR UPDATE`) por el servicio que llama: así dos personas no dan el mismo nivel.
 */
export async function decidirLiberacion(
  tx: Tx,
  actor: Actor,
  doc: DocumentoPorLiberar,
  decision: DecisionLiberacion,
): Promise<{ nivel: NivelesLiberacion; completa: boolean }> {
  autorizar(actor, "compras.liberar", { creadoPor: doc.createdBy });
  const compra = await comoCompraPorLiberar(tx, doc);
  const motivo = decision.tipo === "rechazar" ? decision.motivo.trim() : null;
  if (decision.tipo === "rechazar") validarRechazo(compra, actor, decision.motivo);
  const resultado = validarLiberacion(compra, actor);

  await tx.insert(liberacionCompra).values({
    ordenCompraId: doc.tipo === "orden" ? doc.id : null,
    recepcionId: doc.tipo === "recepcion" ? doc.id : null,
    ronda: doc.ronda,
    nivel: resultado.nivel,
    decision: decision.tipo === "liberar" ? "liberada" : "rechazada",
    motivo,
    usuarioId: actor.id,
  });
  return resultado;
}
