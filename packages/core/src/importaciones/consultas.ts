// Lecturas del expediente (docs/modulos/importaciones.md, sección 11). Quién ve qué:
// - El expediente, la DUA y los gastos con su IGV: `compras.ver_documentos` (admin, operaciones,
//   compras, gerente y contador).
// - El costo por SKU y la liquidación: `costos.ver` (admin, operaciones, compras y gerente). El
//   contador no los ve (IM-38).
// - Quien recibe (encargada en su local): solo los productos, sin cantidades, FOB ni costos (IM-39).
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  color,
  importacion,
  importacionGasto,
  importacionLinea,
  importacionLiquidacionLinea,
  liberacionCompra,
  producto,
  proveedor,
  sku,
  talla,
  usuario,
} from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import { z } from "zod";
import { autorizar, localesPermitidos, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { ErrorDeNegocio } from "../errores";
import { costoProvisional, type EstadoImportacion } from "./reglas";
import {
  datosCosteo,
  leerDua,
  leerGastosVigentes,
  NO_EXISTE,
  type DuaLeida,
} from "./servicio-comun";

export interface ImportacionResumen {
  id: string;
  numero: string;
  proveedor: string;
  pais: string | null;
  moneda: "USD" | "PEN";
  estado: EstadoImportacion;
  fechaPedido: string;
  fechaLlegada: string | null;
  montoLiberacion: string | null;
}

export const esquemaFiltrosImportaciones = z.object({
  estado: z
    .enum([
      "borrador",
      "por_liberar",
      "emitida",
      "recibida_parcial",
      "recibida",
      "liquidada",
      "rechazada",
      "anulada",
    ])
    .nullable()
    .catch(null),
});

export async function listarImportaciones(
  actor: Actor,
  filtros: Partial<z.input<typeof esquemaFiltrosImportaciones>> = {},
): Promise<ImportacionResumen[]> {
  autorizar(actor, "compras.ver_documentos");
  const { estado } = esquemaFiltrosImportaciones.parse({ estado: null, ...filtros });
  const condiciones: SQL[] = [];
  if (estado) condiciones.push(eq(importacion.estado, estado));
  return obtenerDb()
    .select({
      id: importacion.id,
      numero: importacion.numero,
      proveedor: proveedor.razonSocial,
      pais: proveedor.pais,
      moneda: importacion.moneda,
      estado: importacion.estado,
      fechaPedido: importacion.fechaPedido,
      fechaLlegada: importacion.fechaLlegada,
      montoLiberacion: importacion.montoLiberacion,
    })
    .from(importacion)
    .innerJoin(proveedor, eq(proveedor.id, importacion.proveedorId))
    .where(and(...condiciones))
    .orderBy(desc(importacion.id))
    .limit(500);
}

export interface LineaImportacionVista {
  id: string;
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  controlaSerie: boolean;
  cantidad: number;
  cantidadRecibida: number;
  fobUnitario: string;
  total: string;
  precioReferenciaLocal: string | null;
}

export interface GastoVista {
  id: string;
  concepto: (typeof importacionGasto.$inferSelect)["concepto"];
  comprobante: (typeof importacionGasto.$inferSelect)["comprobante"];
  numeroComprobante: string | null;
  fechaEmision: string;
  moneda: "USD" | "PEN";
  tipoCambio: string | null;
  base: string;
  igv: string;
  total: string;
  montoAlCosto: string | null;
  metodo: "fob" | "cantidad";
  estimado: boolean;
  reemplazaA: string | null;
  anulado: boolean;
}

export interface CostosImportacion {
  /** Costo provisional vigente por SKU (con los gastos registrados hasta hoy). Nulo sin DUA. */
  provisional: { skuId: string; costoUnitario: string; costoLinea: string }[] | null;
  /** La liquidación por SKU, si ya se liquidó. */
  liquidacion: (typeof importacionLiquidacionLinea.$inferSelect)[] | null;
}

export interface ImportacionDetalle extends ImportacionResumen {
  incoterm: string;
  almacenDestinoId: string;
  almacenDestino: string;
  fechaEmbarque: string | null;
  observacion: string | null;
  tipoCambioLiberacion: string | null;
  tramoLiberacion: "compras" | "gerencia" | null;
  nivelesRequeridos: number | null;
  ronda: number;
  pendienteCerrado: boolean;
  creadoPor: string;
  liquidadaEn: Date | null;
  lineas: LineaImportacionVista[];
  dua: DuaLeida | null;
  gastos: GastoVista[];
  liberaciones: {
    ronda: number;
    nivel: number;
    decision: "liberada" | "rechazada";
    motivo: string | null;
    usuario: string;
    fecha: Date;
  }[];
  /** Solo con `costos.ver`; el contador recibe `null` (IM-38). */
  costos: CostosImportacion | null;
}

async function lineasVista(importacionId: string): Promise<LineaImportacionVista[]> {
  return obtenerDb()
    .select({
      id: importacionLinea.id,
      skuId: importacionLinea.skuId,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      talla: talla.nombre,
      color: color.nombre,
      controlaSerie: producto.controlaSerie,
      cantidad: importacionLinea.cantidad,
      cantidadRecibida: importacionLinea.cantidadRecibida,
      fobUnitario: importacionLinea.fobUnitario,
      total: importacionLinea.total,
      precioReferenciaLocal: importacionLinea.precioReferenciaLocal,
    })
    .from(importacionLinea)
    .innerJoin(sku, eq(sku.id, importacionLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(eq(importacionLinea.importacionId, importacionId))
    .orderBy(asc(importacionLinea.id));
}

export async function obtenerImportacion(
  actor: Actor,
  importacionId: string,
): Promise<ImportacionDetalle> {
  autorizar(actor, "compras.ver_documentos");
  const id = z.uuid().parse(importacionId);
  const db = obtenerDb();
  const [exp] = await db
    .select({
      fila: importacion,
      proveedor: proveedor.razonSocial,
      pais: proveedor.pais,
      almacenDestino: almacen.nombre,
      creadoPor: usuario.name,
    })
    .from(importacion)
    .innerJoin(proveedor, eq(proveedor.id, importacion.proveedorId))
    .innerJoin(almacen, eq(almacen.id, importacion.almacenDestinoId))
    .innerJoin(usuario, eq(usuario.id, importacion.createdBy))
    .where(eq(importacion.id, id));
  if (!exp) throw NO_EXISTE();
  const f = exp.fila;

  const lineas = await lineasVista(id);
  const dua = await leerDua(db, id);
  const todos = await db
    .select()
    .from(importacionGasto)
    .where(eq(importacionGasto.importacionId, id))
    .orderBy(asc(importacionGasto.id));
  const liberaciones = await db
    .select({
      ronda: liberacionCompra.ronda,
      nivel: liberacionCompra.nivel,
      decision: liberacionCompra.decision,
      motivo: liberacionCompra.motivo,
      usuario: usuario.name,
      fecha: liberacionCompra.fecha,
    })
    .from(liberacionCompra)
    .innerJoin(usuario, eq(usuario.id, liberacionCompra.usuarioId))
    .where(eq(liberacionCompra.importacionId, id))
    .orderBy(asc(liberacionCompra.ronda), asc(liberacionCompra.nivel));

  let costos: CostosImportacion | null = null;
  if (puedeEnAlgunLocal(actor, "costos.ver")) {
    const filasLineas = await db
      .select()
      .from(importacionLinea)
      .where(eq(importacionLinea.importacionId, id))
      .orderBy(asc(importacionLinea.id));
    const provisional =
      dua === null
        ? null
        : costoProvisional(datosCosteo(f, filasLineas, dua, await leerGastosVigentes(db, id))).map(
            (c) => ({ skuId: c.skuId, costoUnitario: c.costoUnitario, costoLinea: c.costoLinea }),
          );
    const liquidacion =
      f.estado === "liquidada"
        ? await db
            .select()
            .from(importacionLiquidacionLinea)
            .where(eq(importacionLiquidacionLinea.importacionId, id))
            .orderBy(asc(importacionLiquidacionLinea.id))
        : null;
    costos = { provisional, liquidacion };
  }

  return {
    id: f.id,
    numero: f.numero,
    proveedor: exp.proveedor,
    pais: exp.pais,
    moneda: f.moneda,
    estado: f.estado,
    fechaPedido: f.fechaPedido,
    fechaLlegada: f.fechaLlegada,
    montoLiberacion: f.montoLiberacion,
    incoterm: f.incoterm,
    almacenDestinoId: f.almacenDestinoId,
    almacenDestino: exp.almacenDestino,
    fechaEmbarque: f.fechaEmbarque,
    observacion: f.observacion,
    tipoCambioLiberacion: f.tipoCambioLiberacion,
    tramoLiberacion: f.tramoLiberacion,
    nivelesRequeridos: f.nivelesRequeridos,
    ronda: f.ronda,
    pendienteCerrado: f.pendienteCerrado,
    creadoPor: exp.creadoPor,
    liquidadaEn: f.liquidadaEn,
    lineas,
    dua,
    gastos: todos.map((g) => ({
      id: g.id,
      concepto: g.concepto,
      comprobante: g.comprobante,
      numeroComprobante: g.numeroComprobante,
      fechaEmision: g.fechaEmision,
      moneda: g.moneda,
      tipoCambio: g.tipoCambio,
      base: g.base,
      igv: g.igv,
      total: g.total,
      montoAlCosto: g.montoAlCosto,
      metodo: g.metodo,
      estimado: g.estimado,
      reemplazaA: g.reemplazaA,
      anulado: g.anuladoEn !== null,
    })),
    liberaciones,
    costos,
  };
}

/** La liquidación por SKU: solo con `costos.ver` (el contador recibe `NO_AUTORIZADO`, IM-38). */
export async function obtenerLiquidacionImportacion(actor: Actor, importacionId: string) {
  autorizar(actor, "costos.ver");
  const id = z.uuid().parse(importacionId);
  const [exp] = await obtenerDb()
    .select({ estado: importacion.estado })
    .from(importacion)
    .where(eq(importacion.id, id));
  if (!exp) throw NO_EXISTE();
  if (exp.estado !== "liquidada") {
    throw new ErrorDeNegocio("SIN_LIQUIDAR", "El expediente aún no se liquida.");
  }
  return obtenerDb()
    .select({
      skuId: importacionLiquidacionLinea.skuId,
      codigoSku: sku.codigoSku,
      cantidadRecibida: importacionLiquidacionLinea.cantidadRecibida,
      fobSoles: importacionLiquidacionLinea.fobSoles,
      costoIngresado: importacionLiquidacionLinea.costoIngresado,
      costoFinal: importacionLiquidacionLinea.costoFinal,
      costoUnitarioFinal: importacionLiquidacionLinea.costoUnitarioFinal,
      diferencia: importacionLiquidacionLinea.diferencia,
      unidadesAplicadas: importacionLiquidacionLinea.unidadesAplicadas,
      parteStock: importacionLiquidacionLinea.parteStock,
      parteCostoVentas: importacionLiquidacionLinea.parteCostoVentas,
    })
    .from(importacionLiquidacionLinea)
    .innerJoin(sku, eq(sku.id, importacionLiquidacionLinea.skuId))
    .where(eq(importacionLiquidacionLinea.importacionId, id))
    .orderBy(asc(importacionLiquidacionLinea.id));
}

// ── Recepción ciega (IM-39) ──────────────────────────────────────────────────────────────────

export interface ImportacionPorRecibir {
  id: string;
  numero: string;
  proveedor: string;
  almacen: string;
  estado: "emitida" | "recibida_parcial";
}

/** Expedientes emitidos o recibidos en parte, con su DUA, de los locales donde se recibe. */
export async function listarImportacionesPorRecibir(
  actor: Actor,
): Promise<ImportacionPorRecibir[]> {
  const locales = localesPermitidos(actor, "compras.recibir");
  if (locales !== "todos" && locales.length === 0) {
    autorizar(actor, "compras.recibir");
  }
  const condiciones: SQL[] = [inArray(importacion.estado, ["emitida", "recibida_parcial"])];
  if (locales !== "todos") condiciones.push(inArray(almacen.localId, [...locales]));
  const filas = await obtenerDb()
    .select({
      id: importacion.id,
      numero: importacion.numero,
      proveedor: proveedor.razonSocial,
      almacen: almacen.nombre,
      estado: importacion.estado,
    })
    .from(importacion)
    .innerJoin(proveedor, eq(proveedor.id, importacion.proveedorId))
    .innerJoin(almacen, eq(almacen.id, importacion.almacenDestinoId))
    .where(and(...condiciones))
    .orderBy(asc(importacion.id));
  return filas as ImportacionPorRecibir[];
}

export interface ImportacionParaRecibir {
  id: string;
  numero: string;
  proveedor: string;
  /** Sin cantidades pedidas, FOB ni costos: la recepción es ciega. */
  productos: {
    skuId: string;
    codigoSku: string;
    producto: string;
    talla: string | null;
    color: string | null;
    controlaSerie: boolean;
  }[];
}

export async function obtenerImportacionParaRecibir(
  actor: Actor,
  importacionId: string,
): Promise<ImportacionParaRecibir> {
  const id = z.uuid().parse(importacionId);
  const [exp] = await obtenerDb()
    .select({
      id: importacion.id,
      numero: importacion.numero,
      proveedor: proveedor.razonSocial,
      localId: almacen.localId,
    })
    .from(importacion)
    .innerJoin(proveedor, eq(proveedor.id, importacion.proveedorId))
    .innerJoin(almacen, eq(almacen.id, importacion.almacenDestinoId))
    .where(eq(importacion.id, id));
  // Sin permiso en el local de destino se responde lo mismo exista o no el expediente.
  autorizar(actor, "compras.recibir", exp?.localId ? { localId: exp.localId } : {});
  if (!exp) throw NO_EXISTE();
  const productos = (await lineasVista(id)).map((l) => ({
    skuId: l.skuId,
    codigoSku: l.codigoSku,
    producto: l.producto,
    talla: l.talla,
    color: l.color,
    controlaSerie: l.controlaSerie,
  }));
  return { id: exp.id, numero: exp.numero, proveedor: exp.proveedor, productos };
}
