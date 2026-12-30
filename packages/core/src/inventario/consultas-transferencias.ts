// Consultas de transferencias (docs/modulos/inventario.md, secciones 8 y 9). Recepción ciega:
// mientras está en camino, quien recibe en el destino no ve las cantidades enviadas.
import { obtenerDb } from "@aspire/db";
import {
  ajusteInventario,
  almacen,
  color,
  local,
  producto,
  sku,
  talla,
  transferencia,
  transferenciaLinea,
  usuario,
} from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { ErrorDeNegocio } from "../errores";
import type { EstadoTransferencia } from "./transferencias";

const MAX_TRANSFERENCIAS = 100;

const origenA = alias(almacen, "origen");
const destinoA = alias(almacen, "destino");
const origenL = alias(local, "origen_local");
const destinoL = alias(local, "destino_local");
const creador = alias(usuario, "creador");
const enviador = alias(usuario, "enviador");
const receptor = alias(usuario, "receptor");

function enAlcance(alcance: "todos" | readonly string[], localId: string | null): boolean {
  return alcance === "todos" || (localId !== null && alcance.includes(localId));
}

/** Locales cuyas transferencias ve el actor (como origen o destino). */
function alcanceTransferencias(actor: Actor): "todos" | string[] {
  const gestionar = localesPermitidos(actor, "transferencias.gestionar");
  const recibir = localesPermitidos(actor, "transferencias.recibir");
  if (gestionar === "todos" || recibir === "todos") return "todos";
  const locales = [...new Set([...gestionar, ...recibir])];
  if (locales.length === 0) autorizar(actor, "transferencias.gestionar");
  return locales;
}

export const esquemaFiltrosTransferencias = z.object({
  /** «pendientes» = borrador y enviadas. */
  estado: z
    .enum(["pendientes", "borrador", "enviada", "recibida", "recibida_con_diferencias", "anulada"])
    .nullable()
    .catch("pendientes"),
});
export type FiltrosTransferencias = z.infer<typeof esquemaFiltrosTransferencias>;

interface AlmacenCorto {
  id: string;
  nombre: string;
  local: string | null;
}

export interface TransferenciaListada {
  id: string;
  numero: string;
  origen: AlmacenCorto;
  destino: AlmacenCorto;
  estado: EstadoTransferencia;
  creadoPor: string;
  creadoEn: Date;
  enviadaEn: Date | null;
  recibidaEn: Date | null;
  /** Está en camino y el actor puede recibirla (en el destino y sin haberla enviado). */
  porRecibir: boolean;
}

const columnasCabecera = {
  id: transferencia.id,
  numero: transferencia.numero,
  origenId: origenA.id,
  origenNombre: origenA.nombre,
  origenLocal: origenL.codigo,
  origenLocalId: origenA.localId,
  destinoId: destinoA.id,
  destinoNombre: destinoA.nombre,
  destinoLocal: destinoL.codigo,
  destinoLocalId: destinoA.localId,
  estado: transferencia.estado,
  observacion: transferencia.observacion,
  createdBy: transferencia.createdBy,
  creadoPor: creador.name,
  creadoEn: transferencia.createdAt,
  enviadaPorId: transferencia.enviadaPor,
  enviadaPor: enviador.name,
  enviadaEn: transferencia.enviadaEn,
  recibidaPor: receptor.name,
  recibidaEn: transferencia.recibidaEn,
};

function cabeceras() {
  return obtenerDb()
    .select(columnasCabecera)
    .from(transferencia)
    .innerJoin(origenA, eq(origenA.id, transferencia.almacenOrigenId))
    .leftJoin(origenL, eq(origenL.id, origenA.localId))
    .innerJoin(destinoA, eq(destinoA.id, transferencia.almacenDestinoId))
    .leftJoin(destinoL, eq(destinoL.id, destinoA.localId))
    .innerJoin(creador, eq(creador.id, transferencia.createdBy))
    .leftJoin(enviador, eq(enviador.id, transferencia.enviadaPor))
    .leftJoin(receptor, eq(receptor.id, transferencia.recibidaPor));
}

type Cabecera = Awaited<ReturnType<typeof cabeceras>>[number];

function filtroAlcance(alcance: "todos" | string[]) {
  return alcance === "todos"
    ? undefined
    : or(inArray(origenA.localId, alcance), inArray(destinoA.localId, alcance));
}

function puedeRecibir(actor: Actor, c: Cabecera): boolean {
  return (
    c.estado === "enviada" &&
    c.enviadaPorId !== actor.id &&
    enAlcance(localesPermitidos(actor, "transferencias.recibir"), c.destinoLocalId)
  );
}

export async function listarTransferencias(
  actor: Actor,
  entrada: FiltrosTransferencias,
): Promise<TransferenciaListada[]> {
  const alcance = alcanceTransferencias(actor);
  const { estado } = esquemaFiltrosTransferencias.parse(entrada);
  const filas = await cabeceras()
    .where(
      and(
        filtroAlcance(alcance),
        estado === "pendientes"
          ? inArray(transferencia.estado, ["borrador", "enviada"])
          : estado
            ? eq(transferencia.estado, estado)
            : undefined,
      ),
    )
    .orderBy(desc(transferencia.createdAt))
    .limit(MAX_TRANSFERENCIAS);
  return filas.map((c) => ({
    id: c.id,
    numero: c.numero,
    origen: { id: c.origenId, nombre: c.origenNombre, local: c.origenLocal },
    destino: { id: c.destinoId, nombre: c.destinoNombre, local: c.destinoLocal },
    estado: c.estado,
    creadoPor: c.creadoPor,
    creadoEn: c.creadoEn,
    enviadaEn: c.enviadaEn,
    recibidaEn: c.recibidaEn,
    porRecibir: puedeRecibir(actor, c),
  }));
}

