// Inventario → Guías de remisión: la lista, el detalle con sus intentos y «N guías por revisar»
// (docs/modulos/facturacion.md, 13.13, pantallas 4 y 6). **Revisión manual:** quién ve cada guía
// (`guias.ver`, por el local de partida o de llegada) y a quién se le avisa.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  envioSunat,
  guiaRemision,
  local,
  transferencia,
  usuario,
} from "@aspire/db/schema";
import { and, asc, desc, eq, gte, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  puedeEnAlgunLocal,
  type Actor,
} from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { ErrorDeNegocio, exigir } from "../errores";
import type { EstadoTransferencia } from "../inventario/transferencias";
import {
  leerGuiasDeTransferencia,
  type GuiasDeTransferencia,
  type GuiaVisible,
} from "./consultas-guias";
import { motivoPorRevisar, ultimoIntentoGuia, type MotivoGuiaPorRevisar } from "./detencion-guia";
import type { EstadoGuia } from "./guia-envio";
import type { IntentoEnvio } from "./servicio-comprobantes";
import { numeroGuia, type FilaGuia } from "./servicio-envio-guia";

export const LIMITE_LISTA_GUIAS = 200;

const ESTADOS_DE_FILTRO = {
  en_proceso: ["pendiente", "enviado"],
  aceptada: ["aceptado", "observado"],
  rechazada: ["rechazado"],
  de_baja: ["de_baja"],
  sin_efecto: ["descartada", "sustituida"],
} as const satisfies Record<string, readonly EstadoGuia[]>;

export const FILTROS_ESTADO_GUIA = [
  "por_revisar",
  "en_proceso",
  "aceptada",
  "rechazada",
  "de_baja",
  "sin_efecto",
] as const;
export type FiltroEstadoGuia = (typeof FILTROS_ESTADO_GUIA)[number];

const dia = z.iso.date().nullable().default(null).catch(null);

/** Lo que llega de la URL: un filtro mal escrito se ignora. */
export const esquemaFiltrosGuias = z.object({
  /** De salida o de llegada. */
  localId: z.uuid().nullable().default(null).catch(null),
  estado: z.enum(FILTROS_ESTADO_GUIA).nullable().default(null).catch(null),
  /** Fecha del traslado. */
  desde: dia,
  hasta: dia,
});

export interface FilaListaGuia {
  id: string;
  numero: string;
  origen: FilaGuia["origen"];
  estado: EstadoGuia;
  fechaTraslado: string;
  partida: string;
  llegada: string;
  transferencia: { id: string; numero: string };
  /** `null` si no hay nada que revisar o la persona no puede actuar sobre ella. */
  porRevisar: MotivoGuiaPorRevisar | null;
}

/** Los locales de partida donde la persona puede hacer algo con la guía. */
function dondeActua(actor: Actor): "todos" | string[] {
  const emite = localesPermitidos(actor, "guias.emitir");
  const registra = localesPermitidos(actor, "guias.registrar_sunat");
  return emite === "todos" || registra === "todos" ? "todos" : [...emite, ...registra];
}

/** Lo que hay que revisar, solo de las guías que salen de donde la persona puede actuar. */
function porRevisarDe(actor: Actor, ahora: Date): SQL<MotivoGuiaPorRevisar | null> {
  const motivo = motivoPorRevisar(ahora, diaEnLima(ahora));
  const actua = dondeActua(actor);
  if (actua === "todos") return motivo;
  if (actua.length === 0) return sql<null>`null::text`;
  return sql<MotivoGuiaPorRevisar | null>`case
    when ${inArray(guiaRemision.partidaLocalId, actua)} then ${motivo} end`;
}

function localesQueVe(actor: Actor): "todos" | readonly string[] {
  if (!puedeEnAlgunLocal(actor, "guias.ver")) autorizar(actor, "guias.ver");
  return localesPermitidos(actor, "guias.ver");
}

const saleOLlega = (locales: readonly string[]) =>
  or(
    inArray(guiaRemision.partidaLocalId, [...locales]),
    inArray(guiaRemision.llegadaLocalId, [...locales]),
  );

/** Primero lo que hay que revisar; luego, de la más nueva a la más antigua. */
export async function listarGuias(
  actor: Actor,
  entrada: z.input<typeof esquemaFiltrosGuias>,
  opciones: { ahora?: Date } = {},
): Promise<FilaListaGuia[]> {
  const ve = localesQueVe(actor);
  const filtros = esquemaFiltrosGuias.parse(entrada);
  if (filtros.localId !== null && ve !== "todos" && !ve.includes(filtros.localId)) {
    throw new ErrorNoAutorizado("guias.ver", "local");
  }
  const porRevisar = porRevisarDe(actor, opciones.ahora ?? new Date());
  const condiciones: (SQL | undefined)[] = [];
  if (filtros.localId !== null) condiciones.push(saleOLlega([filtros.localId]));
  else if (ve !== "todos") condiciones.push(saleOLlega(ve));
  if (filtros.estado === "por_revisar") condiciones.push(sql`${porRevisar} is not null`);
  else if (filtros.estado !== null) {
    condiciones.push(inArray(guiaRemision.estadoSunat, [...ESTADOS_DE_FILTRO[filtros.estado]]));
  }
  if (filtros.desde !== null) condiciones.push(gte(guiaRemision.fechaTraslado, filtros.desde));
  if (filtros.hasta !== null) condiciones.push(lte(guiaRemision.fechaTraslado, filtros.hasta));

  const partida = alias(local, "partida");
  const llegada = alias(local, "llegada");
  const filas = await obtenerDb()
    .select({
      id: guiaRemision.id,
      serie: guiaRemision.serie,
      correlativo: guiaRemision.correlativo,
      origen: guiaRemision.origen,
      estado: guiaRemision.estadoSunat,
      fechaTraslado: guiaRemision.fechaTraslado,
      partida: partida.nombre,
      llegada: llegada.nombre,
      transferencia: { id: transferencia.id, numero: transferencia.numero },
      porRevisar,
    })
    .from(guiaRemision)
    .innerJoin(transferencia, eq(transferencia.id, guiaRemision.transferenciaId))
    .innerJoin(partida, eq(partida.id, guiaRemision.partidaLocalId))
    .innerJoin(llegada, eq(llegada.id, guiaRemision.llegadaLocalId))
    .leftJoinLateral(ultimoIntentoGuia, sql`true`)
    .where(and(...condiciones))
    .orderBy(sql`(${porRevisar}) is null`, desc(guiaRemision.createdAt), desc(guiaRemision.id))
    .limit(LIMITE_LISTA_GUIAS);
  return filas.map(({ serie, correlativo, ...f }) => ({
    ...f,
    numero: numeroGuia({ serie, correlativo }),
  }));
}

