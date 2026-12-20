// Análisis → Importaciones (docs/modulos/importaciones.md, sección 10). Una sola definición de
// cada indicador: factor de importación, gastos sobre FOB, frente a la compra local y margen al
// precio de lista salen de las reglas puras de `importaciones/reglas.ts`; el margen real desde la
// llegada usa las mismas líneas que Análisis → Margen real (venta neta sin IGV, costo guardado en
// la línea, devoluciones al costo original) más la parte al costo de ventas de la liquidación.
import { obtenerDb } from "@aspire/db";
import {
  devolucion,
  devolucionLinea,
  importacion,
  importacionLinea,
  importacionLiquidacionLinea,
  producto,
  proveedor,
  recepcion,
  recepcionLinea,
  sku,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, desc, eq, gte, inArray, max, min, ne, sql } from "drizzle-orm";
import { autorizar, type Actor } from "../acceso/permisos";
import { leerPreciosBase } from "../catalogo/etiquetas-servicio";
import { aTexto, dividir, esCero, monto, redondear, restar, sumar, type Monto } from "../dinero";
import {
  frenteACompraLocal,
  indicadoresImportacion,
  margenAlPrecioDeLista,
} from "../importaciones/reglas";

/** Días desde la última recepción para avisar en «Por liquidar» (sección 8). */
export const DIAS_AVISO_POR_LIQUIDAR = 30;
const MS_DIA = 86_400_000;

export interface SkuImportado {
  skuId: string;
  codigoSku: string;
  producto: string;
  cantidadRecibida: number;
  fobSoles: string;
  costoFinal: string;
  costoUnitario: string;
  factor: string;
  gastosSobreFob: string;
  /** IM-41: contra el último costo de compra local, o la referencia del mayorista. */
  frenteALocal: {
    referencia: string;
    origen: "ultima_compra" | "referencia_mayorista";
    ahorro: string;
    porcentaje: string;
  } | null;
  /** IM-42: lista base vigente con IGV. */
  margenLista: { precioSinIgv: string; margen: string; porcentaje: string } | null;
  /** Desde la primera recepción del expediente, con la parte al costo de ventas (IM-32). */
  margenReal: { ventaNeta: string; costo: string; margen: string };
}

export interface ExpedienteLiquidado {
  id: string;
  numero: string;
  proveedorId: string;
  proveedor: string;
  fechaPedido: string;
  fechaLlegada: string | null;
  liquidadaEn: Date;
  fobSoles: string;
  costoFinal: string;
  factor: string;
  gastosSobreFob: string;
  skus: SkuImportado[];
}

export interface ResumenProveedorExterior {
  proveedorId: string;
  proveedor: string;
  expedientes: number;
  /** Ponderado: costo final total ÷ FOB total de sus expedientes liquidados. */
  factor: string;
  /** Promedio de días del pedido a la llegada, de los que tienen llegada. */
  diasPedidoALlegada: number | null;
}

export interface ExpedientePorLiquidar {
  id: string;
  numero: string;
  proveedor: string;
  estado: "recibida_parcial" | "recibida";
  ultimaRecepcion: Date;
  dias: number;
  aviso: boolean;
}

export interface ReporteImportaciones {
  liquidados: ExpedienteLiquidado[];
  porProveedor: ResumenProveedorExterior[];
  porLiquidar: ExpedientePorLiquidar[];
}

/** Último costo de compra local por SKU (orden o compra sin orden; no las importaciones). */
async function ultimosCostosLocales(skuIds: readonly string[]): Promise<Map<string, string>> {
  if (skuIds.length === 0) return new Map();
  const filas = await obtenerDb()
    .selectDistinctOn([recepcionLinea.skuId], {
      skuId: recepcionLinea.skuId,
      costo: recepcionLinea.costoUnitario,
    })
    .from(recepcionLinea)
    .innerJoin(recepcion, eq(recepcion.id, recepcionLinea.recepcionId))
    .where(
      and(
        inArray(recepcionLinea.skuId, [...skuIds]),
        eq(recepcion.estado, "liberada"),
        ne(recepcionLinea.costoOrigen, "importacion"),
      ),
    )
    .orderBy(recepcionLinea.skuId, desc(recepcion.ingresadaEn), desc(recepcionLinea.id));
  return new Map(filas.map((f) => [f.skuId, f.costo]));
}

