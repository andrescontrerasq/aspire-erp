// Fotos de producto: servicios (docs/modulos/catalogo.md, secciones 13.2 a 13.8).
//
// Subir: primero se procesa la foto (reglas puras de `fotos.ts`) y se guarda el archivo; después,
// en una sola transacción, la fila, el evento a la tienda y la auditoría. Si la base falla queda un
// archivo sin registro: inofensivo, nadie lo referencia (13.4). Las filas no se borran: reemplazar
// o quitar llena `reemplazada_en`; es el historial.
//
// Dos subidas simultáneas al mismo color se ordenan con el candado de la fila del producto: la
// segunda ve la vigente de la primera y la reemplaza. El índice único parcial de la migración 0033
// lo garantiza además en la base.
import { obtenerDb } from "@aspire/db";
import { color, producto, productoFoto, sku, usuario } from "@aspire/db/schema";
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { obtenerAlmacenFotos, type AlmacenFotos } from "./almacen-fotos";
import { claveFoto, FotoInvalida, procesarFoto } from "./fotos";
import type { Tx } from "./productos";
import { emitirProductoWeb } from "./publicacion-web";

/** Días que se guardan los archivos de una foto reemplazada o quitada (13.4). */
export const DIAS_ARCHIVO_REEMPLAZADA = 90;
const MS_DIA = 24 * 60 * 60 * 1000;

export interface DependenciasFotos {
  almacen?: AlmacenFotos;
}

const almacenDe = (deps: DependenciasFotos) => deps.almacen ?? obtenerAlmacenFotos();

/** La condición «mismo color», también para el producto sin color (`color_id` nulo). */
const mismoColor = (
  columna: typeof productoFoto.colorId | typeof sku.colorId,
  id: string | null,
) => (id === null ? isNull(columna) : eq(columna, id));

/** Que el producto exista y use ese color en al menos un SKU, activo o no (13.2). */
async function verificarColor(tx: Tx, productoId: string, colorId: string | null): Promise<void> {
  const [p] = await tx
    .select({ id: producto.id })
    .from(producto)
    .where(eq(producto.id, productoId));
  if (!p) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
  const [s] = await tx
    .select({ id: sku.id })
    .from(sku)
    .where(and(eq(sku.productoId, productoId), mismoColor(sku.colorId, colorId)))
    .limit(1);
  if (!s) {
    throw new FotoInvalida(
      "color_no_pertenece",
      colorId === null
        ? "Este producto tiene colores: sube la foto de cada color."
        : "Ese color no es de este producto.",
    );
  }
}

async function vigenteDe(tx: Tx, productoId: string, colorId: string | null) {
  const [f] = await tx
    .select({ id: productoFoto.id, hash: productoFoto.hash })
    .from(productoFoto)
    .where(
      and(
        eq(productoFoto.productoId, productoId),
        mismoColor(productoFoto.colorId, colorId),
        isNull(productoFoto.reemplazadaEn),
      ),
    );
  return f ?? null;
}

export const MENSAJE_MISMA_FOTO = "Es la misma foto que ya está.";

export interface ResultadoSubida {
  estado: "subida" | "reemplazada" | "sin_cambios";
  fotoId: string;
  mensaje: string;
}

/**
 * Sube la foto de un color (o del producto sin color, con `colorId` nulo). Si ya había una, la
 * reemplaza. La misma foto otra vez (mismo hash que la vigente) no crea nada ni emite evento.
 */
