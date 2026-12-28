// Consultas de los reportes de Análisis (docs/modulos/analisis.md, secciones 4 a 7; entrega 3 de
// la sección 8). Leen el kardex y los documentos (solo lectura) y calculan con las definiciones
// de `reportes.ts`: la pantalla y el Excel usan este mismo resultado.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  devolucion,
  devolucionLinea,
  importacion,
  importacionLiquidacionLinea,
  marca,
  movimientoKardex,
  producto,
  sku,
  talla,
  usuario,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, desc, eq, gte, inArray, lt, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { esLineaDeIngreso } from "../ventas/montos";
import { puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { rangoLima } from "../auditoria/consulta";
import {
  alcanceDe,
  codigosDeLocales,
  datosDeSkus,
  exigir,
  fecha,
  idOpcional,
  localesConsultados,
  nombresDeCategorias,
  periodos,
  saldosActuales,
  sumarDias,
  type Alcance,
  type Periodo,
} from "./consultas-comunes";
import {
  absoluto,
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  redondear,
  restar,
  sumar,
} from "../dinero";
import {
  curvaTallas,
  margenPorGrupo,
  stockParado,
  tipoParaMargen,
  type Curva,
  type LineaMargen,
  type MargenDeGrupo,
  type SkuEnAlmacen,
} from "./reportes";
import { stockParadoComparado } from "./rotacion";

// ═════════════════════════════════════════════════ Stock parado (sección 4)

export const DIAS_STOCK_PARADO = [60, 90, 120] as const;

export const esquemaFiltrosStockParado = z.object({
  dias: z.coerce
    .number()
    .pipe(z.union([z.literal(60), z.literal(90), z.literal(120)]))
    .catch(90),
  localId: idOpcional,
});
export type FiltrosStockParado = Partial<z.input<typeof esquemaFiltrosStockParado>>;

export interface FilaStockParado {
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  categoria: string;
  marca: string | null;
  local: string;
  existencia: number;
  /** Nulos sin `costos.ver` (la encargada ve unidades y días, A3). */
  costoPromedio: string | null;
  valor: string | null;
  diasSinVenta: number;
  ultimaVenta: Date | null;
  ultimoIngresoCompra: Date | null;
  /** Códigos de las otras tiendas donde el SKU vendió en los últimos N días. */
  demandaEn: string[];
}

export interface GrupoStockParado {
  nombre: string;
  unidades: number;
  skus: number;
  valor: string | null;
}

export interface ReporteStockParado {
  dias: number;
  conCostos: boolean;
  filas: FilaStockParado[];
  /** Nulo sin `costos.ver`. */
  total: { parado: string; inventario: string; porcentaje: string | null } | null;
  unidades: number;
  porCategoria: GrupoStockParado[];
  porMarca: GrupoStockParado[];
  porTienda: GrupoStockParado[];
  /** Existencias negativas: no deberían existir; no se suman (sección 4, casos de borde). */
  erroresDeDatos: number;
  /**
   * El valor parado de hoy frente al del cierre de hace N días, con la misma regla (SP-20 y
   * SP-21; sección 11.1). Nulo sin `costos.ver`.
   */
  comparado: {
    /** Fecha de Lima: el valor es el del cierre de ese día. */
    al: string;
    parado: string;
    diferencia: string;
    porcentaje: string | null;
  } | null;
  locales: { id: string; codigo: string }[];
}

const INGRESOS = [
  "inventario_inicial",
  "ingreso_compra",
  "ingreso_devolucion",
  "ingreso_transferencia",
  "ajuste_ingreso",
] as const;

function agrupar(
  filas: readonly FilaStockParado[],
  clave: (f: FilaStockParado) => string,
  conCostos: boolean,
): GrupoStockParado[] {
  const grupos = new Map<string, { unidades: number; skus: number; valor: string }>();
  for (const f of filas) {
    const g = grupos.get(clave(f)) ?? { unidades: 0, skus: 0, valor: "0.00" };
    g.unidades += f.existencia;
    g.skus += 1;
    g.valor = aTexto(sumar(monto(g.valor), monto(f.valor ?? "0")));
    grupos.set(clave(f), g);
  }
  return [...grupos]
    .map(([nombre, g]) => ({ nombre, ...g, valor: conCostos ? g.valor : null }))
    .sort((a, b) =>
      conCostos ? comparar(monto(b.valor ?? "0"), monto(a.valor ?? "0")) : b.unidades - a.unidades,
    );
}

/**
 * SKUs con existencia sin venta en los últimos N días, por almacén (SP-01 a SP-09). Quien no
 * tiene `costos.ver` (la encargada, A3) ve unidades, días y la demanda en otra tienda, sin soles.
 */
export async function reporteStockParado(
  actor: Actor,
  entrada: FiltrosStockParado,
  ahora: Date = new Date(),
): Promise<ReporteStockParado> {
  exigir(actor, ["reportes.stock"], ahora);
  const filtros = esquemaFiltrosStockParado.parse(entrada);
  const conCostos = puedeEnAlgunLocal(actor, "costos.ver", ahora);
  const alcance = alcanceDe(actor, ["reportes.stock"], ahora);
  const consultados = localesConsultados(alcance, filtros.localId);
  const db = obtenerDb();

  // Todos los almacenes: la demanda en otra tienda se mira aunque el actor no la vea entera.
  const [saldos, fechas, codigos] = await Promise.all([
    saldosActuales("todos"),
    db
      .select({
        almacenId: movimientoKardex.almacenId,
        skuId: movimientoKardex.skuId,
        primerIngreso:
          sql`min(${movimientoKardex.fecha}) filter (where ${inArray(movimientoKardex.tipo, [...INGRESOS])})`.mapWith(
            movimientoKardex.fecha,
          ),
        ultimaVenta:
          sql`max(${movimientoKardex.fecha}) filter (where ${eq(movimientoKardex.tipo, "salida_venta")})`.mapWith(
            movimientoKardex.fecha,
          ),
        ultimaCompra:
          sql`max(${movimientoKardex.fecha}) filter (where ${eq(movimientoKardex.tipo, "ingreso_compra")})`.mapWith(
            movimientoKardex.fecha,
          ),
      })
      .from(movimientoKardex)
      .groupBy(movimientoKardex.almacenId, movimientoKardex.skuId),
    codigosDeLocales(),
  ]);
  const clave = (almacenId: string, skuId: string) => `${almacenId}:${skuId}`;
  const fechasDe = new Map(fechas.map((f) => [clave(f.almacenId, f.skuId), f]));
  const localDe = new Map(saldos.map((s) => [s.almacenId, s.localId]));

  const items: SkuEnAlmacen[] = saldos.map((s) => {
    const f = fechasDe.get(clave(s.almacenId, s.skuId));
    return {
      skuId: s.skuId,
      almacenId: s.almacenId,
      existencia: s.cantidad,
      costoPromedio: s.costoPromedio,
      primerIngreso: f?.primerIngreso ?? null,
      ultimaVenta: f?.ultimaVenta ?? null,
    };
  });
  const enAlcance = (almacenId: string) => {
    const l = localDe.get(almacenId);
    return consultados === "todos" || (l !== null && l !== undefined && consultados.includes(l));
  };
  const propios = items.filter((i) => enAlcance(i.almacenId));
  const resultado = stockParado(propios, ahora, filtros.dias);
  // La demanda en otra tienda se calcula con todos los almacenes (SP-05).
  const demanda = new Map(
    stockParado(items, ahora, filtros.dias).parados.map((p) => [
      clave(p.almacenId, p.skuId),
      p.demandaEn,
    ]),
  );

  const [datos, categorias] = await Promise.all([
    datosDeSkus([...new Set(resultado.parados.map((p) => p.skuId))]),
    nombresDeCategorias(),
  ]);
  const codigoDeAlmacen = (almacenId: string) => {
    const l = localDe.get(almacenId);
    return (l && codigos.get(l)) ?? "—";
  };
  const filas: FilaStockParado[] = resultado.parados.flatMap((p) => {
    const d = datos.get(p.skuId);
    if (!d) return [];
    const f = fechasDe.get(clave(p.almacenId, p.skuId));
    return [
      {
        skuId: p.skuId,
        codigoSku: d.codigoSku,
        producto: d.producto,
        talla: d.talla,
        color: d.color,
        categoria: categorias.get(d.categoriaId) ?? "—",
        marca: d.marca,
        local: codigoDeAlmacen(p.almacenId),
        existencia: p.existencia,
        costoPromedio: conCostos ? p.costoPromedio : null,
        valor: conCostos ? p.valor : null,
        diasSinVenta: p.diasSinVenta,
        ultimaVenta: f?.ultimaVenta ?? null,
        ultimoIngresoCompra: f?.ultimaCompra ?? null,
        demandaEn: [
          ...new Set(
            (demanda.get(clave(p.almacenId, p.skuId)) ?? [])
              .map(codigoDeAlmacen)
              .filter((c) => c !== codigoDeAlmacen(p.almacenId)),
          ),
        ],
      },
    ];
  });
  filas.sort((a, b) =>
    conCostos
      ? comparar(monto(b.valor ?? "0"), monto(a.valor ?? "0")) || b.diasSinVenta - a.diasSinVenta
      : b.diasSinVenta - a.diasSinVenta || b.existencia - a.existencia,
  );

  const localesVisibles = [...codigos]
    .filter(([id]) => alcance === "todos" || alcance.includes(id))
    .map(([id, codigo]) => ({ id, codigo }))
    .sort((a, b) => a.codigo.localeCompare(b.codigo));
  return {
    dias: filtros.dias,
    conCostos,
    filas,
    total: conCostos
      ? {
          parado: resultado.totalParado,
          inventario: resultado.totalInventario,
          porcentaje: resultado.porcentaje,
        }
      : null,
    unidades: filas.reduce((s, f) => s + f.existencia, 0),
    porCategoria: agrupar(filas, (f) => f.categoria, conCostos),
    porMarca: agrupar(filas, (f) => f.marca ?? "Sin marca", conCostos),
    porTienda: agrupar(filas, (f) => f.local, conCostos),
    erroresDeDatos: resultado.erroresDeDatos.length,
    comparado: conCostos
      ? await paradoComparado(consultados, filtros.dias, resultado.totalParado, ahora)
      : null,
    locales: localesVisibles,
  };
}

/**
 * El stock parado al cierre del día de hace N días, con la misma regla de hoy (SP-21): el saldo,
 * el primer ingreso y la última venta de entonces.
 */
async function paradoComparado(
  locales: Alcance,
  dias: number,
  paradoHoy: string,
  ahora: Date,
): Promise<NonNullable<ReporteStockParado["comparado"]>> {
  const al = sumarDias(diaEnLima(ahora), -dias);
  const instante = rangoLima(al, al).hasta ?? ahora;
  const items: SkuEnAlmacen[] = [];
  if (locales === "todos" || locales.length > 0) {
    const db = obtenerDb();
    const enLocales = and(
      eq(almacen.tipo, "normal"),
      lt(movimientoKardex.fecha, instante),
      locales === "todos" ? undefined : inArray(almacen.localId, [...locales]),
    );
    const [saldos, fechas] = await Promise.all([
      db
        .selectDistinctOn([movimientoKardex.almacenId, movimientoKardex.skuId], {
          almacenId: movimientoKardex.almacenId,
          skuId: movimientoKardex.skuId,
          cantidad: movimientoKardex.saldoCantidad,
          costoPromedio: movimientoKardex.saldoCostoPromedio,
        })
        .from(movimientoKardex)
        .innerJoin(almacen, eq(almacen.id, movimientoKardex.almacenId))
        .where(enLocales)
        .orderBy(
          movimientoKardex.almacenId,
          movimientoKardex.skuId,
          desc(movimientoKardex.fecha),
          desc(movimientoKardex.id),
        ),
      db
        .select({
          almacenId: movimientoKardex.almacenId,
          skuId: movimientoKardex.skuId,
          primerIngreso:
            sql`min(${movimientoKardex.fecha}) filter (where ${inArray(movimientoKardex.tipo, [...INGRESOS])})`.mapWith(
              movimientoKardex.fecha,
            ),
          ultimaVenta:
            sql`max(${movimientoKardex.fecha}) filter (where ${eq(movimientoKardex.tipo, "salida_venta")})`.mapWith(
              movimientoKardex.fecha,
            ),
        })
        .from(movimientoKardex)
        .innerJoin(almacen, eq(almacen.id, movimientoKardex.almacenId))
        .where(enLocales)
        .groupBy(movimientoKardex.almacenId, movimientoKardex.skuId),
    ]);
    const fechasDe = new Map(fechas.map((f) => [`${f.almacenId}:${f.skuId}`, f]));
    for (const s of saldos) {
      const f = fechasDe.get(`${s.almacenId}:${s.skuId}`);
      items.push({
        skuId: s.skuId,
        almacenId: s.almacenId,
        existencia: s.cantidad,
        costoPromedio: s.costoPromedio,
        primerIngreso: f?.primerIngreso ?? null,
        ultimaVenta: f?.ultimaVenta ?? null,
      });
    }
  }
  // Un milisegundo antes de la medianoche: los días se cuentan desde ese día de Lima.
  const entonces = stockParado(items, new Date(instante.getTime() - 1), dias).totalParado;
  return { al, parado: entonces, ...stockParadoComparado(paradoHoy, entonces) };
}

// ═════════════════════════════════════════════════ Margen real (sección 5)

export const AGRUPACIONES_MARGEN = ["categoria", "marca", "producto", "tienda"] as const;
export type AgrupacionMargen = (typeof AGRUPACIONES_MARGEN)[number];

export const esquemaFiltrosPeriodo = z.object({
  /** Fechas de calendario de Lima, ambas incluidas. */
  desde: fecha,
  hasta: fecha,
  localId: idOpcional,
});

export const esquemaFiltrosMargen = esquemaFiltrosPeriodo.extend({
  agrupar: z.enum(AGRUPACIONES_MARGEN).catch("categoria"),
});
export type FiltrosMargen = Partial<z.input<typeof esquemaFiltrosMargen>>;

/** Cómo se llama en los reportes a quien «vendió» una venta web (sin vendedora). */
const VENDEDORA_WEB = "Tienda web";

interface LineaLeida extends LineaMargen {
  /** Servicio de un pedido de personalización: va al margen como producto. */
  personalizacion: boolean;
  productoId: string | null;
  producto: string | null;
  categoriaId: string | null;
  marca: string | null;
  localId: string;
  vendedora: string;
}

/** Líneas de venta (no anuladas, MR-06) y de devolución del periodo, con su signo por documento. */
async function lineasDelPeriodo(p: Periodo, locales: Alcance): Promise<LineaLeida[]> {
  if (locales !== "todos" && locales.length === 0) return [];
  const db = obtenerDb();
  const deVentas: SQL[] = [
    eq(venta.estado, "completada"),
    gte(venta.fecha, p.inicio),
    lt(venta.fecha, p.fin),
    ne(ventaLinea.tipo, "anticipo"),
  ];
  if (locales !== "todos") deVentas.push(inArray(venta.localId, [...locales]));
  const deNotas: SQL[] = [
    gte(devolucion.fecha, p.inicio),
    lt(devolucion.fecha, p.fin),
    ne(ventaLinea.tipo, "anticipo"),
  ];
  if (locales !== "todos") deNotas.push(inArray(almacen.localId, [...locales]));

  const [ventas, notas, ajustes] = await Promise.all([
    db
      .select({
        tipo: ventaLinea.tipo,
        cantidad: ventaLinea.cantidad,
        precioLista: ventaLinea.precioLista,
        // Sin el ICBPER, que no es venta (bolsas.md, regla 10).
        total: sql<string>`(${ventaLinea.total} - ${ventaLinea.impuestoBolsas})::text`,
        base: ventaLinea.baseImponible,
        descuento: ventaLinea.descuento,
        costo: ventaLinea.costoTotal,
        productoId: producto.id,
        producto: producto.nombre,
        categoriaId: producto.categoriaId,
        marca: marca.nombre,
        localId: venta.localId,
        // La venta web no tiene vendedora (ADR 0021): se agrupa como «Tienda web».
        vendedora: sql<string>`coalesce(${usuario.name}, ${VENDEDORA_WEB})`,
        regularizaAnticipo: sql<boolean>`${venta.anticipoVentaId} is not null`,
      })
      .from(ventaLinea)
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .leftJoin(usuario, eq(usuario.id, venta.vendedoraId))
      .leftJoin(sku, eq(sku.id, ventaLinea.skuId))
      .leftJoin(producto, eq(producto.id, sku.productoId))
      .leftJoin(marca, eq(marca.id, producto.marcaId))
      .where(and(...deVentas)),
    db
      .select({
        tipo: ventaLinea.tipo,
        cantidad: devolucionLinea.cantidad,
        precioLista: ventaLinea.precioLista,
        total: devolucionLinea.total,
        base: devolucionLinea.baseImponible,
        costoUnitario: devolucionLinea.costoUnitario,
        productoId: producto.id,
        producto: producto.nombre,
        categoriaId: producto.categoriaId,
        marca: marca.nombre,
        localId: almacen.localId,
        // La venta web no tiene vendedora (ADR 0021): se agrupa como «Tienda web».
        vendedora: sql<string>`coalesce(${usuario.name}, ${VENDEDORA_WEB})`,
        regularizaAnticipo: sql<boolean>`${venta.anticipoVentaId} is not null`,
      })
      .from(devolucionLinea)
      .innerJoin(devolucion, eq(devolucion.id, devolucionLinea.devolucionId))
      .innerJoin(almacen, eq(almacen.id, devolucion.almacenId))
      .innerJoin(ventaLinea, eq(ventaLinea.id, devolucionLinea.ventaLineaId))
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .leftJoin(usuario, eq(usuario.id, venta.vendedoraId))
      .leftJoin(sku, eq(sku.id, ventaLinea.skuId))
      .leftJoin(producto, eq(producto.id, sku.productoId))
      .leftJoin(marca, eq(marca.id, producto.marcaId))
      .where(and(...deNotas)),
    ajustesDeImportacion(p, locales),
  ]);

  return [
    ...ventas.filter(esLineaDeIngreso).map(({ regularizaAnticipo, ...v }) => ({
      ...v,
      tipo: tipoParaMargen(v.tipo, regularizaAnticipo),
      personalizacion: v.tipo === "servicio" && regularizaAnticipo,
      grupo: "",
      documento: "venta" as const,
      localId: v.localId,
    })),
    ...notas.filter(esLineaDeIngreso).map(({ costoUnitario, regularizaAnticipo, ...n }) => ({
      ...n,
      tipo: tipoParaMargen(n.tipo, regularizaAnticipo),
      personalizacion: n.tipo === "servicio" && regularizaAnticipo,
      grupo: "",
      documento: "nota" as const,
      descuento: "0.00",
      // Al costo original de la venta (MR-03), redondeado como el `costo_total` de la línea.
      costo: aTexto(redondear(multiplicar(monto(costoUnitario), monto(String(n.cantidad))))),
      localId: n.localId ?? "",
    })),
    ...ajustes,
  ];
}

/** Quién «vendió» la fila del ajuste por costeo de importación (no es una venta). */
const AJUSTE_IMPORTACION = "Ajuste por costeo de importación";

/**
 * La parte al costo de ventas de cada SKU liquidado en el periodo (importaciones.md, sección 9,
 * IM-32): suma al costo en el mes de la liquidación, en el local del almacén de destino, como una
 * devolución resta en el mes de su nota. Las ventas ya hechas conservan su costo.
 */
async function ajustesDeImportacion(p: Periodo, locales: Alcance): Promise<LineaLeida[]> {
  const filtro: SQL[] = [
    eq(importacion.estado, "liquidada"),
    gte(importacion.liquidadaEn, p.inicio),
    lt(importacion.liquidadaEn, p.fin),
    ne(importacionLiquidacionLinea.parteCostoVentas, "0"),
  ];
  if (locales !== "todos") filtro.push(inArray(almacen.localId, [...locales]));
  const filas = await obtenerDb()
    .select({
      costo: importacionLiquidacionLinea.parteCostoVentas,
      productoId: producto.id,
      producto: producto.nombre,
      categoriaId: producto.categoriaId,
      marca: marca.nombre,
      localId: almacen.localId,
    })
    .from(importacionLiquidacionLinea)
    .innerJoin(importacion, eq(importacion.id, importacionLiquidacionLinea.importacionId))
    .innerJoin(almacen, eq(almacen.id, importacion.almacenDestinoId))
    .innerJoin(sku, eq(sku.id, importacionLiquidacionLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(marca, eq(marca.id, producto.marcaId))
    .where(and(...filtro));
  return filas.map((f) => ({
    grupo: "",
    tipo: "producto" as const,
    documento: "ajuste_importacion" as const,
    cantidad: 0,
    precioLista: "0.00",
    total: "0.00",
    base: "0.00",
    descuento: "0.00",
    costo: f.costo,
    personalizacion: false,
    productoId: f.productoId,
    producto: f.producto,
    categoriaId: f.categoriaId,
    marca: f.marca,
    localId: f.localId ?? "",
    vendedora: AJUSTE_IMPORTACION,
  }));
}

export interface FilaMargen extends MargenDeGrupo {
  nombre: string;
}

export interface VentaBajoCosto {
  fecha: Date;
  local: string;
  producto: string;
  cantidad: number;
  ventaNeta: string;
  costo: string;
  margen: string;
  autorizo: string;
  motivo: string | null;
}

export interface ReporteMargen {
  desde: string;
  hasta: string;
  anterior: { desde: string; hasta: string };
  agrupar: AgrupacionMargen;
  /** Solo productos: el envío va aparte (A5). */
  total: MargenDeGrupo;
  totalAnterior: MargenDeGrupo;
  filas: FilaMargen[];
  /** Descuento otorgado (sin IGV) por quién vendió. */
  descuentosPorPersona: { nombre: string; descuento: string; descuentoPct: string | null }[];
  bajoCosto: VentaBajoCosto[];
  locales: { id: string; codigo: string }[];
}

const VACIO: MargenDeGrupo = {
  unidades: 0,
  ventaNeta: "0.00",
  costo: "0.00",
  margen: "0.00",
  margenPct: null,
  descuento: "0.00",
  descuentoPct: null,
  ingresoEnvio: "0.00",
  sinCosto: { unidades: 0, ventaNeta: "0.00" },
  ajusteImportacion: "0.00",
};

function totalDe(lineas: readonly LineaMargen[]): MargenDeGrupo {
  return margenPorGrupo(lineas.map((l) => ({ ...l, grupo: "total" }))).get("total") ?? { ...VACIO };
}

/** Margen por categoría, marca, producto o tienda, después de descuentos y devoluciones. */
export async function reporteMargen(
  actor: Actor,
  entrada: FiltrosMargen,
  ahora: Date = new Date(),
): Promise<ReporteMargen> {
  exigir(actor, ["reportes.margen"], ahora);
  const filtros = esquemaFiltrosMargen.parse(entrada);
  const alcance = alcanceDe(actor, ["reportes.margen"], ahora);
  const consultados = localesConsultados(alcance, filtros.localId);
  const { actual, anterior } = periodos(filtros.desde, filtros.hasta, ahora, "mes");

  const [lineas, lineasAnteriores, categorias, codigos] = await Promise.all([
    lineasDelPeriodo(actual, consultados),
    lineasDelPeriodo(anterior, consultados),
    nombresDeCategorias(),
    codigosDeLocales(),
  ]);

  const nombreDeGrupo = (l: LineaLeida): string => {
    if (l.tipo === "servicio") return "Envío";
    if (l.personalizacion && filtros.agrupar !== "tienda") return "Servicio de personalización";
    switch (filtros.agrupar) {
      case "categoria":
        return (l.categoriaId && categorias.get(l.categoriaId)) ?? "—";
      case "marca":
        return l.marca ?? "Sin marca";
      case "producto":
        return l.producto ?? "—";
      case "tienda":
        return codigos.get(l.localId) ?? "—";
    }
  };
  const productos = lineas.filter((l) => l.tipo === "producto");
  const grupos = margenPorGrupo(productos.map((l) => ({ ...l, grupo: nombreDeGrupo(l) })));
  const filas = [...grupos]
    .map(([nombre, m]) => ({ nombre, ...m }))
    .sort((a, b) => comparar(monto(b.ventaNeta), monto(a.ventaNeta)));

  const total = totalDe(lineas);
  const porPersona = margenPorGrupo(productos.map((l) => ({ ...l, grupo: l.vendedora })));
  const descuentosPorPersona = [...porPersona]
    .filter(([, m]) => comparar(monto(m.descuento), monto("0")) > 0)
    .map(([nombre, m]) => ({ nombre, descuento: m.descuento, descuentoPct: m.descuentoPct }))
    .sort((a, b) => comparar(monto(b.descuento), monto(a.descuento)));

  return {
    desde: actual.desde,
    hasta: actual.hasta,
    anterior: { desde: anterior.desde, hasta: anterior.hasta },
    agrupar: filtros.agrupar,
    total,
    totalAnterior: totalDe(lineasAnteriores),
    filas,
    descuentosPorPersona,
    bajoCosto: await ventasBajoCosto(actual, consultados, codigos),
    locales: [...codigos]
      .filter(([id]) => alcance === "todos" || alcance.includes(id))
      .map(([id, codigo]) => ({ id, codigo }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
  };
}

/** Ventas bajo costo aprobadas por `admin` (MR-09), con quién aprobó y el motivo del descuento. */
async function ventasBajoCosto(
  p: Periodo,
  locales: Alcance,
  codigos: Map<string, string>,
): Promise<VentaBajoCosto[]> {
  if (locales !== "todos" && locales.length === 0) return [];
  const filtro: SQL[] = [
    eq(venta.estado, "completada"),
    gte(venta.fecha, p.inicio),
    lt(venta.fecha, p.fin),
    sql`${ventaLinea.bajoCostoAutorizadoPor} is not null`,
  ];
  if (locales !== "todos") filtro.push(inArray(venta.localId, [...locales]));
  const filas = await obtenerDb()
    .select({
      fecha: venta.fecha,
      localId: venta.localId,
      producto: producto.nombre,
      cantidad: ventaLinea.cantidad,
      base: ventaLinea.baseImponible,
      costo: ventaLinea.costoTotal,
      autorizo: usuario.name,
      motivo: ventaLinea.descuentoMotivo,
      motivoTexto: ventaLinea.descuentoMotivoTexto,
    })
    .from(ventaLinea)
    .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
    .innerJoin(usuario, eq(usuario.id, ventaLinea.bajoCostoAutorizadoPor))
    .leftJoin(sku, eq(sku.id, ventaLinea.skuId))
    .leftJoin(producto, eq(producto.id, sku.productoId))
    .where(and(...filtro))
    .orderBy(desc(venta.fecha))
    .limit(200);
  return filas.map((f) => ({
    fecha: f.fecha,
    local: codigos.get(f.localId) ?? "—",
    producto: f.producto ?? "—",
    cantidad: f.cantidad,
    ventaNeta: f.base,
    costo: f.costo,
    margen: aTexto(restar(monto(f.base), monto(f.costo))),
    autorizo: f.autorizo,
    motivo: f.motivoTexto ?? f.motivo,
  }));
}

// ═════════════════════════════════════════════════ Curva de tallas (sección 6)

export const esquemaFiltrosCurva = esquemaFiltrosPeriodo;
export type FiltrosCurva = Partial<z.input<typeof esquemaFiltrosCurva>>;

export interface CurvaDeProducto {
  productoId: string;
  producto: string;
  categoria: string;
  marca: string | null;
  vendidas: number;
  existencia: number;
  curva: Curva;
  /** Las tallas con sus unidades, en el orden del grupo. */
  unidades: { talla: string; vendidas: number; existencia: number }[];
}

export interface ReporteCurvaTallas {
  desde: string;
  hasta: string;
  conCostos: boolean;
  /** Productos con 10 o más vendidas, de mayor a menor desajuste. */
  curvas: CurvaDeProducto[];
  /** Productos con ventas en el periodo pero menos de 10 unidades («pocos datos», CT-01). */
  pocosDatos: number;
  /** A costo, en tallas con venta < 5 % y stock > 15 % (CT-06). Nulo sin `costos.ver`. */
  dineroEnTallasLentas: string | null;
  tallasAgotadasConDemanda: number;
  locales: { id: string; codigo: string }[];
}

const mayorDesajuste = (c: Curva) =>
  c.tallas.reduce((m, t) => {
    const d = t.desajuste === null ? monto("0") : absoluto(monto(t.desajuste));
    return comparar(d, m) > 0 ? d : m;
  }, monto("0"));

/** Qué tallas se venden y cuáles se quedan, por producto (CT-01 a CT-06). */
export async function reporteCurvaTallas(
  actor: Actor,
  entrada: FiltrosCurva,
  ahora: Date = new Date(),
): Promise<ReporteCurvaTallas> {
  const acciones = ["reportes.stock", "reportes.ventas"] as const;
  exigir(actor, acciones, ahora);
  const filtros = esquemaFiltrosCurva.parse(entrada);
  const conCostos = puedeEnAlgunLocal(actor, "costos.ver", ahora);
  const alcance = alcanceDe(actor, acciones, ahora);
  const consultados = localesConsultados(alcance, filtros.localId);
  const { actual } = periodos(filtros.desde, filtros.hasta, ahora, 90);

  const [vendidasPorSku, saldos, categorias, codigos] = await Promise.all([
    unidadesNetasPorSku(actual, consultados),
    saldosActuales(consultados),
    nombresDeCategorias(),
    codigosDeLocales(),
  ]);
  const db = obtenerDb();
  const stockPorSku = new Map<string, { existencia: number; valor: string }>();
  for (const s of saldos) {
    if (s.cantidad <= 0) continue;
    const a = stockPorSku.get(s.skuId) ?? { existencia: 0, valor: "0" };
    a.existencia += s.cantidad;
    a.valor = aTexto(
      sumar(monto(a.valor), multiplicar(monto(String(s.cantidad)), monto(s.costoPromedio))),
      6,
    );
    stockPorSku.set(s.skuId, a);
  }

  // Productos con algo vendido en el periodo: los demás no tienen curva que mostrar.
  const conVentas = [...vendidasPorSku].filter(([, n]) => n > 0).map(([id]) => id);
  const productosVendidos = conVentas.length
    ? await db
        .selectDistinct({ productoId: sku.productoId })
        .from(sku)
        .where(inArray(sku.id, conVentas))
    : [];
  const ids = productosVendidos.map((p) => p.productoId);
  const skus = ids.length
    ? await db
        .select({
          skuId: sku.id,
          productoId: producto.id,
          producto: producto.nombre,
          categoriaId: producto.categoriaId,
          marca: marca.nombre,
          tallaId: talla.id,
          talla: talla.nombre,
          orden: talla.orden,
        })
        .from(sku)
        .innerJoin(producto, eq(producto.id, sku.productoId))
        .leftJoin(marca, eq(marca.id, producto.marcaId))
        .leftJoin(talla, eq(talla.id, sku.tallaId))
        .where(inArray(sku.productoId, ids))
    : [];

  const porProducto = new Map<string, typeof skus>();
  for (const s of skus)
    porProducto.set(s.productoId, [...(porProducto.get(s.productoId) ?? []), s]);

  const curvas: CurvaDeProducto[] = [];
  let pocosDatos = 0;
  let lento = monto("0");
  let agotadas = 0;
  for (const [productoId, filas] of porProducto) {
    // Por talla, sumando colores y almacenes.
    const tallas = new Map<
      string,
      { talla: string; orden: number; vendidas: number; existencia: number; valor: string }
    >();
    for (const f of filas) {
      const claveTalla = f.tallaId ?? "unica";
      const t = tallas.get(claveTalla) ?? {
        talla: f.talla ?? "Única",
        orden: f.orden ?? 0,
        vendidas: 0,
        existencia: 0,
        valor: "0",
      };
      t.vendidas += vendidasPorSku.get(f.skuId) ?? 0;
      const st = stockPorSku.get(f.skuId);
      if (st) {
        t.existencia += st.existencia;
        t.valor = aTexto(sumar(monto(t.valor), monto(st.valor)), 6);
      }
      tallas.set(claveTalla, t);
    }
    const ordenadas = [...tallas.values()].sort((a, b) => a.orden - b.orden);
    const curva = curvaTallas(
      ordenadas.map((t) => ({
        talla: t.talla,
        vendidas: t.vendidas,
        existencia: t.existencia,
        // Costo promedio de la talla entre colores y almacenes: valor ÷ existencia.
        costoPromedio:
          t.existencia > 0 ? aTexto(dividir(monto(t.valor), monto(String(t.existencia))), 6) : "0",
      })),
    );
    if (curva.estado === "talla_unica") continue;
    if (curva.estado === "pocos_datos") {
      pocosDatos += 1;
      continue;
    }
    const primera = filas[0];
    if (!primera) continue;
    lento = sumar(lento, monto(curva.dineroEnTallasLentas));
    agotadas += curva.tallas.filter((t) => t.agotadaConDemanda).length;
    curvas.push({
      productoId,
      producto: primera.producto,
      categoria: categorias.get(primera.categoriaId) ?? "—",
      marca: primera.marca,
      vendidas: ordenadas.reduce((s, t) => s + Math.max(t.vendidas, 0), 0),
      existencia: ordenadas.reduce((s, t) => s + Math.max(t.existencia, 0), 0),
      curva: conCostos ? curva : { ...curva, dineroEnTallasLentas: "0.00" },
      unidades: ordenadas.map((t) => ({
        talla: t.talla,
        vendidas: t.vendidas,
        existencia: t.existencia,
      })),
    });
  }
  curvas.sort(
    (a, b) => comparar(mayorDesajuste(b.curva), mayorDesajuste(a.curva)) || b.vendidas - a.vendidas,
  );

  return {
    desde: actual.desde,
    hasta: actual.hasta,
    conCostos,
    curvas,
    pocosDatos,
    dineroEnTallasLentas: conCostos ? aTexto(lento) : null,
    tallasAgotadasConDemanda: agotadas,
    locales: [...codigos]
      .filter(([id]) => alcance === "todos" || alcance.includes(id))
      .map(([id, codigo]) => ({ id, codigo }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
  };
}

/** Unidades vendidas por SKU en el periodo, netas de las devoluciones del periodo. */
async function unidadesNetasPorSku(p: Periodo, locales: Alcance): Promise<Map<string, number>> {
  const resultado = new Map<string, number>();
  if (locales !== "todos" && locales.length === 0) return resultado;
  const db = obtenerDb();
  const deVentas: SQL[] = [
    eq(venta.estado, "completada"),
    gte(venta.fecha, p.inicio),
    lt(venta.fecha, p.fin),
    eq(ventaLinea.tipo, "producto"),
  ];
  if (locales !== "todos") deVentas.push(inArray(venta.localId, [...locales]));
  const deNotas: SQL[] = [gte(devolucion.fecha, p.inicio), lt(devolucion.fecha, p.fin)];
  if (locales !== "todos") deNotas.push(inArray(almacen.localId, [...locales]));
  const [vendidas, devueltas] = await Promise.all([
    db
      .select({
        skuId: ventaLinea.skuId,
        unidades: sql<number>`sum(${ventaLinea.cantidad})::int`,
      })
      .from(ventaLinea)
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .where(and(...deVentas))
      .groupBy(ventaLinea.skuId),
    db
      .select({
        skuId: ventaLinea.skuId,
        unidades: sql<number>`sum(${devolucionLinea.cantidad})::int`,
      })
      .from(devolucionLinea)
      .innerJoin(devolucion, eq(devolucion.id, devolucionLinea.devolucionId))
      .innerJoin(almacen, eq(almacen.id, devolucion.almacenId))
      .innerJoin(ventaLinea, eq(ventaLinea.id, devolucionLinea.ventaLineaId))
      .where(and(...deNotas))
      .groupBy(ventaLinea.skuId),
  ]);
  for (const v of vendidas) if (v.skuId) resultado.set(v.skuId, v.unidades);
  for (const d of devueltas) {
    if (d.skuId) resultado.set(d.skuId, (resultado.get(d.skuId) ?? 0) - d.unidades);
  }
  return resultado;
}
