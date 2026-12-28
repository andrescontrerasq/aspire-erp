// «Comprobantes» (docs/modulos/facturacion.md, sección 8, E2): la lista con su estado ante SUNAT,
// el detalle con cada intento de `envio_sunat` y el reintento manual.
//
// - Ver: `comprobantes.ver`. Admin y contador, todas las tiendas; la encargada, la suya. La
//   vendedora no entra (ve el estado en «Ventas del turno»).
// - Reintentar: `comprobantes.reintentar` (admin y contador). Queda en `envio_sunat` (origen
//   `manual` con quién) y en la auditoría. **Revisión manual.**
// Sin costos ni márgenes: el contador no los ve.
import { obtenerDb } from "@aspire/db";
import {
  comprobante,
  DETENCIONES_ENVIO_SUNAT,
  envioSunat,
  local,
  serie,
  usuario,
} from "@aspire/db/schema";
import { and, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { inicioPorRevisar, sigueDetenido } from "./avisos";
import { estadoEnCaja, type EstadoEnCaja } from "./comun";
import { leerReanudadaEn, ultimoIntentoDetiene } from "./detencion";
import type { ProveedorComprobantes } from "./proveedor";
import {
  pausarSiEsDeLaCuenta,
  procesarComprobante,
  type MotivoDetencion,
  type ResultadoEnvio,
} from "./servicio-envio";

export const LIMITE_LISTA_COMPROBANTES = 500;

/** Qué le pasa a un comprobante detenido, en palabras de quien lo revisa. */
export const TEXTO_DETENCION: Record<MotivoDetencion, string> = {
  corregir: "Defecto del documento: revisar con soporte antes de reintentar.",
  fuera_de_plazo: "Fuera de plazo para SUNAT: decide el contador.",
  pausar_cola: "Cuenta o configuración de Nubefact con problema: revisar la cuenta.",
  intentos_agotados: "Se agotaron los reintentos automáticos: revisar la conexión con Nubefact.",
  correlativo_usado: "El número ya se usó en Nubefact con otro documento: revisar con soporte.",
  baja_rechazada: "SUNAT rechazó la baja: revisar con el contador.",
};

const DETENCIONES: readonly string[] = DETENCIONES_ENVIO_SUNAT;
const motivoDe = (siguiente: string | null): MotivoDetencion | null =>
  siguiente !== null && DETENCIONES.includes(siguiente) ? (siguiente as MotivoDetencion) : null;

const fechaLima = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .catch(null);

export const FILTROS_ESTADO_COMPROBANTE = [
  "por_revisar",
  "en_proceso",
  "aceptado",
  "observado",
  "rechazado",
  "por_dar_de_baja",
  "de_baja",
] as const;
export type FiltroEstadoComprobante = (typeof FILTROS_ESTADO_COMPROBANTE)[number];

export const esquemaFiltrosComprobantes = z.object({
  localId: z.uuid().nullable().catch(null),
  /** `por_revisar` = detenidos y rechazados. */
  estado: z.enum(FILTROS_ESTADO_COMPROBANTE).nullable().catch(null),
  tipo: z.enum(["01", "03", "07"]).nullable().catch(null),
  /** Sobre la fecha de emisión (día de Lima). */
  desde: fechaLima,
  hasta: fechaLima,
  /** «B001-15» busca ese comprobante; «B001», toda la serie. */
  numero: z
    .string()
    .trim()
    .toUpperCase()
    .max(20)
    .regex(/^[A-Z0-9]{4}(-\d{1,8})?$/)
    .nullable()
    .catch(null),
});
export type FiltrosComprobantes = z.infer<typeof esquemaFiltrosComprobantes>;

export interface FilaComprobante {
  id: string;
  ventaId: string | null;
  tipo: "01" | "03" | "07";
  numero: string;
  creadoEn: Date;
  tienda: string;
  cliente: { tipoDocumento: string; numeroDocumento: string; nombre: string };
  total: string;
  estado: EstadoEnCaja;
  /** Si el envío está detenido, por qué; solo un reintento manual lo mueve. */
  detenido: MotivoDetencion | null;
  /** El último mensaje de Nubefact o del fallo. */
  ultimoMensaje: string | null;
  /** Último intento (o creación, si nunca se intentó). */
  ultimoMovimiento: Date;
}

/** Para el menú y la página: la vendedora tiene `comprobantes.ver`, pero no esta lista. */
export function puedeVerListaComprobantes(actor: Actor): boolean {
  if (actor.rol === "vendedora") return false;
  const locales = localesPermitidos(actor, "comprobantes.ver");
  return locales === "todos" || locales.length > 0;
}

function exigirQuienVe(actor: Actor): "todos" | readonly string[] {
  if (actor.rol === "vendedora") {
    throw new ErrorDeNegocio(
      "NO_AUTORIZADO",
      "La lista de comprobantes es de la encargada, el contador y el admin.",
    );
  }
  const locales = localesPermitidos(actor, "comprobantes.ver");
  if (locales !== "todos" && locales.length === 0) {
    throw new ErrorDeNegocio("NO_AUTORIZADO", "No tienes acceso a los comprobantes.");
  }
  return locales;
}

/** Filtro SQL del estado elegido. `u` es el último intento (lateral). */
function condicionEstado(estado: FiltroEstadoComprobante): SQL {
  const detenido = ultimoIntentoDetiene("u");
  switch (estado) {
    case "por_revisar":
      return sql`(${comprobante.estadoSunat} = 'rechazado' or coalesce(${detenido}, false))`;
    case "en_proceso":
      return sql`${comprobante.estadoSunat} in ('pendiente', 'enviado')`;
    case "aceptado":
    case "observado":
      return sql`${comprobante.estadoSunat} = ${estado} and not ${comprobante.porDarDeBaja}`;
    case "por_dar_de_baja":
      return sql`${comprobante.estadoSunat} in ('aceptado', 'observado') and ${comprobante.porDarDeBaja}`;
    case "rechazado":
    case "de_baja":
      return sql`${comprobante.estadoSunat} = ${estado}`;
  }
}

/**
 * Comprobantes con su estado ante SUNAT. Primero los detenidos y rechazados; luego los que están
 * en proceso, del más viejo al más nuevo; al final los demás, del más nuevo al más viejo.
 * Lanza `ErrorDeNegocio`: `NO_AUTORIZADO`.
 */
export async function listarComprobantes(
  actor: Actor,
  entrada: unknown,
): Promise<FilaComprobante[]> {
  const locales = exigirQuienVe(actor);
  const filtros = esquemaFiltrosComprobantes.parse(entrada);
  if (filtros.localId && locales !== "todos" && !locales.includes(filtros.localId)) {
    throw new ErrorDeNegocio("NO_AUTORIZADO", "No tienes acceso a los comprobantes de esa tienda.");
  }

  const condiciones: SQL[] = [];
  if (filtros.localId) condiciones.push(eq(serie.localId, filtros.localId));
  else if (locales !== "todos") condiciones.push(inArray(serie.localId, [...locales]));
  if (filtros.tipo) condiciones.push(eq(comprobante.tipoDocumento, filtros.tipo));
  if (filtros.desde) condiciones.push(gte(comprobante.fechaEmision, filtros.desde));
  if (filtros.hasta) condiciones.push(lte(comprobante.fechaEmision, filtros.hasta));
  if (filtros.estado) condiciones.push(condicionEstado(filtros.estado));
  if (filtros.numero) {
    const [codigoSerie = "", correlativo] = filtros.numero.split("-");
    condiciones.push(eq(comprobante.serie, codigoSerie));
    if (correlativo) condiciones.push(eq(comprobante.correlativo, Number(correlativo)));
  }

  const grupo = sql<number>`case
      when ${comprobante.estadoSunat} = 'rechazado' or coalesce(${ultimoIntentoDetiene("u")}, false)
        then 0
      when ${comprobante.estadoSunat} in ('pendiente', 'enviado')
        or (${comprobante.porDarDeBaja} and ${comprobante.estadoSunat} in ('aceptado', 'observado'))
        then 1
      else 2 end`;

  const filas = await obtenerDb()
    .select({
      id: comprobante.id,
      ventaId: comprobante.ventaId,
      tipo: comprobante.tipoDocumento,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
      creadoEn: comprobante.createdAt,
      tienda: local.nombre,
      clienteTipoDocumento: comprobante.clienteTipoDocumento,
      clienteNumeroDocumento: comprobante.clienteNumeroDocumento,
      clienteNombre: comprobante.clienteNombre,
      total: comprobante.total,
      estadoSunat: comprobante.estadoSunat,
      porDarDeBaja: comprobante.porDarDeBaja,
      siguiente: sql<string | null>`u.siguiente`,
      detiene: sql<boolean>`coalesce(${ultimoIntentoDetiene("u")}, false)`,
      mensaje: sql<string | null>`u.mensaje`,
      ultimoIntento: sql<string | null>`u.created_at`,
    })
    .from(comprobante)
    .innerJoin(serie, eq(serie.id, comprobante.serieId))
    .innerJoin(local, eq(local.id, serie.localId))
    .leftJoinLateral(
      sql`(
        select e.siguiente, e.mensaje, e.created_at
        from ${envioSunat} e
        where e.comprobante_id = ${comprobante.id}
        order by e.created_at desc, e.id desc
        limit 1
      ) u`,
      sql`true`,
    )
    .where(and(...condiciones))
    .orderBy(
      grupo,
      sql`case when ${grupo} = 1 then ${comprobante.createdAt} end asc`,
      desc(comprobante.createdAt),
    )
    .limit(LIMITE_LISTA_COMPROBANTES);

  return filas.map((f) => ({
    id: f.id,
    ventaId: f.ventaId,
    tipo: f.tipo,
    numero: `${f.serie}-${String(f.correlativo)}`,
    creadoEn: f.creadoEn,
    tienda: f.tienda,
    cliente: {
      tipoDocumento: f.clienteTipoDocumento,
      numeroDocumento: f.clienteNumeroDocumento,
      nombre: f.clienteNombre,
    },
    total: f.total,
    estado: estadoEnCaja(f.estadoSunat, f.porDarDeBaja),
    detenido: f.detiene ? motivoDe(f.siguiente) : null,
    ultimoMensaje: f.mensaje,
    ultimoMovimiento: f.ultimoIntento ? new Date(f.ultimoIntento) : f.creadoEn,
  }));
}

/**
 * Cuántos comprobantes de los últimos 30 días están por revisar (detenidos o rechazados) en las
 * tiendas del actor: el aviso del encabezado. Lanza `ErrorDeNegocio`: `NO_AUTORIZADO`.
 */
export async function contarPorRevisar(actor: Actor, ahora = new Date()): Promise<number> {
  const locales = exigirQuienVe(actor);
  const condiciones: SQL[] = [
    gte(comprobante.createdAt, inicioPorRevisar(ahora)),
    condicionEstado("por_revisar"),
  ];
  if (locales !== "todos") condiciones.push(inArray(serie.localId, [...locales]));
  const [fila] = await obtenerDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(comprobante)
    .innerJoin(serie, eq(serie.id, comprobante.serieId))
    .leftJoinLateral(
      sql`(
        select e.siguiente, e.created_at
        from ${envioSunat} e
        where e.comprobante_id = ${comprobante.id}
        order by e.created_at desc, e.id desc
        limit 1
      ) u`,
      sql`true`,
    )
    .where(and(...condiciones));
  return fila?.n ?? 0;
}

export interface IntentoEnvio {
  fecha: Date;
  operacion: "emitir" | "consultar" | "baja" | "consultar_baja";
  origen: "caja" | "worker" | "manual";
  /** Quién pidió el reintento manual. */
  solicitadoPor: string | null;
  intento: number;
  exito: boolean;
  codigo: string | null;
  mensaje: string | null;
  duracionMs: number;
}

export interface DetalleComprobante extends FilaComprobante {
  fechaEmision: string;
  baseImponible: string;
  igv: string;
  /** ICBPER de las bolsas plásticas, incluido en `total`; "0.00" si no hay. */
  impuestoBolsas: string;
  hash: string | null;
  codigoRespuesta: string | null;
  descripcionRespuesta: string | null;
  enlaces: { xml: string | null; cdr: string | null; pdf: string | null };
  /** El correo al que Nubefact lo envía, si la cliente lo aceptó (lo ve quien ya ve el comprobante). */
  correo: string | null;
  intentos: IntentoEnvio[];
  /** Si el actor puede reintentarlo y si tiene sentido (no terminado). */
  puedeReintentar: boolean;
}

const TERMINADOS = new Set<EstadoEnCaja>(["aceptado", "observado", "rechazado", "de_baja"]);

/**
 * El comprobante con sus intentos ante Nubefact.
 * Lanza `ErrorDeNegocio`: `NO_AUTORIZADO`, `COMPROBANTE_NO_EXISTE`.
 */
export async function leerComprobante(
  actor: Actor,
  comprobanteId: string,
): Promise<DetalleComprobante> {
  exigirQuienVe(actor);
  const id = z.uuid().safeParse(comprobanteId);
  if (!id.success) throw new ErrorDeNegocio("COMPROBANTE_NO_EXISTE", "El comprobante no existe.");
  const db = obtenerDb();
  const [c] = await db
    .select({
      fila: comprobante,
      localId: serie.localId,
      tienda: local.nombre,
    })
    .from(comprobante)
    .innerJoin(serie, eq(serie.id, comprobante.serieId))
    .innerJoin(local, eq(local.id, serie.localId))
    .where(eq(comprobante.id, id.data));
  if (!c) throw new ErrorDeNegocio("COMPROBANTE_NO_EXISTE", "El comprobante no existe.");
  autorizar(actor, "comprobantes.ver", { localId: c.localId });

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
      siguiente: envioSunat.siguiente,
    })
    .from(envioSunat)
    .leftJoin(usuario, eq(usuario.id, envioSunat.createdBy))
    .where(eq(envioSunat.comprobanteId, c.fila.id))
    .orderBy(desc(envioSunat.createdAt), desc(envioSunat.id));

  const f = c.fila;
  const ultimo = intentos[0];
  const estado = estadoEnCaja(f.estadoSunat, f.porDarDeBaja);
  const reintentables = localesPermitidos(actor, "comprobantes.reintentar");
  return {
    id: f.id,
    ventaId: f.ventaId,
    tipo: f.tipoDocumento,
    numero: `${f.serie}-${String(f.correlativo)}`,
    creadoEn: f.createdAt,
    tienda: c.tienda,
    cliente: {
      tipoDocumento: f.clienteTipoDocumento,
      numeroDocumento: f.clienteNumeroDocumento,
      nombre: f.clienteNombre,
    },
    total: f.total,
    estado,
    detenido:
      ultimo &&
      sigueDetenido(
        { motivo: motivoDe(ultimo.siguiente), intentoEn: ultimo.fecha },
        await leerReanudadaEn(db),
      )
        ? motivoDe(ultimo.siguiente)
        : null,
    ultimoMensaje: ultimo?.mensaje ?? null,
    ultimoMovimiento: ultimo?.fecha ?? f.createdAt,
    fechaEmision: f.fechaEmision,
    baseImponible: f.baseImponible,
    igv: f.igv,
    impuestoBolsas: f.impuestoBolsas,
    hash: f.hash,
    codigoRespuesta: f.codigoRespuesta,
    descripcionRespuesta: f.descripcionRespuesta,
    enlaces: { xml: f.enlaceXml, cdr: f.enlaceCdr, pdf: f.enlacePdf },
    correo: f.enviarAlCliente ? f.clienteEmail : null,
    intentos: intentos.map(({ siguiente: _siguiente, ...i }) => i),
    puedeReintentar:
      !TERMINADOS.has(estado) && (reintentables === "todos" || reintentables.includes(c.localId)),
  };
}