export async function subirFoto(
  actor: Actor,
  entrada: { productoId: string; colorId: string | null; archivo: Uint8Array },
  ip: string | null,
  deps: DependenciasFotos = {},
): Promise<ResultadoSubida> {
  autorizar(actor, "catalogo.gestionar");
  const { productoId, colorId } = entrada;
  const db = obtenerDb();

  // Lo barato primero: que el color sea del producto, antes de procesar la imagen.
  await db.transaction((tx) => verificarColor(tx, productoId, colorId));
  const foto = await procesarFoto(entrada.archivo);
  const previa = await db.transaction((tx) => vigenteDe(tx, productoId, colorId));
  if (previa?.hash === foto.hash) {
    return { estado: "sin_cambios", fotoId: previa.id, mensaje: MENSAJE_MISMA_FOTO };
  }

  const { clave, claveMiniatura } = claveFoto(productoId, colorId, foto.hash);
  const almacen = almacenDe(deps);
  await almacen.guardar(clave, foto.principal);
  await almacen.guardar(claveMiniatura, foto.miniatura);

  return db.transaction(async (tx) => {
    await tx
      .select({ id: producto.id })
      .from(producto)
      .where(eq(producto.id, productoId))
      .for("update");
    await verificarColor(tx, productoId, colorId);
    const anterior = await vigenteDe(tx, productoId, colorId);
    if (anterior?.hash === foto.hash) {
      return { estado: "sin_cambios", fotoId: anterior.id, mensaje: MENSAJE_MISMA_FOTO } as const;
    }

    const ahora = new Date();
    if (anterior) {
      await tx
        .update(productoFoto)
        .set({ reemplazadaEn: ahora })
        .where(eq(productoFoto.id, anterior.id));
    }
    const [nueva] = await tx
      .insert(productoFoto)
      .values({
        productoId,
        colorId,
        archivo: clave,
        archivoMiniatura: claveMiniatura,
        hash: foto.hash,
        ancho: foto.ancho,
        alto: foto.alto,
        bytes: foto.bytes,
        createdBy: actor.id,
      })
      .returning({ id: productoFoto.id });
    if (!nueva) throw new Error("No se guardó la foto.");
    if (anterior) {
      await tx
        .update(productoFoto)
        .set({ reemplazadaPor: nueva.id })
        .where(eq(productoFoto.id, anterior.id));
    }

    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: anterior ? "modificar" : "crear",
      entidad: "producto_foto",
      entidadId: nueva.id,
      // `sha256` y no `hash`: la auditoría descarta las claves que dicen «hash» (secretos).
      antes: anterior
        ? { productoId, colorId, fotoId: anterior.id, sha256: anterior.hash }
        : undefined,
      despues: { productoId, colorId, sha256: foto.hash, ancho: foto.ancho, alto: foto.alto },
      ip,
    });
    await emitirProductoWeb(tx, productoId);
    return anterior
      ? { estado: "reemplazada", fotoId: nueva.id, mensaje: "Foto reemplazada." }
      : { estado: "subida", fotoId: nueva.id, mensaje: "Foto subida." };
  });
}

export interface ResultadoQuitar {
  /** Aviso si el producto está publicado: en la web ese color queda sin foto (13.9, punto 6). */
  aviso: string | null;
}

/** Quita la foto vigente del color. No la bloquea si el producto está publicado: avisa. */
export async function quitarFoto(
  actor: Actor,
  entrada: { productoId: string; colorId: string | null },
  ip: string | null,
): Promise<ResultadoQuitar> {
  autorizar(actor, "catalogo.gestionar");
  const { productoId, colorId } = entrada;
  return obtenerDb().transaction(async (tx) => {
    const [p] = await tx
      .select({ publicado: producto.publicadoWeb })
      .from(producto)
      .where(eq(producto.id, productoId))
      .for("update");
    if (!p) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
    const vigente = await vigenteDe(tx, productoId, colorId);
    if (!vigente) throw new ErrorDeNegocio("FOTO_NO_EXISTE", "Ese color no tiene foto.");

    await tx
      .update(productoFoto)
      .set({ reemplazadaEn: new Date() })
      .where(eq(productoFoto.id, vigente.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "desactivar",
      entidad: "producto_foto",
      entidadId: vigente.id,
      antes: { productoId, colorId, sha256: vigente.hash },
      despues: { productoId, colorId, quitada: true, publicadoWeb: p.publicado },
      ip,
    });
    await emitirProductoWeb(tx, productoId);
    return {
      aviso: p.publicado
        ? colorId === null
          ? "En la web el producto quedará sin foto."
          : "En la web este color quedará sin foto."
        : null,
    };
  });
}

// ── Lectura para el ERP ─────────────────────────────────────────────────────