/** Cuántas guías esperan que la persona haga algo; 0 para quien no puede actuar. */
export async function avisoGuiasPorRevisar(
  actor: Actor,
  opciones: { ahora?: Date } = {},
): Promise<number> {
  const actua = dondeActua(actor);
  if (actua !== "todos" && actua.length === 0) return 0;
  const [fila] = await obtenerDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(guiaRemision)
    .innerJoin(transferencia, eq(transferencia.id, guiaRemision.transferenciaId))
    .leftJoinLateral(ultimoIntentoGuia, sql`true`)
    .where(sql`${porRevisarDe(actor, opciones.ahora ?? new Date())} is not null`);
  return fila?.n ?? 0;
}

/** El texto del aviso; `null` si no hay nada que revisar. */
export function textoGuiasPorRevisar(n: number): string | null {
  if (n <= 0) return null;
  if (n === 1) return "1 guía por revisar";
  return n > 99 ? "Más de 99 guías por revisar" : `${String(n)} guías por revisar`;
}

/** Los locales que la persona puede elegir en el filtro. */
export async function localesDeGuias(actor: Actor): Promise<{ id: string; nombre: string }[]> {
  const ve = localesQueVe(actor);
  return obtenerDb()
    .selectDistinct({ id: local.id, nombre: local.nombre })
    .from(local)
    .innerJoin(almacen, eq(almacen.localId, local.id))
    .where(and(eq(almacen.tipo, "normal"), ve === "todos" ? undefined : inArray(local.id, [...ve])))
    .orderBy(asc(local.nombre));
}

export interface DetalleGuia {
  transferencia: {
    id: string;
    numero: string;
    estado: EstadoTransferencia;
    partida: string;
    llegada: string;
  };
  guia: GuiaVisible;
  /** Todas las de la transferencia, con lo que la persona puede hacer. */
  guias: GuiasDeTransferencia;
  /** Del más nuevo al más antiguo; `null` para quien va a recibir. */
  intentos: IntentoEnvio[] | null;
}

export async function leerDetalleGuia(
  actor: Actor,
  guiaId: string,
  opciones: { ahora?: Date } = {},
): Promise<DetalleGuia> {
  const db = obtenerDb();
  const id = z.uuid().parse(guiaId);
  const partida = alias(local, "partida");
  const llegada = alias(local, "llegada");
  const [fila] = await db
    .select({
      id: transferencia.id,
      numero: transferencia.numero,
      estado: transferencia.estado,
      partida: partida.nombre,
      llegada: llegada.nombre,
    })
    .from(guiaRemision)
    .innerJoin(transferencia, eq(transferencia.id, guiaRemision.transferenciaId))
    .innerJoin(partida, eq(partida.id, guiaRemision.partidaLocalId))
    .innerJoin(llegada, eq(llegada.id, guiaRemision.llegadaLocalId))
    .where(eq(guiaRemision.id, id));
  if (!fila) {
    localesQueVe(actor);
    throw new ErrorDeNegocio("GUIA_NO_EXISTE", "La guía no existe.");
  }
  // Autoriza por el local de partida o de llegada, y entrega solo lo que la persona puede ver.
  const guias = await leerGuiasDeTransferencia(actor, fila.id, opciones);
  const guia = exigir(
    guias.guias.find((g) => g.id === id),
    "La guía no existe.",
  );
  if (guia.vista === "recepcion") return { transferencia: fila, guia, guias, intentos: null };
  const intentos = await db
    .select({
      fecha: envioSunat.createdAt,
      operacion: envioSunat.operacion,
      origen: envioSunat.origen,
      solicitadoPor: usuario.name,
      intento: envioSunat.intento,
      exito: envioSunat.exito,
      codigo: envioSunat.codigoRespuesta,
      mensaje: envioSunat.mensaje,
      duracionMs: envioSunat.duracionMs,
    })
    .from(envioSunat)
    .leftJoin(usuario, eq(usuario.id, envioSunat.createdBy))
    .where(eq(envioSunat.guiaRemisionId, id))
    .orderBy(desc(envioSunat.createdAt), desc(envioSunat.id));
  return { transferencia: fila, guia, guias, intentos };
}