/**
 * Reintento manual (admin o contador): vuelve a procesar el comprobante aunque esté detenido.
 * El intento queda en `envio_sunat` con quién lo pidió, y el pedido en la auditoría.
 * Lanza `ErrorDeNegocio`: `NO_AUTORIZADO`, `COMPROBANTE_NO_EXISTE`, `COMPROBANTE_TERMINADO`.
 */
export async function reintentarComprobante(
  actor: Actor,
  comprobanteId: string,
  opciones: { proveedor: ProveedorComprobantes; ip?: string | null },
): Promise<ResultadoEnvio> {
  const id = z.uuid().safeParse(comprobanteId);
  if (!id.success) throw new ErrorDeNegocio("COMPROBANTE_NO_EXISTE", "El comprobante no existe.");
  const db = obtenerDb();
  const [c] = await db
    .select({
      localId: serie.localId,
      estadoSunat: comprobante.estadoSunat,
      porDarDeBaja: comprobante.porDarDeBaja,
    })
    .from(comprobante)
    .innerJoin(serie, eq(serie.id, comprobante.serieId))
    .where(eq(comprobante.id, id.data));
  if (!c) throw new ErrorDeNegocio("COMPROBANTE_NO_EXISTE", "El comprobante no existe.");
  autorizar(actor, "comprobantes.reintentar", { localId: c.localId });
  const antes = estadoEnCaja(c.estadoSunat, c.porDarDeBaja);
  if (TERMINADOS.has(antes)) {
    throw new ErrorDeNegocio(
      "COMPROBANTE_TERMINADO",
      "Este comprobante ya terminó ante SUNAT: no hay nada que reintentar.",
    );
  }

  const r = await procesarComprobante(id.data, {
    proveedor: opciones.proveedor,
    origen: "manual",
    solicitadoPor: actor.id,
  });
  // Con la cola pausada sí se intenta (lo pide alguien a propósito); si vuelve a fallar por la
  // cuenta, la cola queda pausada con su primer motivo (revisión 2026-12-23).
  await pausarSiEsDeLaCuenta(r);
  await registrarAuditoria(db, {
    usuarioId: actor.id,
    accion: "modificar",
    entidad: "comprobante",
    entidadId: id.data,
    antes: { estado: antes },
    despues: { reintentoManual: true, estado: r.estado, siguiente: r.siguiente.tipo },
    ip: opciones.ip ?? null,
  });
  return r;
}