export interface FotoDeColor {
  /** Nulo = producto sin color. */
  colorId: string | null;
  colorNombre: string | null;
  colorHex: string | null;
  foto: {
    id: string;
    hash: string;
    ancho: number;
    alto: number;
    subidaEn: Date;
    subidaPor: string | null;
  } | null;
}

/** Un lugar por cada color que usa el producto (o uno solo si no tiene color), con su foto. */
export async function fotosDeProducto(actor: Actor, productoId: string): Promise<FotoDeColor[]> {
  autorizar(actor, "catalogo.ver");
  const db = obtenerDb();
  const colores = await db
    .selectDistinct({ id: sku.colorId, nombre: color.nombre, hex: color.hex })
    .from(sku)
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(eq(sku.productoId, productoId))
    .orderBy(asc(color.nombre));
  const fotos = await db
    .select({
      id: productoFoto.id,
      colorId: productoFoto.colorId,
      hash: productoFoto.hash,
      ancho: productoFoto.ancho,
      alto: productoFoto.alto,
      subidaEn: productoFoto.createdAt,
      subidaPor: usuario.name,
    })
    .from(productoFoto)
    .leftJoin(usuario, eq(usuario.id, productoFoto.createdBy))
    .where(and(eq(productoFoto.productoId, productoId), isNull(productoFoto.reemplazadaEn)));
  return colores.map((c) => {
    const f = fotos.find((x) => x.colorId === c.id);
    return {
      colorId: c.id,
      colorNombre: c.nombre,
      colorHex: c.hex,
      foto: f
        ? {
            id: f.id,
            hash: f.hash,
            ancho: f.ancho,
            alto: f.alto,
            subidaEn: f.subidaEn,
            subidaPor: f.subidaPor,
          }
        : null,
    };
  });
}

/**
 * Para la lista de productos: la foto vigente del primer color con foto (por nombre del color) de
 * cada producto. Los que no tienen ninguna no aparecen.
 */
export async function miniaturasDeProductos(
  actor: Actor,
  productoIds: readonly string[],
): Promise<Map<string, string>> {
  autorizar(actor, "catalogo.ver");
  if (productoIds.length === 0) return new Map();
  const filas = await obtenerDb()
    .select({ productoId: productoFoto.productoId, id: productoFoto.id })
    .from(productoFoto)
    .leftJoin(color, eq(color.id, productoFoto.colorId))
    .where(
      and(inArray(productoFoto.productoId, [...productoIds]), isNull(productoFoto.reemplazadaEn)),
    )
    .orderBy(asc(color.nombre));
  const mapa = new Map<string, string>();
  for (const f of filas) if (!mapa.has(f.productoId)) mapa.set(f.productoId, f.id);
  return mapa;
}

/**
 * Condición para `listarProductos`: el producto tiene algún color (o el «sin color») con un SKU
 * activo y sin foto vigente. Es lo que operaciones debe fotografiar primero (13.1).
 */
export function condicionSinFoto(): SQL {
  return sql`exists (
    select 1 from ${sku} s
    where s.producto_id = ${producto.id} and s.activo
      and not exists (
        select 1 from ${productoFoto} f
        where f.producto_id = s.producto_id
          and f.color_id is not distinct from s.color_id
          and f.reemplazada_en is null
      )
  )`;
}

/**
 * Los bytes de una foto para mostrarla en el ERP (con sesión y `catalogo.ver`; 13.8). También de
 * una reemplazada, mientras su archivo exista. `null` si no existe.
 */
export async function leerFotoErp(
  actor: Actor,
  fotoId: string,
  opciones: { miniatura?: boolean } = {},
  deps: DependenciasFotos = {},
): Promise<{ bytes: Uint8Array; hash: string } | null> {
  autorizar(actor, "catalogo.ver");
  const [f] = await obtenerDb()
    .select({
      clave: productoFoto.archivo,
      claveMiniatura: productoFoto.archivoMiniatura,
      hash: productoFoto.hash,
    })
    .from(productoFoto)
    .where(and(eq(productoFoto.id, fotoId), isNull(productoFoto.archivoBorradoEn)));
  if (!f) return null;
  const bytes = await almacenDe(deps).leer(opciones.miniatura ? f.claveMiniatura : f.clave);
  return bytes ? { bytes, hash: f.hash } : null;
}

