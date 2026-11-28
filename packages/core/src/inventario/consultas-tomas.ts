// Consultas de tomas de inventario (docs/modulos/inventario.md, sección 7). El conteo es ciego:
// la cantidad del sistema no se muestra a nadie hasta que la toma se cierra.
import { obtenerDb } from "@aspire/db";
import {
  ajusteInventario,
  ajusteLinea,
  almacen,
  categoria,
  color,
  local,
  marca,
  producto,
  sku,
  talla,
  tomaInventario,
  tomaLectura,
  tomaResultado,
  tomaZona,
  usuario,
} from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { autorizar, localesPermitidos, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { ErrorDeNegocio } from "../errores";
import type { TipoToma } from "./tomas";
import { leerCostosExcel, MAX_FILAS_COSTOS_EXCEL, type CostosExcel } from "./costos-excel";

export type EstadoToma = "abierta" | "en_recuento" | "cerrada" | "anulada";

const MAX_TOMAS = 50;

/** Locales cuyas tomas ve el actor: donde puede contar o abrirlas. */
function alcanceTomas(actor: Actor): "todos" | string[] {
  const contar = localesPermitidos(actor, "inventario.contar");
  const ajustar = localesPermitidos(actor, "inventario.ajustar");
  if (contar === "todos" || ajustar === "todos") return "todos";
  const locales = [...new Set([...contar, ...ajustar])];
  if (locales.length === 0) autorizar(actor, "inventario.contar");
  return locales;
}

function puedeEnLocal(actor: Actor, accion: "inventario.ajustar", localId: string | null) {
  const alcance = localesPermitidos(actor, accion);
  return alcance === "todos" || (localId !== null && alcance.includes(localId));
}

const creador = alias(usuario, "creador");

export interface TomaListada {
  id: string;
  numero: string;
  almacen: { nombre: string; local: string | null };
  tipo: TipoToma;
  estado: EstadoToma;
  creadoPor: string;
  creadoEn: Date;
  cerradaEn: Date | null;
}

export async function listarTomas(actor: Actor): Promise<TomaListada[]> {
  const alcance = alcanceTomas(actor);
  const filas = await obtenerDb()
    .select({
      id: tomaInventario.id,
      numero: tomaInventario.numero,
      almacenNombre: almacen.nombre,
      local: local.codigo,
      tipo: tomaInventario.tipo,
      estado: tomaInventario.estado,
      creadoPor: creador.name,
      creadoEn: tomaInventario.createdAt,
      cerradaEn: tomaInventario.cerradaEn,
    })
    .from(tomaInventario)
    .innerJoin(almacen, eq(almacen.id, tomaInventario.almacenId))
    .leftJoin(local, eq(local.id, almacen.localId))
    .innerJoin(creador, eq(creador.id, tomaInventario.createdBy))
    .where(alcance === "todos" ? undefined : inArray(almacen.localId, alcance))
    // Primero las que siguen abiertas.
    .orderBy(
      sql`${tomaInventario.estado} in ('abierta', 'en_recuento') desc`,
      desc(tomaInventario.createdAt),
    )
    .limit(MAX_TOMAS);
  return filas.map((f) => ({
    id: f.id,
    numero: f.numero,
    almacen: { nombre: f.almacenNombre, local: f.local },
    tipo: f.tipo,
    estado: f.estado,
    creadoPor: f.creadoPor,
    creadoEn: f.creadoEn,
    cerradaEn: f.cerradaEn,
  }));
}

export interface ZonaVista {
  id: string;
  nombre: string;
  estado: "pendiente" | "contada";
  contadaPor: string | null;
  lecturas: number;
}

export interface ResultadoVista {
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  sistema: number;
  conteo: number;
  recuento: number | null;
  final: number | null;
  movido: boolean;
}

export interface TomaDetalle {
  id: string;
  numero: string;
  almacen: { id: string; nombre: string; local: string | null };
  tipo: TipoToma;
  estado: EstadoToma;
  alcance: { categorias: string[]; marcas: string[] } | null;
  creadoPor: string;
  creadoEn: Date;
  cerradaEn: Date | null;
  zonas: ZonaVista[];
  /** En recuento: solo los SKUs a recontar, sin cantidades (sigue siendo ciego). */
  aRecontar: { skuId: string; codigoSku: string; producto: string; lecturas: number }[];
  /** Al cerrar: la comparación completa. Antes, vacío. */
  resultados: ResultadoVista[];
  ajuste: { id: string; numero: string; estado: string } | null;
  /** Abrir, cerrar y anular (y poner costos si además ve costos). */
  gestiona: boolean;
  /** Puede escanear. */
  cuenta: boolean;
  conCostos: boolean;
}

export async function obtenerToma(actor: Actor, tomaId: string): Promise<TomaDetalle> {
  const alcance = alcanceTomas(actor);
  const id = z.uuid().parse(tomaId);
  const db = obtenerDb();
  const [toma] = await db
    .select({
      id: tomaInventario.id,
      numero: tomaInventario.numero,
      almacenId: almacen.id,
      almacenNombre: almacen.nombre,
      local: local.codigo,
      localId: almacen.localId,
      tipo: tomaInventario.tipo,
      estado: tomaInventario.estado,
      categoriaIds: tomaInventario.alcanceCategoriaIds,
      marcaIds: tomaInventario.alcanceMarcaIds,
      creadoPor: creador.name,
      creadoEn: tomaInventario.createdAt,
      cerradaEn: tomaInventario.cerradaEn,
      ajusteId: tomaInventario.ajusteId,
    })
    .from(tomaInventario)
    .innerJoin(almacen, eq(almacen.id, tomaInventario.almacenId))
    .leftJoin(local, eq(local.id, almacen.localId))
    .innerJoin(creador, eq(creador.id, tomaInventario.createdBy))
    .where(
      and(
        eq(tomaInventario.id, id),
        alcance === "todos" ? undefined : inArray(almacen.localId, alcance),
      ),
    );
  if (!toma) throw new ErrorDeNegocio("TOMA_NO_EXISTE", "La toma no existe.");

  const contadaPor = alias(usuario, "contada_por");
  const zonas = await db
    .select({
      id: tomaZona.id,
      nombre: tomaZona.nombre,
      estado: tomaZona.estado,
      contadaPor: contadaPor.name,
      lecturas: sql<number>`(select count(*)::int from ${tomaLectura} where ${tomaLectura.zonaId} = ${tomaZona.id})`,
    })
    .from(tomaZona)
    .leftJoin(contadaPor, eq(contadaPor.id, tomaZona.contadaPor))
    .where(eq(tomaZona.tomaId, toma.id))
    // En el orden en que se escribieron (uuidv7 crece con cada fila insertada).
    .orderBy(asc(tomaZona.id));

  let alcanceNombres: TomaDetalle["alcance"] = null;
  if (toma.tipo === "ciclica") {
    const cats = toma.categoriaIds.length
      ? await db
          .select({ nombre: categoria.nombre })
          .from(categoria)
          .where(inArray(categoria.id, toma.categoriaIds))
      : [];
    const marcas = toma.marcaIds.length
      ? await db
          .select({ nombre: marca.nombre })
          .from(marca)
          .where(inArray(marca.id, toma.marcaIds))
      : [];
    alcanceNombres = { categorias: cats.map((c) => c.nombre), marcas: marcas.map((m) => m.nombre) };
  }

  const datosResultado = () =>
    db
      .select({
        skuId: tomaResultado.skuId,
        codigoSku: sku.codigoSku,
        producto: producto.nombre,
        talla: talla.nombre,
        color: color.nombre,
        sistema: tomaResultado.sistema,
        conteo: tomaResultado.conteo,
        recuento: tomaResultado.recuento,
        final: tomaResultado.final,
        movido: tomaResultado.movido,
        requiereRecuento: tomaResultado.requiereRecuento,
      })
      .from(tomaResultado)
      .innerJoin(sku, eq(sku.id, tomaResultado.skuId))
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .leftJoin(talla, eq(talla.id, sku.tallaId))
      .leftJoin(color, eq(color.id, sku.colorId))
      .where(eq(tomaResultado.tomaId, toma.id))
      .orderBy(asc(producto.nombre), asc(talla.orden), asc(color.nombre));

  let aRecontar: TomaDetalle["aRecontar"] = [];
  let resultados: ResultadoVista[] = [];
  if (toma.estado === "en_recuento") {
    const filas = (await datosResultado()).filter((r) => r.requiereRecuento);
    const lecturas = await db
      .select({ skuId: tomaLectura.skuId })
      .from(tomaLectura)
      .where(and(eq(tomaLectura.tomaId, toma.id), eq(tomaLectura.ronda, "recuento")));
    const porSku = new Map<string, number>();
    for (const l of lecturas) porSku.set(l.skuId, (porSku.get(l.skuId) ?? 0) + 1);
    aRecontar = filas.map((r) => ({
      skuId: r.skuId,
      codigoSku: r.codigoSku,
      producto: [r.producto, r.talla, r.color].filter(Boolean).join(" · "),
      lecturas: porSku.get(r.skuId) ?? 0,
    }));
  } else if (toma.estado === "cerrada") {
    resultados = (await datosResultado()).map(({ requiereRecuento: _r, ...r }) => r);
  }

  const [aj] = toma.ajusteId
    ? await db
        .select({
          id: ajusteInventario.id,
          numero: ajusteInventario.numero,
          estado: ajusteInventario.estado,
        })
        .from(ajusteInventario)
        .where(eq(ajusteInventario.id, toma.ajusteId))
    : [];

  return {
    id: toma.id,
    numero: toma.numero,
    almacen: { id: toma.almacenId, nombre: toma.almacenNombre, local: toma.local },
    tipo: toma.tipo,
    estado: toma.estado,
    alcance: alcanceNombres,
    creadoPor: toma.creadoPor,
    creadoEn: toma.creadoEn,
    cerradaEn: toma.cerradaEn,
    zonas,
    aRecontar,
    resultados,
    ajuste: aj ?? null,
    gestiona: puedeEnLocal(actor, "inventario.ajustar", toma.localId),
    cuenta: (() => {
      const c = localesPermitidos(actor, "inventario.contar");
      return c === "todos" || (toma.localId !== null && c.includes(toma.localId));
    })(),
    conCostos: puedeEnAlgunLocal(actor, "costos.ver"),
  };
}

export interface VistaConteo {
  toma: { id: string; numero: string; estado: EstadoToma; almacen: string };
  ronda: "conteo" | "recuento";
  zona: { id: string; nombre: string; estado: "pendiente" | "contada" } | null;
  /** Lo contado en la zona (o en el recuento), por SKU: nunca el stock del sistema. */
  contado: { skuId: string; codigoSku: string; producto: string; cantidad: number }[];
  /** Mi última lectura, para borrarla si me equivoqué. */
  ultima: { codigoSku: string; producto: string; cantidad: number } | null;
}

/** Lo que ve quien cuenta en una zona (o en el recuento). */
export async function vistaConteo(
  actor: Actor,
  tomaId: string,
  zonaId: string | null,
): Promise<VistaConteo> {
  const detalle = await obtenerToma(actor, tomaId);
  if (!detalle.cuenta) autorizar(actor, "inventario.contar", { localId: "" });
  const ronda = detalle.estado === "en_recuento" ? "recuento" : "conteo";
  const zona = ronda === "conteo" ? (detalle.zonas.find((z) => z.id === zonaId) ?? null) : null;
  if (ronda === "conteo" && !zona) {
    throw new ErrorDeNegocio("ZONA_INVALIDA", "Elige una zona de esta toma.");
  }
  const db = obtenerDb();
  const filtro = and(
    eq(tomaLectura.tomaId, detalle.id),
    eq(tomaLectura.ronda, ronda),
    zona ? eq(tomaLectura.zonaId, zona.id) : undefined,
  );
  const filas = await db
    .select({
      skuId: tomaLectura.skuId,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      cantidad: sql<number>`sum(${tomaLectura.cantidad})::int`,
    })
    .from(tomaLectura)
    .innerJoin(sku, eq(sku.id, tomaLectura.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(filtro)
    .groupBy(tomaLectura.skuId, sku.codigoSku, producto.nombre)
    .orderBy(asc(sku.codigoSku));
  const [ultima] = await db
    .select({ codigoSku: sku.codigoSku, producto: producto.nombre, cantidad: tomaLectura.cantidad })
    .from(tomaLectura)
    .innerJoin(sku, eq(sku.id, tomaLectura.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(and(filtro, eq(tomaLectura.createdBy, actor.id)))
    .orderBy(desc(tomaLectura.createdAt), desc(tomaLectura.id))
    .limit(1);

  return {
    toma: {
      id: detalle.id,
      numero: detalle.numero,
      estado: detalle.estado,
      almacen: detalle.almacen.local
        ? `${detalle.almacen.local} · ${detalle.almacen.nombre}`
        : detalle.almacen.nombre,
    },
    ronda,
    zona: zona ? { id: zona.id, nombre: zona.nombre, estado: zona.estado } : null,
    contado: filas,
    ultima: ultima ?? null,
  };
}

export interface ProductoConCosto {
  productoId: string;
  codigo: string;
  nombre: string;
  unidades: number;
  skus: {
    skuId: string;
    codigoSku: string;
    detalle: string;
    cantidad: number;
    costo: string | null;
    estimado: boolean;
  }[];
}

/** Productos de un inventario inicial pendiente, con el costo que ya tienen sus líneas. */
export async function costosDeInventarioInicial(
  actor: Actor,
  ajusteId: string,
): Promise<{
  ajuste: { id: string; numero: string; estado: string };
  productos: ProductoConCosto[];
}> {
  autorizar(actor, "costos.ver");
  const id = z.uuid().parse(ajusteId);
  const db = obtenerDb();
  const [aj] = await db
    .select({
      id: ajusteInventario.id,
      numero: ajusteInventario.numero,
      estado: ajusteInventario.estado,
      motivo: ajusteInventario.motivo,
    })
    .from(ajusteInventario)
    .where(eq(ajusteInventario.id, id));
  if (!aj || aj.motivo !== "inventario_inicial") {
    throw new ErrorDeNegocio("AJUSTE_NO_EXISTE", "El inventario inicial no existe.");
  }
  const lineas = await db
    .select({
      skuId: ajusteLinea.skuId,
      codigoSku: sku.codigoSku,
      productoId: producto.id,
      codigo: producto.codigo,
      nombre: producto.nombre,
      talla: talla.nombre,
      color: color.nombre,
      cantidad: ajusteLinea.cantidadContada,
      costo: ajusteLinea.costoUnitario,
      estimado: ajusteLinea.costoEstimado,
    })
    .from(ajusteLinea)
    .innerJoin(sku, eq(sku.id, ajusteLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(eq(ajusteLinea.ajusteId, aj.id))
    .orderBy(asc(producto.nombre), asc(talla.orden), asc(color.nombre));

  const productos = new Map<string, ProductoConCosto>();
  for (const l of lineas) {
    const p = productos.get(l.productoId) ?? {
      productoId: l.productoId,
      codigo: l.codigo,
      nombre: l.nombre,
      unidades: 0,
      skus: [],
    };
    p.unidades += l.cantidad ?? 0;
    p.skus.push({
      skuId: l.skuId,
      codigoSku: l.codigoSku,
      detalle: [l.talla, l.color].filter(Boolean).join(" · "),
      cantidad: l.cantidad ?? 0,
      costo: l.costo,
      estimado: l.estimado,
    });
    productos.set(l.productoId, p);
  }
  return {
    ajuste: { id: aj.id, numero: aj.numero, estado: aj.estado },
    productos: [...productos.values()],
  };
}

// ── Costos del inventario inicial por Excel (sección 5) ─────────────────────

/** Lo que entrega el lector del .xlsx. Tope holgado: las filas en blanco no cuentan. */
const esquemaHojaCostos = z
  .array(
    z.array(z.union([z.string().max(1000), z.number(), z.boolean(), z.date(), z.null()])).max(60),
  )
  .max(MAX_FILAS_COSTOS_EXCEL * 3, "El archivo tiene demasiadas filas.");

/**
 * Quien puede subir costos. La acción del servidor la llama ANTES de abrir el archivo:
 * descomprimir un .xlsx cuesta memoria y CPU, y no debe hacerlo quien no ve costos.
 */
export function autorizarCostosExcel(actor: Actor): void {
  autorizar(actor, "costos.ver");
}

/**
 * Lee la hoja de costos contra lo contado en el inventario inicial. No escribe nada: la
 * pantalla llena sus campos y se guarda con `guardarCostosIniciales`.
 */
export async function leerCostosInicialesDeExcel(
  actor: Actor,
  ajusteId: string,
  entrada: unknown,
): Promise<CostosExcel> {
  autorizar(actor, "costos.ver");
  const hoja = esquemaHojaCostos.parse(entrada);
  const { ajuste, productos } = await costosDeInventarioInicial(actor, ajusteId);
  if (ajuste.estado !== "borrador") {
    throw new ErrorDeNegocio(
      "AJUSTE_NO_PENDIENTE",
      "Solo se ponen costos a un inventario inicial pendiente.",
    );
  }
  return leerCostosExcel(hoja, productos);
}
