// Rotación, cobertura, GMROI y ABC (docs/modulos/analisis.md, sección 11; entrega 4.3). Leen el
// kardex y los documentos (solo lectura) y calculan con las definiciones de `rotacion.ts`: la
// pantalla y el Excel usan este mismo resultado (RT-09).
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  categoria,
  CANALES_MENSAJE,
  devolucion,
  devolucionLinea,
  marca,
  movimientoKardex,
  pedidoWeb,
  producto,
  sku,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, desc, eq, gte, inArray, lt, not, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import {
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  redondear,
  restar,
  sumar,
  type Monto,
} from "../dinero";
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
  type Alcance,
  type Periodo,
} from "./consultas-comunes";
import {
  clasificarAbc,
  costoDeLoVendido,
  finesDeDiaLima,
  indicadoresRotacion,
  inventarioPromedio,
  valorAlInstante,
  type ClaseAbc,
  type IndicadoresRotacion,
  type MovimientoSaldo,
} from "./rotacion";

const CERO = monto("0");

// ═════════════════════════════════════════════════ Filtros comunes

/** Canal de la venta (11.1): caja (POS), chat (WhatsApp, Instagram, Facebook, teléfono) o web. */
export const CANALES_ANALISIS = ["todos", "caja", "chat", "web"] as const;
export type CanalAnalisis = (typeof CANALES_ANALISIS)[number];

const esquemaFiltrosBase = z.object({
  /** Fechas de calendario de Lima, ambas incluidas; por defecto, los últimos 90 días (R4). */
  desde: fecha,
  hasta: fecha,
  localId: idOpcional,
  canal: z.enum(CANALES_ANALISIS).catch("todos"),
  categoriaId: idOpcional,
  marcaId: idOpcional,
});

export const AGRUPACIONES_ROTACION = ["producto", "sku", "categoria", "marca", "tienda"] as const;
export type AgrupacionRotacion = (typeof AGRUPACIONES_ROTACION)[number];

export const esquemaFiltrosRotacion = esquemaFiltrosBase.extend({
  agrupar: z.enum(AGRUPACIONES_ROTACION).catch("producto"),
});
export type FiltrosRotacion = Partial<z.input<typeof esquemaFiltrosRotacion>>;

export const NIVELES_ABC = ["producto", "sku"] as const;
export const esquemaFiltrosAbc = esquemaFiltrosBase.extend({
  /** Por defecto, producto: se compra por modelo (R2). */
  nivel: z.enum(NIVELES_ABC).catch("producto"),
});
export type FiltrosAbc = Partial<z.input<typeof esquemaFiltrosAbc>>;

/** Opciones de los filtros: tiendas del alcance, categorías y marcas. */
export interface OpcionesFiltro {
  locales: { id: string; codigo: string }[];
  categorias: { id: string; nombre: string }[];
  marcas: { id: string; nombre: string }[];
}