export interface LineaTransferenciaVista {
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  /** Pide una serie por unidad al enviar y al recibir (garantias.md 4.3). */
  controlaSerie: boolean;
  /** `null` mientras está en camino para quien solo recibe (recepción ciega). */
  cantidadEnviada: number | null;
  cantidadRecibida: number | null;
}

export interface TransferenciaDetalle {
  id: string;
  numero: string;
  origen: AlmacenCorto;
  destino: AlmacenCorto;
  estado: EstadoTransferencia;
  observacion: string | null;
  creadoPor: string;
  creadoEn: Date;
  enviadaPor: string | null;
  enviadaEn: Date | null;
  recibidaPor: string | null;
  recibidaEn: Date | null;
  lineas: LineaTransferenciaVista[];
  unidades: number | null;
  /** `visible`: el actor puede abrirlo (el faltante está en tránsito: solo admin y operaciones). */
  ajustes: { id: string; numero: string; motivo: string; estado: string; visible: boolean }[];
  /** Enviar, editar o anular (en el origen). */
  gestiona: boolean;
  puedeRecibir: boolean;
}

export async function obtenerTransferencia(
  actor: Actor,
  transferenciaId: string,
): Promise<TransferenciaDetalle> {
  const alcance = alcanceTransferencias(actor);
  const id = z.uuid().parse(transferenciaId);
  const [c] = await cabeceras().where(and(eq(transferencia.id, id), filtroAlcance(alcance)));
  if (!c) throw new ErrorDeNegocio("TRANSFERENCIA_NO_EXISTE", "La transferencia no existe.");

  const gestiona = enAlcance(localesPermitidos(actor, "transferencias.gestionar"), c.origenLocalId);
  const ciega = c.estado === "enviada" && !gestiona;
  const db = obtenerDb();
  const lineas = await db
    .select({
      skuId: transferenciaLinea.skuId,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      talla: talla.nombre,
      color: color.nombre,
      controlaSerie: producto.controlaSerie,
      cantidadEnviada: transferenciaLinea.cantidadEnviada,
      cantidadRecibida: transferenciaLinea.cantidadRecibida,
    })
    .from(transferenciaLinea)
    .innerJoin(sku, eq(sku.id, transferenciaLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(eq(transferenciaLinea.transferenciaId, c.id))
    .orderBy(asc(producto.nombre), asc(talla.orden), asc(color.nombre));
  const ajustes = await db
    .select({
      id: ajusteInventario.id,
      numero: ajusteInventario.numero,
      motivo: ajusteInventario.motivo,
      estado: ajusteInventario.estado,
      localId: almacen.localId,
    })
    .from(ajusteInventario)
    .innerJoin(almacen, eq(almacen.id, ajusteInventario.almacenId))
    .where(eq(ajusteInventario.transferenciaId, c.id))
    .orderBy(asc(ajusteInventario.createdAt));

  return {
    id: c.id,
    numero: c.numero,
    origen: { id: c.origenId, nombre: c.origenNombre, local: c.origenLocal },
    destino: { id: c.destinoId, nombre: c.destinoNombre, local: c.destinoLocal },
    estado: c.estado,
    observacion: c.observacion,
    creadoPor: c.creadoPor,
    creadoEn: c.creadoEn,
    enviadaPor: c.enviadaPor,
    enviadaEn: c.enviadaEn,
    recibidaPor: c.recibidaPor,
    recibidaEn: c.recibidaEn,
    lineas: lineas.map((l) => ({ ...l, cantidadEnviada: ciega ? null : l.cantidadEnviada })),
    unidades: ciega ? null : lineas.reduce((n, l) => n + l.cantidadEnviada, 0),
    ajustes: ajustes.map(({ localId, ...a }) => ({
      ...a,
      visible:
        enAlcance(localesPermitidos(actor, "inventario.ajustar"), localId) ||
        enAlcance(localesPermitidos(actor, "inventario.aprobar_ajuste"), localId),
    })),
    gestiona,
    puedeRecibir: puedeRecibir(actor, c),
  };
}

/** Almacenes de origen (donde puede enviar) y de destino (cualquier local activo). */
export async function almacenesParaTransferir(actor: Actor) {
  const alcance = localesPermitidos(actor, "transferencias.gestionar");
  if (alcance !== "todos" && alcance.length === 0) autorizar(actor, "transferencias.gestionar");
  const todos = await obtenerDb()
    .select({
      id: almacen.id,
      nombre: almacen.nombre,
      local: local.codigo,
      localId: almacen.localId,
    })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(and(eq(almacen.activo, true), eq(almacen.tipo, "normal")))
    .orderBy(asc(local.codigo));
  return {
    origenes: todos.filter((a) => enAlcance(alcance, a.localId)),
    destinos: todos,
  };
}

/** Unidades en tránsito ahora (para el aviso de la lista). */
export async function unidadesEnTransito(actor: Actor): Promise<number> {
  alcanceTransferencias(actor);
  const [fila] = await obtenerDb().execute<{ unidades: number }>(
    sql`select coalesce(sum(e.cantidad), 0)::int as unidades from erp.existencia e
        join erp.almacen a on a.id = e.almacen_id where a.tipo = 'transito'`,
  );
  return fila?.unidades ?? 0;
}