// ── Para la tienda ──────────────────────────────────────────────────────────

/**
 * La versión reducida de una foto para `GET /v1/fotos/{id}` (13.7). Corre en `apps/api` con el rol
 * `aspire_api`. Solo si su producto está publicado y el archivo aún existe: vigente, o reemplazada
 * o quitada hace menos de 90 días. Si no, `null`, sin decir por qué.
 */
export async function fotoParaTienda(
  fotoId: string,
  opciones: { ahora?: Date } = {},
  deps: DependenciasFotos = {},
): Promise<{ bytes: Uint8Array; hash: string } | null> {
  const limite = new Date(
    (opciones.ahora ?? new Date()).getTime() - DIAS_ARCHIVO_REEMPLAZADA * MS_DIA,
  );
  const [f] = await obtenerDb()
    .select({ clave: productoFoto.archivo, hash: productoFoto.hash })
    .from(productoFoto)
    .innerJoin(producto, eq(producto.id, productoFoto.productoId))
    .where(
      and(
        eq(productoFoto.id, fotoId),
        eq(producto.publicadoWeb, true),
        isNull(productoFoto.archivoBorradoEn),
        or(isNull(productoFoto.reemplazadaEn), gt(productoFoto.reemplazadaEn, limite)),
      ),
    );
  if (!f) return null;
  const bytes = await almacenDe(deps).leer(f.clave);
  return bytes ? { bytes, hash: f.hash } : null;
}

// ── Limpieza (tarea diaria del worker) ──────────────────────────────────────

/**
 * Borra los archivos (foto y miniatura) de las fotos reemplazadas o quitadas hace más de 90 días y
 * llena `archivo_borrado_en` (13.4). Solo borra lo que la base conoce y ya no está vigente; nunca
 * recorre el almacenamiento. Si otra fila que aún lo necesita usa el mismo archivo (la misma foto
 * se volvió a subir al mismo color), no lo borra: solo marca la fila vieja.
 */
export async function limpiarFotosReemplazadas(
  opciones: { ahora?: Date; lote?: number } = {},
  deps: DependenciasFotos = {},
): Promise<{ archivosBorrados: number; filas: number }> {
  const ahora = opciones.ahora ?? new Date();
  const limite = new Date(ahora.getTime() - DIAS_ARCHIVO_REEMPLAZADA * MS_DIA);
  const almacen = almacenDe(deps);
  const db = obtenerDb();
  const candidatas = await db
    .select({
      id: productoFoto.id,
      clave: productoFoto.archivo,
      miniatura: productoFoto.archivoMiniatura,
    })
    .from(productoFoto)
    .where(and(lt(productoFoto.reemplazadaEn, limite), isNull(productoFoto.archivoBorradoEn)))
    .orderBy(asc(productoFoto.reemplazadaEn))
    .limit(opciones.lote ?? 500);

  let archivosBorrados = 0;
  for (const c of candidatas) {
    const [enUso] = await db
      .select({ id: productoFoto.id })
      .from(productoFoto)
      .where(
        and(
          eq(productoFoto.archivo, c.clave),
          ne(productoFoto.id, c.id),
          isNull(productoFoto.archivoBorradoEn),
          or(isNull(productoFoto.reemplazadaEn), gte(productoFoto.reemplazadaEn, limite)),
        ),
      )
      .limit(1);
    if (!enUso) {
      await almacen.borrar(c.clave);
      await almacen.borrar(c.miniatura);
      archivosBorrados++;
    }
    // Solo después de borrar: si el almacenamiento falla, mañana se reintenta.
    await db
      .update(productoFoto)
      .set({ archivoBorradoEn: ahora })
      .where(and(eq(productoFoto.id, c.id), isNotNull(productoFoto.reemplazadaEn)));
  }
  return { archivosBorrados, filas: candidatas.length };
}
