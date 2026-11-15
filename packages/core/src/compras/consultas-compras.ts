// Consultas de órdenes y recepciones (docs/modulos/compras.md, secciones 5, 6 y 8). Solo leen.
// Los documentos los ve quien tiene `compras.ver_documentos`; quien solo recibe (la encargada)
// tiene su propia vista, sin cantidades pedidas ni costos.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  empresa,
  existencia,
  facturaProveedor,
  facturaProveedorRecepcion,
  local,
  ordenCompra,
  ordenCompraLinea,
  producto,
  proveedor,
  recepcion,
  recepcionLinea,
  sku,
  usuario,
} from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, isNull, not, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { autorizar, ErrorNoAutorizado, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { ErrorDeNegocio, esErrorDeNegocio } from "../errores";
import { validarLiberacion } from "./liberacion";
import { validarAccionOrden, type EstadoOrden, type EstadoRecepcion } from "./orden";
import {
  comoCompraPorLiberar,
  leerLiberaciones,
  type DocumentoPorLiberar,
  type LiberacionGuardada,
} from "./servicio-liberacion";

const LIMITE_LISTA = 200;

export interface LiberacionVista extends LiberacionGuardada {
  /** Es de la ronda vigente: cuenta para la liberación en curso. */
  vigente: boolean;
}

export interface LineaOrdenVista {
  id: string;
  skuId: string;
  codigoSku: string;
  producto: string;
  cantidad: number;
  cantidadRecibida: number;
  pendiente: number;
  /** Sin IGV, 6 decimales. */
  valorUnitario: string;
  afectacionIgv: string;
  baseImponible: string;
  igv: string;
  total: string;
}

export interface OrdenResumen {
  id: string;
  numero: string;
  estado: EstadoOrden;
  proveedorId: string;
  proveedor: string;
  almacenDestinoId: string;
  local: string;
  /** `YYYY-MM-DD`. */
  fecha: string;
  conCreditoFiscal: boolean;
  nivelesRequeridos: number | null;
  total: string;
  creadoPorId: string;
  creadoPor: string;
}

export interface OrdenDetalle extends OrdenResumen {
  ronda: number;
  observacion: string | null;
  baseImponible: string;
  igv: string;
  lineas: LineaOrdenVista[];
  /** De todas las rondas, en orden; las de rondas anteriores quedan como historial. */
  liberaciones: LiberacionVista[];
  recepciones: { id: string; numero: string; fecha: Date }[];
}

const columnasOrden = {
  id: ordenCompra.id,
  numero: ordenCompra.numero,
  estado: ordenCompra.estado,
  proveedorId: ordenCompra.proveedorId,
  proveedor: proveedor.razonSocial,
  almacenDestinoId: ordenCompra.almacenDestinoId,
  local: local.nombre,
  fecha: ordenCompra.fecha,
  conCreditoFiscal: ordenCompra.conCreditoFiscal,
  nivelesRequeridos: ordenCompra.nivelesRequeridos,
  total: ordenCompra.total,
  creadoPorId: ordenCompra.createdBy,
  creadoPor: usuario.name,
};

function ordenesCon(columnas: typeof columnasOrden) {
  return obtenerDb()
    .select(columnas)
    .from(ordenCompra)
    .innerJoin(proveedor, eq(proveedor.id, ordenCompra.proveedorId))
    .innerJoin(almacen, eq(almacen.id, ordenCompra.almacenDestinoId))
    .innerJoin(local, eq(local.id, almacen.localId))
    .innerJoin(usuario, eq(usuario.id, ordenCompra.createdBy));
}

export const esquemaFiltrosOrdenes = z.object({
  estado: z
    .enum([
      "borrador",
      "por_liberar",
      "rechazada",
      "emitida",
      "recibida_parcial",
      "recibida",
      "cerrada",
      "anulada",
    ])
    .nullable()
    .catch(null),
  proveedorId: z.uuid().nullable().catch(null),
});
export type FiltrosOrdenes = Partial<z.infer<typeof esquemaFiltrosOrdenes>>;

/** Órdenes de compra por estado y proveedor, de la más nueva a la más antigua. */
export async function listarOrdenes(
  actor: Actor,
  filtros: FiltrosOrdenes = {},
): Promise<OrdenResumen[]> {
  autorizar(actor, "compras.ver_documentos");
  const { estado, proveedorId } = esquemaFiltrosOrdenes.parse({
    estado: filtros.estado ?? null,
    proveedorId: filtros.proveedorId ?? null,
  });
  const condiciones: SQL[] = [];
  if (estado) condiciones.push(eq(ordenCompra.estado, estado));
  if (proveedorId) condiciones.push(eq(ordenCompra.proveedorId, proveedorId));
  return ordenesCon(columnasOrden)
    .where(and(...condiciones))
    .orderBy(desc(ordenCompra.id))
    .limit(LIMITE_LISTA);
}

/** La orden completa: lo pedido, lo recibido y lo pendiente por línea, y sus liberaciones. */
export async function obtenerOrden(actor: Actor, ordenId: string): Promise<OrdenDetalle> {
  autorizar(actor, "compras.ver_documentos");
  const id = z.uuid().parse(ordenId);
  const db = obtenerDb();
  const [cabecera] = await ordenesCon(columnasOrden).where(eq(ordenCompra.id, id));
  const [resto] = await db
    .select({
      ronda: ordenCompra.ronda,
      observacion: ordenCompra.observacion,
      baseImponible: ordenCompra.baseImponible,
      igv: ordenCompra.igv,
    })
    .from(ordenCompra)
    .where(eq(ordenCompra.id, id));
  if (!cabecera || !resto) {
    throw new ErrorDeNegocio("ORDEN_NO_EXISTE", "La orden de compra no existe.");
  }

  const lineas = await db
    .select({
      id: ordenCompraLinea.id,
      skuId: ordenCompraLinea.skuId,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      cantidad: ordenCompraLinea.cantidad,
      cantidadRecibida: ordenCompraLinea.cantidadRecibida,
      valorUnitario: ordenCompraLinea.valorUnitario,
      afectacionIgv: ordenCompraLinea.afectacionIgv,
      baseImponible: ordenCompraLinea.baseImponible,
      igv: ordenCompraLinea.igv,
      total: ordenCompraLinea.total,
    })
    .from(ordenCompraLinea)
    .innerJoin(sku, eq(sku.id, ordenCompraLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(eq(ordenCompraLinea.ordenCompraId, id))
    .orderBy(asc(ordenCompraLinea.id));
  const liberaciones = await leerLiberaciones(db, { tipo: "orden", id });
  const recepciones = await db
    .select({ id: recepcion.id, numero: recepcion.numero, fecha: recepcion.fecha })
    .from(recepcion)
    .where(eq(recepcion.ordenCompraId, id))
    .orderBy(asc(recepcion.id));

  return {
    ...cabecera,
    ...resto,
    lineas: lineas.map((l) => ({ ...l, pendiente: l.cantidad - l.cantidadRecibida })),
    liberaciones: liberaciones.map((l) => ({ ...l, vigente: l.ronda === resto.ronda })),
    recepciones,
  };
}

export interface OrdenParaRecibir {
  id: string;
  numero: string;
  proveedor: string;
  estado: EstadoOrden;
  /** Los productos de la orden, para buscarlos al contar. Sin cuánto se pidió ni a qué precio. */
  lineas: { skuId: string; codigoSku: string; producto: string }[];
}

/**
 * La orden como la ve quien la recibe (recepción ciega): sin cantidades pedidas ni costos.
 * Exige `compras.recibir` en el local del almacén de destino.
 */
export async function obtenerOrdenParaRecibir(
  actor: Actor,
  ordenId: string,
): Promise<OrdenParaRecibir> {
  const id = z.uuid().parse(ordenId);
  const db = obtenerDb();
  const [orden] = await db
    .select({
      id: ordenCompra.id,
      numero: ordenCompra.numero,
      proveedor: proveedor.razonSocial,
      estado: ordenCompra.estado,
      localId: almacen.localId,
    })
    .from(ordenCompra)
    .innerJoin(proveedor, eq(proveedor.id, ordenCompra.proveedorId))
    .innerJoin(almacen, eq(almacen.id, ordenCompra.almacenDestinoId))
    .where(eq(ordenCompra.id, id));
  // Sin permiso en el local de destino se responde lo mismo exista o no la orden.
  autorizar(actor, "compras.recibir", orden?.localId ? { localId: orden.localId } : {});
  if (!orden) throw new ErrorDeNegocio("ORDEN_NO_EXISTE", "La orden de compra no existe.");

  const lineas = await db
    .select({ skuId: ordenCompraLinea.skuId, codigoSku: sku.codigoSku, producto: producto.nombre })
    .from(ordenCompraLinea)
    .innerJoin(sku, eq(sku.id, ordenCompraLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(eq(ordenCompraLinea.ordenCompraId, id))
    .orderBy(asc(ordenCompraLinea.id));
  return {
    id: orden.id,
    numero: orden.numero,
    proveedor: orden.proveedor,
    estado: orden.estado,
    lineas,
  };
}

export interface RecepcionResumen {
  id: string;
  numero: string;
  estado: EstadoRecepcion;
  proveedorId: string;
  proveedor: string;
  ordenCompraId: string | null;
  almacenId: string;
  local: string;
  fecha: Date;
  conCreditoFiscal: boolean;
  nivelesRequeridos: number | null;
  /** Cuándo entró al stock; `null` mientras espera liberación o si se rechazó. */
  ingresadaEn: Date | null;
  total: string;
  creadoPorId: string;
  creadoPor: string;
  /** Tiene al menos una factura del proveedor registrada (las anuladas no cuentan). */
  conFactura: boolean;
}

export interface RecepcionDetalle extends RecepcionResumen {
  guiaProveedor: string | null;
  observacion: string | null;
  baseImponible: string;
  igv: string;
  /**
   * Las líneas por SKU. Solo con `costos.ver`; si no (el contador), `null`: el valor unitario
   * por SKU ya es un costo (sección 14, punto 34). Los totales del documento sí se ven.
   */
  lineas:
    | {
        id: string;
        skuId: string;
        codigoSku: string;
        producto: string;
        cantidad: number;
        valorUnitario: string;
        afectacionIgv: string;
        baseImponible: string;
        igv: string;
        total: string;
        /** El costo que entró al kardex. */
        costoUnitario: string;
        costoOrigen: "orden" | "manual";
      }[]
    | null;
  liberaciones: LiberacionVista[];
}

/** La recepción tiene alguna factura registrada (sección 8: «sin factura registrada»). */
const recepcionConFactura = sql<boolean>`exists (
  select 1 from ${facturaProveedorRecepcion}
  inner join ${facturaProveedor} on ${facturaProveedor.id} = ${facturaProveedorRecepcion.facturaProveedorId}
  where ${facturaProveedorRecepcion.recepcionId} = ${recepcion.id}
    and ${facturaProveedor.estado} = 'registrada'
)`;

const columnasRecepcion = {
  id: recepcion.id,
  numero: recepcion.numero,
  estado: recepcion.estado,
  proveedorId: recepcion.proveedorId,
  proveedor: proveedor.razonSocial,
  ordenCompraId: recepcion.ordenCompraId,
  almacenId: recepcion.almacenId,
  local: local.nombre,
  fecha: recepcion.fecha,
  conCreditoFiscal: recepcion.conCreditoFiscal,
  nivelesRequeridos: recepcion.nivelesRequeridos,
  ingresadaEn: recepcion.ingresadaEn,
  total: recepcion.total,
  creadoPorId: recepcion.createdBy,
  creadoPor: usuario.name,
  conFactura: recepcionConFactura,
};

function recepcionesCon(columnas: typeof columnasRecepcion) {
  return obtenerDb()
    .select(columnas)
    .from(recepcion)
    .innerJoin(proveedor, eq(proveedor.id, recepcion.proveedorId))
    .innerJoin(almacen, eq(almacen.id, recepcion.almacenId))
    .innerJoin(local, eq(local.id, almacen.localId))
    .innerJoin(usuario, eq(usuario.id, recepcion.createdBy));
}

export const esquemaFiltrosRecepciones = z.object({
  estado: z.enum(["por_liberar", "liberada", "rechazada"]).nullable().catch(null),
  proveedorId: z.uuid().nullable().catch(null),
  almacenId: z.uuid().nullable().catch(null),
  /** Solo las que ya entraron al stock y no tienen factura registrada. */
  sinFactura: z.boolean().catch(false),
  /** Solo las compras con boleta o sin comprobante (sin crédito fiscal). */
  sinCreditoFiscal: z.boolean().catch(false),
});
export type FiltrosRecepciones = Partial<z.infer<typeof esquemaFiltrosRecepciones>>;

/**
 * Recepciones por estado, proveedor y almacén, de la más nueva a la más antigua. Con
 * `sinFactura`, las ingresadas que aún no tienen factura; con `sinCreditoFiscal`, las compras
 * con boleta o sin comprobante.
 */
export async function listarRecepciones(
  actor: Actor,
  filtros: FiltrosRecepciones = {},
): Promise<RecepcionResumen[]> {
  autorizar(actor, "compras.ver_documentos");
  const { estado, proveedorId, almacenId, sinFactura, sinCreditoFiscal } =
    esquemaFiltrosRecepciones.parse({
      estado: filtros.estado ?? null,
      proveedorId: filtros.proveedorId ?? null,
      almacenId: filtros.almacenId ?? null,
      sinFactura: filtros.sinFactura ?? false,
      sinCreditoFiscal: filtros.sinCreditoFiscal ?? false,
    });
  const condiciones: SQL[] = [];
  if (estado) condiciones.push(eq(recepcion.estado, estado));
  if (proveedorId) condiciones.push(eq(recepcion.proveedorId, proveedorId));
  if (almacenId) condiciones.push(eq(recepcion.almacenId, almacenId));
  if (sinFactura) {
    condiciones.push(eq(recepcion.estado, "liberada"), not(recepcionConFactura));
  }
  if (sinCreditoFiscal) condiciones.push(eq(recepcion.conCreditoFiscal, false));
  return recepcionesCon(columnasRecepcion)
    .where(and(...condiciones))
    .orderBy(desc(recepcion.id))
    .limit(LIMITE_LISTA);
}

/** La recepción con sus liberaciones. Las líneas por SKU, solo con `costos.ver`. */
export async function obtenerRecepcion(
  actor: Actor,
  recepcionId: string,
): Promise<RecepcionDetalle> {
  autorizar(actor, "compras.ver_documentos");
  const conCostos = puedeEnAlgunLocal(actor, "costos.ver");
  const id = z.uuid().parse(recepcionId);
  const db = obtenerDb();
  const [cabecera] = await recepcionesCon(columnasRecepcion).where(eq(recepcion.id, id));
  const [resto] = await db
    .select({
      guiaProveedor: recepcion.guiaProveedor,
      observacion: recepcion.observacion,
      baseImponible: recepcion.baseImponible,
      igv: recepcion.igv,
    })
    .from(recepcion)
    .where(eq(recepcion.id, id));
  if (!cabecera || !resto) {
    throw new ErrorDeNegocio("RECEPCION_NO_EXISTE", "La recepción no existe.");
  }

  const lineas = !conCostos
    ? null
    : await db
        .select({
          id: recepcionLinea.id,
          skuId: recepcionLinea.skuId,
          codigoSku: sku.codigoSku,
          producto: producto.nombre,
          cantidad: recepcionLinea.cantidad,
          valorUnitario: recepcionLinea.valorUnitario,
          afectacionIgv: recepcionLinea.afectacionIgv,
          baseImponible: recepcionLinea.baseImponible,
          igv: recepcionLinea.igv,
          total: recepcionLinea.total,
          costoUnitario: recepcionLinea.costoUnitario,
          costoOrigen: recepcionLinea.costoOrigen,
        })
        .from(recepcionLinea)
        .innerJoin(sku, eq(sku.id, recepcionLinea.skuId))
        .innerJoin(producto, eq(producto.id, sku.productoId))
        .where(eq(recepcionLinea.recepcionId, id))
        .orderBy(asc(recepcionLinea.id));
  const liberaciones = await leerLiberaciones(db, { tipo: "recepcion", id });

  return {
    ...cabecera,
    ...resto,
    lineas,
    liberaciones: liberaciones.map((l) => ({ ...l, vigente: true })),
  };
}

export interface CompraPorLiberarVista {
  tipo: "orden" | "recepcion";
  id: string;
  numero: string;
  proveedor: string;
  local: string;
  total: string;
  creadoPor: string;
  /** El nivel que le toca dar a quien mira, de cuántos. */
  nivel: number;
  nivelesRequeridos: number;
}

/**
 * «Por liberar»: las órdenes y las compras sin orden que esperan la liberación de quien mira.
 * Usa la misma regla que liberar, así la lista no ofrece nada que después se rechace.
 */
export async function listarPorLiberar(actor: Actor): Promise<CompraPorLiberarVista[]> {
  if (!puedeEnAlgunLocal(actor, "compras.liberar")) {
    throw new ErrorNoAutorizado("compras.liberar", "rol");
  }
  const db = obtenerDb();
  const ordenes = await ordenesCon(columnasOrden)
    .where(eq(ordenCompra.estado, "por_liberar"))
    .orderBy(asc(ordenCompra.id));
  const rondas = new Map(
    (
      await db
        .select({ id: ordenCompra.id, ronda: ordenCompra.ronda })
        .from(ordenCompra)
        .where(eq(ordenCompra.estado, "por_liberar"))
    ).map((o) => [o.id, o.ronda]),
  );
  const recepciones = await recepcionesCon(columnasRecepcion)
    .where(and(eq(recepcion.estado, "por_liberar"), isNull(recepcion.ordenCompraId)))
    .orderBy(asc(recepcion.id));

  const candidatas: (DocumentoPorLiberar & Omit<CompraPorLiberarVista, "nivel" | "tipo" | "id">)[] =
    [
      ...ordenes.map((o) => ({
        tipo: "orden" as const,
        id: o.id,
        estado: o.estado,
        createdBy: o.creadoPorId,
        ronda: rondas.get(o.id) ?? 0,
        numero: o.numero,
        proveedor: o.proveedor,
        local: o.local,
        total: o.total,
        creadoPor: o.creadoPor,
        nivelesRequeridos: o.nivelesRequeridos ?? 1,
      })),
      ...recepciones.map((r) => ({
        tipo: "recepcion" as const,
        id: r.id,
        estado: r.estado,
        createdBy: r.creadoPorId,
        ronda: 0,
        numero: r.numero,
        proveedor: r.proveedor,
        local: r.local,
        total: r.total,
        creadoPor: r.creadoPor,
        nivelesRequeridos: r.nivelesRequeridos ?? 1,
      })),
    ];

  const pendientes: CompraPorLiberarVista[] = [];
  for (const c of candidatas) {
    try {
      const { nivel } = validarLiberacion(await comoCompraPorLiberar(db, c), actor);
      pendientes.push({
        tipo: c.tipo,
        id: c.id,
        numero: c.numero,
        proveedor: c.proveedor,
        local: c.local,
        total: c.total,
        creadoPor: c.creadoPor,
        nivel,
        nivelesRequeridos: c.nivelesRequeridos,
      });
    } catch (error) {
      // No le toca a quien mira (no es su nivel, la creó o ya la liberó): no se lista.
      if (!esErrorDeNegocio(error)) throw error;
    }
  }
  return pendientes;
}

export interface ReferenciaCostoCompra {
  skuId: string;
  /** Costo con que entró la última compra del SKU (en cualquier almacén), o `null` si nunca. */
  ultimoCosto: string | null;
  /** Costo promedio vigente en el almacén pedido, o `null` si ahí nunca tuvo movimientos. */
  costoPromedio: string | null;
}

/**
 * Referencias de costo para armar una compra (sección 5): el último costo de compra de cada SKU y
 * su promedio vigente en el almacén de destino. Solo con `costos.ver`.
 */
export async function referenciasCostoCompra(
  actor: Actor,
  entrada: { almacenId: string; skuIds: readonly string[] },
): Promise<ReferenciaCostoCompra[]> {
  autorizar(actor, "costos.ver");
  const { almacenId, skuIds } = z
    .object({ almacenId: z.uuid(), skuIds: z.array(z.uuid()).max(500) })
    .parse(entrada);
  if (skuIds.length === 0) return [];
  const db = obtenerDb();
  // La última recepción que entró al stock por SKU (DISTINCT ON se queda con la primera fila).
  const ultimos = await db
    .selectDistinctOn([recepcionLinea.skuId], {
      skuId: recepcionLinea.skuId,
      costo: recepcionLinea.costoUnitario,
    })
    .from(recepcionLinea)
    .innerJoin(recepcion, eq(recepcion.id, recepcionLinea.recepcionId))
    .where(and(inArray(recepcionLinea.skuId, skuIds), eq(recepcion.estado, "liberada")))
    .orderBy(recepcionLinea.skuId, desc(recepcion.ingresadaEn), desc(recepcionLinea.id));
  const promedios = await db
    .select({ skuId: existencia.skuId, costo: existencia.costoPromedio })
    .from(existencia)
    .where(and(eq(existencia.almacenId, almacenId), inArray(existencia.skuId, skuIds)));
  const ultimo = new Map(ultimos.map((u) => [u.skuId, u.costo]));
  const promedio = new Map(promedios.map((p) => [p.skuId, p.costo]));
  return skuIds.map((skuId) => ({
    skuId,
    ultimoCosto: ultimo.get(skuId) ?? null,
    costoPromedio: promedio.get(skuId) ?? null,
  }));
}

export interface HojaOrden {
  orden: OrdenDetalle;
  proveedor: { ruc: string; razonSocial: string; direccion: string | null };
  empresa: {
    ruc: string;
    razonSocial: string;
    nombreComercial: string | null;
    direccionFiscal: string;
  } | null;
}

/**
 * Lo que va en la hoja A4 de la orden para el proveedor (sección 5): la orden, el proveedor y la
 * empresa que compra. Solo desde `emitida`: antes de liberarse no se envía al proveedor.
 */
export async function obtenerHojaOrden(actor: Actor, ordenId: string): Promise<HojaOrden> {
  const orden = await obtenerOrden(actor, ordenId);
  validarAccionOrden(orden.estado, "imprimir", { tieneRecepciones: orden.recepciones.length > 0 });
  const db = obtenerDb();
  const [datosProveedor] = await db
    .select({
      ruc: proveedor.numeroDocumento,
      razonSocial: proveedor.razonSocial,
      direccion: proveedor.direccion,
    })
    .from(proveedor)
    .where(eq(proveedor.id, orden.proveedorId));
  if (!datosProveedor) throw new Error("La orden apunta a un proveedor que no existe.");
  const [datosEmpresa] = await db
    .select({
      ruc: empresa.ruc,
      razonSocial: empresa.razonSocial,
      nombreComercial: empresa.nombreComercial,
      direccionFiscal: empresa.direccionFiscal,
    })
    .from(empresa);
  return { orden, proveedor: datosProveedor, empresa: datosEmpresa ?? null };
}
