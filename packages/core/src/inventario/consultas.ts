// Consultas de inventario (docs/modulos/inventario.md, sección 9): stock por SKU, kardex de un
// SKU y valorización. Solo leen. Costos y valores solo para quien tiene `costos.ver`.
import { obtenerDb } from "@aspire/db";
import {
  importacion,
  importacionAjuste,
  importacionLiquidacionLinea,
  ajusteInventario,
  ajusteLinea,
  almacen,
  categoria,
  codigoBarras,
  color,
  existencia,
  local,
  movimientoKardex,
  producto,
  sku,
  talla,
  transferencia,
  transferenciaLinea,
} from "@aspire/db/schema";
import { and, asc, desc, eq, gt, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { rangoLima } from "../auditoria/consulta";
import type { TipoAjusteCosto, TipoMovimiento } from "./kardex";
import { valorizar, type ResumenAlmacen } from "./valorizacion";

const MAX_FILAS_STOCK = 200;
const MAX_MOVIMIENTOS = 500;

const fechaLima = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .catch(null);

function patron(texto: string): string {
  return `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// ── Almacenes ───────────────────────────────────────────────────────────────

export interface AlmacenVista {
  id: string;
  nombre: string;
  /** Código del local (CEN, TDA1…); `null` en el de tránsito. */
  local: string | null;
  /** Nombre del local («Tienda 1»), para mostrar en vez del código; `null` en el de tránsito. */
  localNombre?: string | null;
  localId: string | null;
  tipo: "normal" | "transito" | "personalizacion" | "garantia";
}

/** Almacenes activos: los de los locales por código y al final el de tránsito. */
export async function listarAlmacenes(actor: Actor): Promise<AlmacenVista[]> {
  autorizar(actor, "stock.ver");
  const filas = await obtenerDb()
    .select({
      id: almacen.id,
      nombre: almacen.nombre,
      local: local.codigo,
      localNombre: local.nombre,
      localId: almacen.localId,
      tipo: almacen.tipo,
    })
    .from(almacen)
    .leftJoin(local, eq(local.id, almacen.localId))
    .where(eq(almacen.activo, true))
    .orderBy(sql`${almacen.tipo} = 'transito'`, asc(local.codigo), asc(almacen.nombre));
  return filas;
}

// ── Stock por SKU ───────────────────────────────────────────────────────────

export const esquemaFiltrosStock = z.object({
  texto: z.string().trim().max(80).nullable().catch(null),
  categoriaId: z.uuid().nullable().catch(null),
  soloConStock: z.boolean().catch(true),
});
export type FiltrosStock = z.infer<typeof esquemaFiltrosStock>;

export interface FilaStock {
  skuId: string;
  codigoSku: string;
  productoId: string;
  producto: string;
  talla: string | null;
  color: string | null;
  activo: boolean;
  /** Unidades por `almacenId` (solo los que tienen saldo). */
  cantidades: Record<string, number>;
  total: number;
}

export interface VistaStock {
  filas: FilaStock[];
  /** Hay más resultados que los mostrados: afinar la búsqueda. */
  hayMas: boolean;
}

/** Stock de cada SKU en todos los almacenes y en tránsito. Solo cantidades. */
export async function consultarStock(actor: Actor, entrada: FiltrosStock): Promise<VistaStock> {
  autorizar(actor, "stock.ver");
  const filtros = esquemaFiltrosStock.parse(entrada);
  const db = obtenerDb();

  const condiciones: SQL[] = [];
  if (filtros.texto && filtros.texto.length >= 2) {
    const porCodigo = await db
      .select({ skuId: codigoBarras.skuId })
      .from(codigoBarras)
      .where(eq(codigoBarras.codigo, filtros.texto));
    if (porCodigo.length > 0) {
      condiciones.push(
        inArray(
          sku.id,
          porCodigo.map((c) => c.skuId),
        ),
      );
    } else {
      const p = patron(filtros.texto);
      const texto = or(
        ilike(producto.nombre, p),
        ilike(producto.codigo, p),
        ilike(sku.codigoSku, p),
      );
      if (texto) condiciones.push(texto);
    }
  }
  if (filtros.categoriaId) {
    const cat = or(
      eq(producto.categoriaId, filtros.categoriaId),
      eq(categoria.padreId, filtros.categoriaId),
    );
    if (cat) condiciones.push(cat);
  }
  if (filtros.soloConStock) {
    condiciones.push(
      sql`exists (select 1 from ${existencia} where ${existencia.skuId} = ${sku.id} and ${existencia.cantidad} > 0)`,
    );
  }

  const skus = await db
    .select({
      skuId: sku.id,
      codigoSku: sku.codigoSku,
      productoId: producto.id,
      producto: producto.nombre,
      talla: talla.nombre,
      color: color.nombre,
      activo: sku.activo,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .innerJoin(categoria, eq(categoria.id, producto.categoriaId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(and(...condiciones))
    .orderBy(asc(producto.nombre), asc(talla.orden), asc(color.nombre), asc(sku.codigoSku))
    .limit(MAX_FILAS_STOCK + 1);

  const visibles = skus.slice(0, MAX_FILAS_STOCK);
  const saldos = visibles.length
    ? await db
        .select({
          skuId: existencia.skuId,
          almacenId: existencia.almacenId,
          cantidad: existencia.cantidad,
        })
        .from(existencia)
        .where(
          and(
            inArray(
              existencia.skuId,
              visibles.map((s) => s.skuId),
            ),
            gt(existencia.cantidad, 0),
          ),
        )
    : [];
  const porSku = new Map<string, Record<string, number>>();
  for (const s of saldos) {
    const c = porSku.get(s.skuId) ?? {};
    c[s.almacenId] = s.cantidad;
    porSku.set(s.skuId, c);
  }
  return {
    filas: visibles.map((s) => {
      const cantidades = porSku.get(s.skuId) ?? {};
      return {
        ...s,
        cantidades,
        total: Object.values(cantidades).reduce((t, n) => t + n, 0),
      };
    }),
    hayMas: skus.length > MAX_FILAS_STOCK,
  };
}

// ── Kardex de un SKU ────────────────────────────────────────────────────────

export const esquemaFiltrosKardex = z.object({
  skuId: z.uuid(),
  almacenId: z.uuid(),
  /** Fechas de calendario de Lima (AAAA-MM-DD), incluidas. */
  desde: fechaLima,
  hasta: fechaLima,
});
export type FiltrosKardex = z.infer<typeof esquemaFiltrosKardex>;

export interface DocumentoOrigen {
  /** `importacion`: el ajuste de costo de su liquidación (importaciones.md, sección 9). */
  tipo: "ajuste" | "transferencia" | "importacion";
  id: string;
  numero: string;
}

export interface MovimientoVista {
  id: string;
  fecha: Date;
  tipo: TipoMovimiento | TipoAjusteCosto;
  documento: DocumentoOrigen | null;
  cantidad: number;
  saldoCantidad: number;
  /** Solo con `costos.ver`; si no, `null`. */
  costoUnitario: string | null;
  costoTotal: string | null;
  saldoCostoPromedio: string | null;
}

export interface VistaKardex {
  sku: {
    id: string;
    codigoSku: string;
    producto: string;
    talla: string | null;
    color: string | null;
  };
  almacen: AlmacenVista;
  conCostos: boolean;
  /** Saldo antes de `desde` (o cero si no hay filtro de inicio). */
  saldoInicial: { cantidad: number; costoPromedio: string | null };
  movimientos: MovimientoVista[];
  hayMas: boolean;
}

export async function kardexDeSku(
  actor: Actor,
  entrada: FiltrosKardex,
): Promise<VistaKardex | null> {
  autorizar(actor, "stock.ver");
  const filtros = esquemaFiltrosKardex.parse(entrada);
  const conCostos = puedeEnAlgunLocal(actor, "costos.ver");
  const db = obtenerDb();

  const [datosSku] = await db
    .select({
      id: sku.id,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      talla: talla.nombre,
      color: color.nombre,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(eq(sku.id, filtros.skuId));
  const [datosAlmacen] = await db
    .select({
      id: almacen.id,
      nombre: almacen.nombre,
      local: local.codigo,
      localId: almacen.localId,
      tipo: almacen.tipo,
    })
    .from(almacen)
    .leftJoin(local, eq(local.id, almacen.localId))
    .where(eq(almacen.id, filtros.almacenId));
  if (!datosSku || !datosAlmacen) return null;

  const { desde, hasta } = rangoLima(filtros.desde, filtros.hasta);
  const delSku = and(
    eq(movimientoKardex.skuId, filtros.skuId),
    eq(movimientoKardex.almacenId, filtros.almacenId),
  );

  let saldoInicial: VistaKardex["saldoInicial"] = { cantidad: 0, costoPromedio: null };
  if (desde) {
    const [previo] = await db
      .select({
        cantidad: movimientoKardex.saldoCantidad,
        costoPromedio: movimientoKardex.saldoCostoPromedio,
      })
      .from(movimientoKardex)
      .where(and(delSku, lt(movimientoKardex.fecha, desde)))
      .orderBy(desc(movimientoKardex.fecha), desc(movimientoKardex.id))
      .limit(1);
    if (previo) saldoInicial = previo;
  }

  const filas = await db
    .select({
      id: movimientoKardex.id,
      fecha: movimientoKardex.fecha,
      tipo: movimientoKardex.tipo,
      cantidad: movimientoKardex.cantidad,
      saldoCantidad: movimientoKardex.saldoCantidad,
      costoUnitario: movimientoKardex.costoUnitario,
      costoTotal: movimientoKardex.costoTotal,
      saldoCostoPromedio: movimientoKardex.saldoCostoPromedio,
      ajusteId: ajusteInventario.id,
      ajusteNumero: ajusteInventario.numero,
      transferenciaId: transferencia.id,
      transferenciaNumero: transferencia.numero,
      importacionId: importacion.id,
      importacionNumero: importacion.numero,
    })
    .from(movimientoKardex)
    .leftJoin(ajusteLinea, eq(ajusteLinea.id, movimientoKardex.ajusteLineaId))
    .leftJoin(ajusteInventario, eq(ajusteInventario.id, ajusteLinea.ajusteId))
    .leftJoin(transferenciaLinea, eq(transferenciaLinea.id, movimientoKardex.transferenciaLineaId))
    .leftJoin(transferencia, eq(transferencia.id, transferenciaLinea.transferenciaId))
    .leftJoin(importacionAjuste, eq(importacionAjuste.id, movimientoKardex.importacionAjusteId))
    .leftJoin(
      importacionLiquidacionLinea,
      eq(importacionLiquidacionLinea.id, importacionAjuste.liquidacionLineaId),
    )
    .leftJoin(importacion, eq(importacion.id, importacionLiquidacionLinea.importacionId))
    .where(
      and(
        delSku,
        desde ? gte(movimientoKardex.fecha, desde) : undefined,
        hasta ? lt(movimientoKardex.fecha, hasta) : undefined,
      ),
    )
    .orderBy(asc(movimientoKardex.fecha), asc(movimientoKardex.id))
    .limit(MAX_MOVIMIENTOS + 1);

  return {
    sku: datosSku,
    almacen: datosAlmacen,
    conCostos,
    saldoInicial: {
      cantidad: saldoInicial.cantidad,
      costoPromedio: conCostos ? saldoInicial.costoPromedio : null,
    },
    movimientos: filas.slice(0, MAX_MOVIMIENTOS).map((f) => ({
      id: f.id,
      fecha: f.fecha,
      tipo: f.tipo,
      documento:
        f.ajusteId && f.ajusteNumero
          ? { tipo: "ajuste", id: f.ajusteId, numero: f.ajusteNumero }
          : f.transferenciaId && f.transferenciaNumero
            ? { tipo: "transferencia", id: f.transferenciaId, numero: f.transferenciaNumero }
            : f.importacionId && f.importacionNumero
              ? { tipo: "importacion", id: f.importacionId, numero: f.importacionNumero }
              : null,
      cantidad: f.cantidad,
      saldoCantidad: f.saldoCantidad,
      costoUnitario: conCostos ? f.costoUnitario : null,
      costoTotal: conCostos ? f.costoTotal : null,
      saldoCostoPromedio: conCostos ? f.saldoCostoPromedio : null,
    })),
    hayMas: filas.length > MAX_MOVIMIENTOS,
  };
}

// ── Valorización ────────────────────────────────────────────────────────────

export const esquemaFiltrosValorizacion = z.object({
  /** Fecha de calendario de Lima: el saldo al cierre de ese día. `null` = ahora. */
  fecha: fechaLima,
  /** Para ver el detalle por SKU de un almacén. */
  almacenId: z.uuid().nullable().catch(null),
});
export type FiltrosValorizacion = z.infer<typeof esquemaFiltrosValorizacion>;

export interface FilaValorizada {
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  cantidad: number;
  costoPromedio: string;
  valor: string;
  /** Entró con costo estimado en el inventario inicial de este almacén. */
  costoEstimado: boolean;
}

export interface VistaValorizacion {
  almacenes: (ResumenAlmacen & { nombre: string; local: string | null })[];
  total: { skus: number; unidades: number; valor: string };
  detalle: { almacenId: string; filas: FilaValorizada[] } | null;
}

/** Cantidad × costo promedio de la foto del kardex, por almacén, a una fecha. */
export async function valorizacionInventario(
  actor: Actor,
  entrada: FiltrosValorizacion,
): Promise<VistaValorizacion> {
  autorizar(actor, "costos.ver");
  const filtros = esquemaFiltrosValorizacion.parse(entrada);
  const db = obtenerDb();
  const { hasta } = rangoLima(filtros.fecha, filtros.fecha);

  // El último movimiento de cada (almacén, SKU) antes del cierre de la fecha.
  const saldos = await db
    .selectDistinctOn([movimientoKardex.almacenId, movimientoKardex.skuId], {
      almacenId: movimientoKardex.almacenId,
      skuId: movimientoKardex.skuId,
      cantidad: movimientoKardex.saldoCantidad,
      costoPromedio: movimientoKardex.saldoCostoPromedio,
    })
    .from(movimientoKardex)
    .where(hasta ? lt(movimientoKardex.fecha, hasta) : undefined)
    .orderBy(
      movimientoKardex.almacenId,
      movimientoKardex.skuId,
      desc(movimientoKardex.fecha),
      desc(movimientoKardex.id),
    );

  const almacenes = await listarAlmacenes(actor);
  const orden = new Map(almacenes.map((a, i) => [a.id, i]));
  const ordenados = [...saldos].sort(
    (a, b) => (orden.get(a.almacenId) ?? 999) - (orden.get(b.almacenId) ?? 999),
  );
  const resultado = valorizar(ordenados);
  const resumen = new Map(resultado.porAlmacen.map((r) => [r.almacenId, r]));

  let detalle: VistaValorizacion["detalle"] = null;
  if (filtros.almacenId) {
    const lineas = resultado.lineas.filter((l) => l.almacenId === filtros.almacenId);
    const ids = lineas.map((l) => l.skuId);
    const datos = ids.length
      ? await db
          .select({
            id: sku.id,
            codigoSku: sku.codigoSku,
            producto: producto.nombre,
            talla: talla.nombre,
            color: color.nombre,
            tallaOrden: talla.orden,
          })
          .from(sku)
          .innerJoin(producto, eq(producto.id, sku.productoId))
          .leftJoin(talla, eq(talla.id, sku.tallaId))
          .leftJoin(color, eq(color.id, sku.colorId))
          .where(inArray(sku.id, ids))
      : [];
    const estimados = ids.length
      ? await db
          .selectDistinct({ skuId: ajusteLinea.skuId })
          .from(ajusteLinea)
          .innerJoin(ajusteInventario, eq(ajusteInventario.id, ajusteLinea.ajusteId))
          .where(
            and(
              eq(ajusteInventario.almacenId, filtros.almacenId),
              eq(ajusteInventario.estado, "aprobado"),
              eq(ajusteLinea.costoEstimado, true),
              inArray(ajusteLinea.skuId, ids),
            ),
          )
      : [];
    const conEstimado = new Set(estimados.map((e) => e.skuId));
    const porId = new Map(datos.map((d) => [d.id, d]));
    detalle = {
      almacenId: filtros.almacenId,
      filas: lineas
        .flatMap((l) => {
          const d = porId.get(l.skuId);
          return d
            ? [
                {
                  skuId: l.skuId,
                  codigoSku: d.codigoSku,
                  producto: d.producto,
                  talla: d.talla,
                  color: d.color,
                  tallaOrden: d.tallaOrden ?? 0,
                  cantidad: l.cantidad,
                  costoPromedio: l.costoPromedio,
                  valor: l.valor,
                  costoEstimado: conEstimado.has(l.skuId),
                },
              ]
            : [];
        })
        .sort(
          (a, b) =>
            a.producto.localeCompare(b.producto, "es") ||
            a.tallaOrden - b.tallaOrden ||
            (a.color ?? "").localeCompare(b.color ?? "", "es"),
        )
        .map(({ tallaOrden: _orden, ...fila }) => fila),
    };
  }

  return {
    almacenes: almacenes.map((a) => ({
      almacenId: a.id,
      nombre: a.nombre,
      local: a.local,
      skus: resumen.get(a.id)?.skus ?? 0,
      unidades: resumen.get(a.id)?.unidades ?? 0,
      valor: resumen.get(a.id)?.valor ?? "0.00",
    })),
    total: resultado.total,
    detalle,
  };
}