/** Venta neta y costo de cada SKU desde una fecha (ventas completadas menos devoluciones). */
async function ventasDesde(skuIds: readonly string[], desde: Date) {
  const db = obtenerDb();
  const [ventas, notas] = await Promise.all([
    db
      .select({
        skuId: ventaLinea.skuId,
        base: sql<string>`sum(${ventaLinea.baseImponible})::text`,
        costo: sql<string>`sum(${ventaLinea.costoTotal})::text`,
      })
      .from(ventaLinea)
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .where(
        and(
          eq(venta.estado, "completada"),
          gte(venta.fecha, desde),
          inArray(ventaLinea.skuId, [...skuIds]),
        ),
      )
      .groupBy(ventaLinea.skuId),
    db
      .select({
        skuId: ventaLinea.skuId,
        base: sql<string>`sum(${devolucionLinea.baseImponible})::text`,
        costo: sql<string>`sum(round(${devolucionLinea.costoUnitario} * ${devolucionLinea.cantidad}, 2))::text`,
      })
      .from(devolucionLinea)
      .innerJoin(devolucion, eq(devolucion.id, devolucionLinea.devolucionId))
      .innerJoin(ventaLinea, eq(ventaLinea.id, devolucionLinea.ventaLineaId))
      .where(and(gte(devolucion.fecha, desde), inArray(ventaLinea.skuId, [...skuIds])))
      .groupBy(ventaLinea.skuId),
  ]);
  const resultado = new Map<string, { base: string; costo: string }>();
  for (const v of ventas) if (v.skuId) resultado.set(v.skuId, { base: v.base, costo: v.costo });
  for (const n of notas) {
    if (!n.skuId) continue;
    const previo = resultado.get(n.skuId) ?? { base: "0", costo: "0" };
    resultado.set(n.skuId, {
      base: aTexto(restar(monto(previo.base), monto(n.base))),
      costo: aTexto(restar(monto(previo.costo), monto(n.costo))),
    });
  }
  return resultado;
}