async function opcionesFiltro(
  alcance: Alcance,
  codigos: Map<string, string>,
  categorias: Map<string, string>,
): Promise<OpcionesFiltro> {
  const marcas = await obtenerDb()
    .select({ id: marca.id, nombre: marca.nombre })
    .from(marca)
    .orderBy(asc(marca.nombre));
  return {
    locales: [...codigos]
      .filter(([id]) => alcance === "todos" || alcance.includes(id))
      .map(([id, codigo]) => ({ id, codigo }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo)),
    categorias: [...categorias]
      .map(([id, nombre]) => ({ id, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre)),
    marcas,
  };
}

/** La categoría elegida con sus hijas: «Fútbol» incluye «Fútbol > Camisetas». */
async function categoriasDelFiltro(categoriaId: string | null): Promise<string[] | null> {
  if (!categoriaId) return null;
  const hijas = await obtenerDb()
    .select({ id: categoria.id })
    .from(categoria)
    .where(eq(categoria.padreId, categoriaId));
  return [categoriaId, ...hijas.map((h) => h.id)];
}

/** Condiciones sobre el producto (categoría y marca), para las consultas que lo unen. */
function filtroProducto(categorias: string[] | null, marcaId: string | null): SQL[] {
  const c: SQL[] = [];
  if (categorias) c.push(inArray(producto.categoriaId, categorias));
  if (marcaId) c.push(eq(producto.marcaId, marcaId));
  return c;
}

/** Venta que nació de un pedido web (se paga en la ola 5 y queda enlazada en `pedido_web`). */
const esVentaWeb = sql`exists (select 1 from ${pedidoWeb} where ${pedidoWeb.ventaId} = ${venta.id})`;

function filtroCanal(canal: CanalAnalisis): SQL | undefined {
  switch (canal) {
    case "todos":
      return undefined;
    case "web":
      return esVentaWeb;
    case "chat":
      return and(inArray(venta.canal, [...CANALES_MENSAJE]), not(esVentaWeb));
    case "caja":
      return and(eq(venta.canal, "tienda"), not(esVentaWeb));
  }
}

// ═════════════════════════════════════════════════ Lecturas

interface LineaVendida {
  skuId: string;
  /** Local del almacén de donde salió (o al que volvió, en la devolución). */
  localId: string;
  /** Negativa en las devoluciones. */
  cantidad: number;
  costoUnitario: string;
  /** Sin IGV; negativa en las devoluciones. */
  base: string;
}

/**
 * Líneas de producto vendidas (no anuladas) y devueltas en el periodo, en la tienda del almacén
 * (11.1: un pedido que sale de TDA1 es de TDA1) y del canal de la venta original.
 */
async function lineasVendidas(
  p: Periodo,
  locales: Alcance,
  canal: CanalAnalisis,
  deProducto: SQL[],
): Promise<LineaVendida[]> {
  if (locales !== "todos" && locales.length === 0) return [];
  const db = obtenerDb();
  const comunes: SQL[] = [eq(ventaLinea.tipo, "producto"), ...deProducto];
  const porCanal = filtroCanal(canal);
  if (porCanal) comunes.push(porCanal);
  if (locales !== "todos") comunes.push(inArray(almacen.localId, [...locales]));

  const [ventas, notas] = await Promise.all([
    db
      .select({
        skuId: ventaLinea.skuId,
        localId: almacen.localId,
        cantidad: ventaLinea.cantidad,
        costoUnitario: ventaLinea.costoUnitario,
        base: ventaLinea.baseImponible,
      })
      .from(ventaLinea)
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .innerJoin(almacen, eq(almacen.id, venta.almacenId))
      .innerJoin(sku, eq(sku.id, ventaLinea.skuId))
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .where(
        and(
          eq(venta.estado, "completada"),
          gte(venta.fecha, p.inicio),
          lt(venta.fecha, p.fin),
          ...comunes,
        ),
      ),
    db
      .select({
        skuId: ventaLinea.skuId,
        localId: almacen.localId,
        cantidad: devolucionLinea.cantidad,
        costoUnitario: devolucionLinea.costoUnitario,
        base: devolucionLinea.baseImponible,
      })
      .from(devolucionLinea)
      .innerJoin(devolucion, eq(devolucion.id, devolucionLinea.devolucionId))
      .innerJoin(almacen, eq(almacen.id, devolucion.almacenId))
      .innerJoin(ventaLinea, eq(ventaLinea.id, devolucionLinea.ventaLineaId))
      .innerJoin(venta, eq(venta.id, ventaLinea.ventaId))
      .innerJoin(sku, eq(sku.id, ventaLinea.skuId))
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .where(and(gte(devolucion.fecha, p.inicio), lt(devolucion.fecha, p.fin), ...comunes)),
  ]);
  const lineas: LineaVendida[] = [];
  for (const v of ventas) {
    if (v.skuId && v.localId) lineas.push({ ...v, skuId: v.skuId, localId: v.localId });
  }
  for (const n of notas) {
    if (n.skuId && n.localId)
      lineas.push({
        skuId: n.skuId,
        localId: n.localId,
        cantidad: -n.cantidad,
        costoUnitario: n.costoUnitario,
        base: aTexto(restar(CERO, monto(n.base))),
      });
  }
  return lineas;
}

interface SaldosEnPeriodo {
  skuId: string;
  almacenId: string;
  localId: string;
  /** El último movimiento antes del periodo y los del periodo, en el orden del kardex. */
  movimientos: MovimientoSaldo[];
}

/**
 * Para cada SKU y almacén normal de los locales, lo necesario para el valor a costo de cada día
 * (11.1): el último saldo antes del periodo y los movimientos dentro. El tránsito no cuenta.
 */
async function saldosDelPeriodo(
  p: Periodo,
  locales: Alcance,
  deProducto: SQL[],
): Promise<SaldosEnPeriodo[]> {
  if (locales !== "todos" && locales.length === 0) return [];
  const db = obtenerDb();
  const comunes: SQL[] = [eq(almacen.tipo, "normal"), ...deProducto];
  if (locales !== "todos") comunes.push(inArray(almacen.localId, [...locales]));
  const columnas = {
    id: movimientoKardex.id,
    skuId: movimientoKardex.skuId,
    almacenId: movimientoKardex.almacenId,
    localId: almacen.localId,
    fecha: movimientoKardex.fecha,
    saldoCantidad: movimientoKardex.saldoCantidad,
    saldoCostoPromedio: movimientoKardex.saldoCostoPromedio,
  };
  const [antes, dentro] = await Promise.all([
    db
      .selectDistinctOn([movimientoKardex.almacenId, movimientoKardex.skuId], columnas)
      .from(movimientoKardex)
      .innerJoin(almacen, eq(almacen.id, movimientoKardex.almacenId))
      .innerJoin(sku, eq(sku.id, movimientoKardex.skuId))
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .where(and(lt(movimientoKardex.fecha, p.inicio), ...comunes))
      .orderBy(
        movimientoKardex.almacenId,
        movimientoKardex.skuId,
        desc(movimientoKardex.fecha),
        desc(movimientoKardex.id),
      ),
    db
      .select(columnas)
      .from(movimientoKardex)
      .innerJoin(almacen, eq(almacen.id, movimientoKardex.almacenId))
      .innerJoin(sku, eq(sku.id, movimientoKardex.skuId))
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .where(
        and(gte(movimientoKardex.fecha, p.inicio), lt(movimientoKardex.fecha, p.fin), ...comunes),
      )
      .orderBy(asc(movimientoKardex.fecha), asc(movimientoKardex.id)),
  ]);
  const pares = new Map<string, SaldosEnPeriodo>();
  for (const m of [...antes, ...dentro]) {
    if (!m.localId) continue;
    const clave = `${m.almacenId}:${m.skuId}`;
    const par = pares.get(clave) ?? {
      skuId: m.skuId,
      almacenId: m.almacenId,
      localId: m.localId,
      movimientos: [],
    };
    par.movimientos.push({
      fecha: m.fecha,
      saldoCantidad: m.saldoCantidad,
      saldoCostoPromedio: m.saldoCostoPromedio,
    });
    pares.set(clave, par);
  }
  return [...pares.values()];
}

// ═════════════════════════════════════════════════ Rotación, cobertura y GMROI

export interface FilaRotacion extends IndicadoresRotacion {
  clave: string;
  nombre: string;
  /** En la agrupación por SKU: producto, talla y color. */
  detalle: string | null;
  /** Unidades vendidas, netas de devoluciones. */
  unidades: number;
  /** Sin IGV. */
  ventaNeta: string;
  costoVendido: string;
  inventarioPromedio: string;
  /** Valor a costo al cierre del último día del periodo. */
  valorCierre: string;
}

export interface ReporteRotacion extends OpcionesFiltro {
  desde: string;
  hasta: string;
  dias: number;
  agrupar: AgrupacionRotacion;
  canal: CanalAnalisis;
  localId: string | null;
  categoriaId: string | null;
  marcaId: string | null;
  total: FilaRotacion;
  /** De mayor a menor inventario promedio: dónde está el dinero. */
  filas: FilaRotacion[];
}

interface Acumulado {
  unidades: number;
  lineas: { cantidad: number; costoUnitario: string }[];
  ventaNeta: Monto;
  /** Valor a costo al cierre de cada día. */
  diarios: Monto[];
}

/**
 * Rotación, cobertura y GMROI por SKU, producto, categoría, marca o tienda (RT-01 a RT-09,
 * GM-01 y GM-02). Muestra costos: solo con `reportes.margen` (R6).
 */
export async function reporteRotacion(
  actor: Actor,
  entrada: FiltrosRotacion,
  ahora: Date = new Date(),
): Promise<ReporteRotacion> {
  exigir(actor, ["reportes.margen"], ahora);
  const filtros = esquemaFiltrosRotacion.parse(entrada);
  const alcance = alcanceDe(actor, ["reportes.margen"], ahora);
  const consultados = localesConsultados(alcance, filtros.localId);
  const { actual } = periodos(filtros.desde, filtros.hasta, ahora, 90);
  const fines = finesDeDiaLima(actual.inicio, actual.fin);
  const deProducto = filtroProducto(
    await categoriasDelFiltro(filtros.categoriaId),
    filtros.marcaId,
  );

  const [saldos, lineas, categorias, codigos] = await Promise.all([
    saldosDelPeriodo(actual, consultados, deProducto),
    lineasVendidas(actual, consultados, filtros.canal, deProducto),
    nombresDeCategorias(),
    codigosDeLocales(),
  ]);
  const datos = await datosDeSkus([
    ...new Set([...saldos.map((s) => s.skuId), ...lineas.map((l) => l.skuId)]),
  ]);

  const grupoDe = (skuId: string, localId: string): { clave: string; nombre: string } | null => {
    const d = datos.get(skuId);
    if (!d) return null;
    switch (filtros.agrupar) {
      case "sku":
        return { clave: skuId, nombre: d.codigoSku };
      case "producto":
        return { clave: d.productoId, nombre: d.producto };
      case "categoria":
        return { clave: d.categoriaId, nombre: categorias.get(d.categoriaId) ?? "—" };
      case "marca":
        return { clave: d.marca ?? "", nombre: d.marca ?? "Sin marca" };
      case "tienda":
        return { clave: localId, nombre: codigos.get(localId) ?? "—" };
    }
  };

  const nuevo = (): Acumulado => ({
    unidades: 0,
    lineas: [],
    ventaNeta: CERO,
    diarios: fines.map(() => CERO),
  });
  const grupos = new Map<string, Acumulado & { nombre: string; skuId: string }>();
  const total = nuevo();
  const acumuladoDe = (skuId: string, localId: string) => {
    const g = grupoDe(skuId, localId);
    if (!g) return null;
    const a = grupos.get(g.clave) ?? { ...nuevo(), nombre: g.nombre, skuId };
    grupos.set(g.clave, a);
    return a;
  };

  for (const s of saldos) {
    const valores = fines.map((fin) => monto(valorAlInstante(s.movimientos, fin)));
    if (valores.every((v) => comparar(v, CERO) === 0)) continue;
    const a = acumuladoDe(s.skuId, s.localId);
    if (!a) continue;
    valores.forEach((v, i) => {
      a.diarios[i] = sumar(a.diarios[i] ?? CERO, v);
      total.diarios[i] = sumar(total.diarios[i] ?? CERO, v);
    });
  }
  for (const l of lineas) {
    const a = acumuladoDe(l.skuId, l.localId);
    if (!a) continue;
    for (const x of [a, total]) {
      x.unidades += l.cantidad;
      x.lineas.push({ cantidad: l.cantidad, costoUnitario: l.costoUnitario });
      x.ventaNeta = sumar(x.ventaNeta, monto(l.base));
    }
  }

  const fila = (clave: string, nombre: string, detalle: string | null, a: Acumulado) => {
    const ip = inventarioPromedio(a.diarios.map((v) => aTexto(v)));
    const costoVendido = costoDeLoVendido(a.lineas);
    const ventaNeta = aTexto(redondear(a.ventaNeta));
    const valorCierre = aTexto(a.diarios.at(-1) ?? CERO);
    return {
      clave,
      nombre,
      detalle,
      unidades: a.unidades,
      ventaNeta,
      costoVendido,
      inventarioPromedio: ip,
      valorCierre,
      ...indicadoresRotacion({
        inventarioPromedio: ip,
        costoVendido,
        ventaNeta,
        valorCierre,
        dias: fines.length,
      }),
    };
  };
  const detalleDe = (skuId: string) => {
    const d = datos.get(skuId);
    return d ? [d.producto, d.talla, d.color].filter(Boolean).join(" · ") : null;
  };
  const filas = [...grupos]
    .map(([clave, a]) =>
      fila(clave, a.nombre, filtros.agrupar === "sku" ? detalleDe(a.skuId) : null, a),
    )
    .sort(
      (a, b) =>
        comparar(monto(b.inventarioPromedio), monto(a.inventarioPromedio)) ||
        comparar(monto(b.costoVendido), monto(a.costoVendido)) ||
        a.nombre.localeCompare(b.nombre),
    );

  return {
    desde: actual.desde,
    hasta: actual.hasta,
    dias: fines.length,
    agrupar: filtros.agrupar,
    canal: filtros.canal,
    localId: filtros.localId,
    categoriaId: filtros.categoriaId,
    marcaId: filtros.marcaId,
    total: fila("total", "Total", null, total),
    filas,
    ...(await opcionesFiltro(alcance, codigos, categorias)),
  };
}

// ═════════════════════════════════════════════════ ABC

export interface FilaAbc {
  clave: string;
  codigo: string;
  nombre: string;
  /** En el nivel SKU: producto, talla y color. */
  detalle: string | null;
  categoria: string;
  marca: string | null;
  unidades: number;
  /** Sin IGV. */
  ventaNeta: string;
  clase: ClaseAbc;
  acumuladoAntes: string | null;
  participacion: string | null;
  /** Existencia de hoy en las tiendas elegidas; nula sin `reportes.stock`. */
  existencia: number | null;
}

export interface ResumenClaseAbc {
  clase: ClaseAbc;
  items: number;
  ventaNeta: string;
  participacion: string | null;
}

export interface ReporteAbc extends OpcionesFiltro {
  desde: string;
  hasta: string;
  nivel: (typeof NIVELES_ABC)[number];
  canal: CanalAnalisis;
  localId: string | null;
  categoriaId: string | null;
  marcaId: string | null;
  ventaTotal: string;
  resumen: ResumenClaseAbc[];
  /** A, B y C de mayor a menor venta; después «Sin ventas» (R3). */
  filas: FilaAbc[];
}

/**
 * ABC por venta neta sin IGV, por producto o SKU (ABC-01 a ABC-05). Sin costos: con
 * `reportes.ventas` (R6), también la encargada de su tienda.
 */
export async function reporteAbc(
  actor: Actor,
  entrada: FiltrosAbc,
  ahora: Date = new Date(),
): Promise<ReporteAbc> {
  exigir(actor, ["reportes.ventas"], ahora);
  const filtros = esquemaFiltrosAbc.parse(entrada);
  const alcance = alcanceDe(actor, ["reportes.ventas"], ahora);
  const consultados = localesConsultados(alcance, filtros.localId);
  const conStock = puedeEnAlgunLocal(actor, "reportes.stock", ahora);
  const { actual } = periodos(filtros.desde, filtros.hasta, ahora, 90);
  const categoriasFiltro = await categoriasDelFiltro(filtros.categoriaId);

  const [lineas, saldos, categorias, codigos] = await Promise.all([
    lineasVendidas(
      actual,
      consultados,
      filtros.canal,
      filtroProducto(categoriasFiltro, filtros.marcaId),
    ),
    saldosActuales(consultados),
    nombresDeCategorias(),
    codigosDeLocales(),
  ]);
  const existenciaPorSku = new Map<string, number>();
  for (const s of saldos) {
    if (s.cantidad > 0)
      existenciaPorSku.set(s.skuId, (existenciaPorSku.get(s.skuId) ?? 0) + s.cantidad);
  }
  const datos = await datosDeSkus([
    ...new Set([...lineas.map((l) => l.skuId), ...existenciaPorSku.keys()]),
  ]);
  const codigosProducto = new Map(
    (
      await (async () => {
        const ids = [...new Set([...datos.values()].map((d) => d.productoId))];
        return ids.length
          ? obtenerDb()
              .select({ id: producto.id, codigo: producto.codigo, marcaId: producto.marcaId })
              .from(producto)
              .where(inArray(producto.id, ids))
          : [];
      })()
    ).map((p) => [p.id, p]),
  );
  // El stock se filtra aquí por categoría y marca (las ventas ya vienen filtradas).
  const pasaFiltro = (skuId: string) => {
    const d = datos.get(skuId);
    if (!d) return false;
    if (categoriasFiltro && !categoriasFiltro.includes(d.categoriaId)) return false;
    if (filtros.marcaId && codigosProducto.get(d.productoId)?.marcaId !== filtros.marcaId)
      return false;
    return true;
  };

  interface Item {
    clave: string;
    codigo: string;
    nombre: string;
    detalle: string | null;
    categoria: string;
    marca: string | null;
    unidades: number;
    venta: Monto;
    existencia: number;
  }
  const items = new Map<string, Item>();
  const itemDe = (skuId: string): Item | null => {
    const d = datos.get(skuId);
    if (!d) return null;
    const porSku = filtros.nivel === "sku";
    const clave = porSku ? skuId : d.productoId;
    const existente = items.get(clave);
    if (existente) return existente;
    const nuevo: Item = {
      clave,
      codigo: porSku ? d.codigoSku : (codigosProducto.get(d.productoId)?.codigo ?? d.producto),
      nombre: porSku ? d.codigoSku : d.producto,
      detalle: porSku ? [d.producto, d.talla, d.color].filter(Boolean).join(" · ") : null,
      categoria: categorias.get(d.categoriaId) ?? "—",
      marca: d.marca,
      unidades: 0,
      venta: CERO,
      existencia: 0,
    };
    items.set(clave, nuevo);
    return nuevo;
  };
  for (const l of lineas) {
    const i = itemDe(l.skuId);
    if (!i) continue;
    i.unidades += l.cantidad;
    i.venta = sumar(i.venta, monto(l.base));
  }
  for (const [skuId, existencia] of existenciaPorSku) {
    if (!pasaFiltro(skuId)) continue;
    const i = itemDe(skuId);
    if (i) i.existencia += existencia;
  }
  // «Sin ventas» solo si tiene stock (ABC-04); sin venta ni stock, no hay nada que mirar.
  const candidatos = [...items.values()].filter(
    (i) => comparar(i.venta, CERO) > 0 || i.existencia > 0,
  );
  const clasificados = clasificarAbc(
    candidatos.map((i) => ({ clave: i.clave, codigo: i.codigo, ventaNeta: aTexto(i.venta) })),
  );
  const porClave = new Map(candidatos.map((i) => [i.clave, i]));
  const filas: FilaAbc[] = clasificados.flatMap((c) => {
    const i = porClave.get(c.clave);
    if (!i) return [];
    return [
      {
        clave: i.clave,
        codigo: i.codigo,
        nombre: i.nombre,
        detalle: i.detalle,
        categoria: i.categoria,
        marca: i.marca,
        unidades: i.unidades,
        ventaNeta: c.ventaNeta,
        clase: c.clase,
        acumuladoAntes: c.acumuladoAntes,
        participacion: c.participacion,
        existencia: conStock ? i.existencia : null,
      },
    ];
  });

  const conVenta = filas.filter((f) => f.clase !== "sin_ventas");
  const ventaTotal = sumar(CERO, ...conVenta.map((f) => monto(f.ventaNeta)));
  const resumen: ResumenClaseAbc[] = (["A", "B", "C", "sin_ventas"] as const).map((clase) => {
    const deClase = filas.filter((f) => f.clase === clase);
    const venta = sumar(CERO, ...deClase.map((f) => monto(f.ventaNeta)));
    return {
      clase,
      items: deClase.length,
      ventaNeta: clase === "sin_ventas" ? "0.00" : aTexto(venta),
      participacion:
        clase === "sin_ventas" || comparar(ventaTotal, CERO) === 0
          ? null
          : aTexto(multiplicar(dividir(venta, ventaTotal), monto("100")), 1),
    };
  });

  return {
    desde: actual.desde,
    hasta: actual.hasta,
    nivel: filtros.nivel,
    canal: filtros.canal,
    localId: filtros.localId,
    categoriaId: filtros.categoriaId,
    marcaId: filtros.marcaId,
    ventaTotal: aTexto(ventaTotal),
    resumen,
    filas,
    ...(await opcionesFiltro(alcance, codigos, categorias)),
  };
}