/** Análisis → Importaciones: expedientes liquidados, por proveedor y «Por liquidar». */
export async function reporteImportaciones(
  actor: Actor,
  ahora: Date = new Date(),
): Promise<ReporteImportaciones> {
  autorizar(actor, "costos.ver", { ahora });
  const db = obtenerDb();

  const expedientes = await db
    .select({
      id: importacion.id,
      numero: importacion.numero,
      proveedorId: importacion.proveedorId,
      proveedor: proveedor.razonSocial,
      fechaPedido: importacion.fechaPedido,
      fechaLlegada: importacion.fechaLlegada,
      liquidadaEn: importacion.liquidadaEn,
    })
    .from(importacion)
    .innerJoin(proveedor, eq(proveedor.id, importacion.proveedorId))
    .where(eq(importacion.estado, "liquidada"))
    .orderBy(desc(importacion.liquidadaEn))
    .limit(200);
  const ids = expedientes.map((e) => e.id);

  const lineas =
    ids.length === 0
      ? []
      : await db
          .select({
            importacionId: importacionLiquidacionLinea.importacionId,
            skuId: importacionLiquidacionLinea.skuId,
            codigoSku: sku.codigoSku,
            producto: producto.nombre,
            cantidadRecibida: importacionLiquidacionLinea.cantidadRecibida,
            fobSoles: importacionLiquidacionLinea.fobSoles,
            costoFinal: importacionLiquidacionLinea.costoFinal,
            costoUnitario: importacionLiquidacionLinea.costoUnitarioFinal,
            parteCostoVentas: importacionLiquidacionLinea.parteCostoVentas,
            referencia: importacionLinea.precioReferenciaLocal,
          })
          .from(importacionLiquidacionLinea)
          .innerJoin(sku, eq(sku.id, importacionLiquidacionLinea.skuId))
          .innerJoin(producto, eq(producto.id, sku.productoId))
          .innerJoin(
            importacionLinea,
            and(
              eq(importacionLinea.importacionId, importacionLiquidacionLinea.importacionId),
              eq(importacionLinea.skuId, importacionLiquidacionLinea.skuId),
            ),
          )
          .where(inArray(importacionLiquidacionLinea.importacionId, ids))
          .orderBy(asc(importacionLiquidacionLinea.id));
  const primeraRecepcion =
    ids.length === 0
      ? []
      : await db
          .select({ importacionId: recepcion.importacionId, fecha: min(recepcion.fecha) })
          .from(recepcion)
          .where(inArray(recepcion.importacionId, ids))
          .groupBy(recepcion.importacionId);
  const llegada = new Map(primeraRecepcion.map((r) => [r.importacionId, r.fecha]));
  const skuIds = [...new Set(lineas.map((l) => l.skuId))];
  const [locales, listas] = await Promise.all([
    ultimosCostosLocales(skuIds),
    leerPreciosBase(db, skuIds),
  ]);
  const precioLista = new Map(listas.map((p) => [p.skuId, p.precio]));

  const liquidados: ExpedienteLiquidado[] = [];
  for (const e of expedientes) {
    const propias = lineas.filter((l) => l.importacionId === e.id);
    const desde = llegada.get(e.id) ?? e.liquidadaEn ?? ahora;
    const vendidas = await ventasDesde(
      propias.map((l) => l.skuId),
      desde,
    );
    const skus: SkuImportado[] = propias.map((l) => {
      const ultima = locales.get(l.skuId);
      const referencia = ultima ?? l.referencia;
      const lista = precioLista.get(l.skuId);
      const v = vendidas.get(l.skuId) ?? { base: "0", costo: "0" };
      const costoReal = sumar(monto(v.costo), monto(l.parteCostoVentas));
      return {
        skuId: l.skuId,
        codigoSku: l.codigoSku,
        producto: l.producto,
        cantidadRecibida: l.cantidadRecibida,
        fobSoles: l.fobSoles,
        costoFinal: l.costoFinal,
        costoUnitario: l.costoUnitario,
        ...indicadoresImportacion({ costoFinal: l.costoFinal, fobSoles: l.fobSoles }),
        frenteALocal:
          referencia === null || referencia === undefined
            ? null
            : {
                referencia: aTexto(monto(referencia), 6),
                origen: ultima !== undefined ? "ultima_compra" : "referencia_mayorista",
                ...frenteACompraLocal({ costoUnitario: l.costoUnitario, referencia }),
              },
        margenLista:
          lista === undefined
            ? null
            : margenAlPrecioDeLista({ costoUnitario: l.costoUnitario, precioListaConIgv: lista }),
        margenReal: {
          ventaNeta: aTexto(monto(v.base)),
          costo: aTexto(costoReal),
          margen: aTexto(restar(monto(v.base), costoReal)),
        },
      };
    });
    const fob = sumar(monto("0"), ...propias.map((l) => monto(l.fobSoles)));
    const costo = sumar(monto("0"), ...propias.map((l) => monto(l.costoFinal)));
    liquidados.push({
      id: e.id,
      numero: e.numero,
      proveedorId: e.proveedorId,
      proveedor: e.proveedor,
      fechaPedido: e.fechaPedido,
      fechaLlegada: e.fechaLlegada,
      liquidadaEn: e.liquidadaEn ?? ahora,
      fobSoles: aTexto(fob),
      costoFinal: aTexto(costo),
      ...(esCero(fob)
        ? { factor: "0.00", gastosSobreFob: "0.0" }
        : indicadoresImportacion({ costoFinal: aTexto(costo), fobSoles: aTexto(fob) })),
      skus,
    });
  }

  const porProveedor = new Map<
    string,
    { proveedor: string; n: number; fob: Monto; costo: Monto; dias: number[] }
  >();
  for (const e of liquidados) {
    const p = porProveedor.get(e.proveedorId) ?? {
      proveedor: e.proveedor,
      n: 0,
      fob: monto("0"),
      costo: monto("0"),
      dias: [],
    };
    p.n += 1;
    p.fob = sumar(p.fob, monto(e.fobSoles));
    p.costo = sumar(p.costo, monto(e.costoFinal));
    if (e.fechaLlegada) {
      p.dias.push(Math.round((Date.parse(e.fechaLlegada) - Date.parse(e.fechaPedido)) / MS_DIA));
    }
    porProveedor.set(e.proveedorId, p);
  }

  const pendientes = await db
    .select({
      id: importacion.id,
      numero: importacion.numero,
      proveedor: proveedor.razonSocial,
      estado: importacion.estado,
      ultimaRecepcion: max(recepcion.fecha),
    })
    .from(importacion)
    .innerJoin(proveedor, eq(proveedor.id, importacion.proveedorId))
    .innerJoin(recepcion, eq(recepcion.importacionId, importacion.id))
    .where(inArray(importacion.estado, ["recibida_parcial", "recibida"]))
    .groupBy(importacion.id, proveedor.razonSocial)
    .orderBy(asc(importacion.id));

  return {
    liquidados,
    porProveedor: [...porProveedor].map(([proveedorId, p]) => ({
      proveedorId,
      proveedor: p.proveedor,
      expedientes: p.n,
      factor: esCero(p.fob) ? "0.00" : aTexto(redondear(dividir(p.costo, p.fob))),
      diasPedidoALlegada:
        p.dias.length === 0 ? null : Math.round(p.dias.reduce((t, d) => t + d, 0) / p.dias.length),
    })),
    porLiquidar: pendientes.map((f) => {
      const ultima = f.ultimaRecepcion ?? ahora;
      const dias = Math.floor((ahora.getTime() - ultima.getTime()) / MS_DIA);
      return {
        id: f.id,
        numero: f.numero,
        proveedor: f.proveedor,
        estado: f.estado as ExpedientePorLiquidar["estado"],
        ultimaRecepcion: ultima,
        dias,
        aviso: dias >= DIAS_AVISO_POR_LIQUIDAR,
      };
    }),
  };
}
