// Stock mínimo y reposición: lectura y guardado (docs/modulos/inventario.md, sección 16; entrega
// 6.1a). Las reglas viven en `stock-minimo.ts`; aquí se juntan los datos y se guardan los mínimos.
// Reservas y compras se leen con funciones públicas de esos módulos, sin tocar sus tablas.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  color,
  local,
  movimientoKardex,
  existencia,
  producto,
  sku,
  stockMinimo,
  talla,
  transferencia,
  transferenciaLinea,
} from "@aspire/db/schema";
import { and, asc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  puedeEnAlgunLocal,
  type Accion,
  type Actor,
} from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import type { Tx } from "../catalogo/productos";
import { pendienteDeRecibirPorAlmacenSku, ultimaCompraRecibidaPorSku } from "../compras/reposicion";
import { ErrorDeNegocio, esErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { disponibleDeSku } from "../pedidos/reglas";
import { reservasEnEstadoActiva } from "../pedidos/reservas";
import {
  DIAS_VENTAS_SIN_MINIMO,
  evaluarMinimo,
  skusSinMinimoConVentas,
  sugerirReposicion,
  validarAlmacenParaMinimo,
  validarMinimoMaximo,
  type AlmacenReposicion,
  type EstadoMinimo,
  type SkuReposicion,
  type SugerenciaReposicion,
} from "./stock-minimo";
import {
  leerStockMinimoExcel,
  MAX_FILAS_STOCK_MINIMO_EXCEL,
  type FilaPlantillaStockMinimo,
  type StockMinimoExcel,
} from "./stock-minimo-excel";

type Alcance = "todos" | readonly string[];

/** Locales en que el actor puede la acción; si no puede en ninguno, `ErrorNoAutorizado`. */
function exigirAlcance(actor: Actor, accion: Accion, ahora: Date): Alcance {
  autorizarEntrada(actor, accion, ahora);
  const alcance = localesPermitidos(actor, accion, ahora);
  if (alcance !== "todos" && alcance.length === 0) throw new ErrorNoAutorizado(accion, "rol");
  return alcance;
}

/** Rechaza al usuario inactivo o vencido con su motivo (y al rol sin la acción). */
function autorizarEntrada(actor: Actor, accion: Accion, ahora: Date): void {
  if (localesPermitidos(actor, accion, ahora) === "todos") return;
  // Con alcance local, `autorizar` pide el local: se valida con el primero que tenga.
  autorizar(actor, accion, { ahora, localId: actor.locales[0] ?? "" });
}

function enAlcance(alcance: Alcance, localId: string | null): boolean {
  return alcance === "todos" || (localId !== null && alcance.includes(localId));
}

const descripcionSku = (s: { producto: string; talla: string | null; color: string | null }) =>
  [s.producto, s.talla, s.color].filter((t) => t !== null).join(" · ");

// ── Datos de reposición ─────────────────────────────────────────────────────

interface AlmacenNormal {
  id: string;
  nombre: string;
  localId: string;
  localCodigo: string;
  esCentral: boolean;
}

/** Almacenes normales activos (nunca el de tránsito): el central primero, luego por código. */
async function almacenesNormales(tx: Tx): Promise<AlmacenNormal[]> {
  const filas = await tx
    .select({
      id: almacen.id,
      nombre: almacen.nombre,
      localId: local.id,
      localCodigo: local.codigo,
      tipoLocal: local.tipo,
    })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(and(eq(almacen.activo, true), eq(almacen.tipo, "normal")))
    .orderBy(sql`${local.tipo} <> 'almacen'`, asc(local.codigo), asc(almacen.nombre));
  return filas.map(({ tipoLocal, ...f }) => ({ ...f, esCentral: tipoLocal === "almacen" }));
}

interface DatoAlmacenSku {
  existencia: number;
  reservado: number;
  disponible: number;
  enCamino: number;
  minimo: number | null;
  maximo: number | null;
}

interface SkuConDatos {
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  activo: boolean;
}

interface DatosReposicion {
  almacenes: AlmacenNormal[];
  skus: SkuConDatos[];
  /** Clave `almacenId:skuId`. */
  datos: Map<string, DatoAlmacenSku>;
  ultimaCompra: Awaited<ReturnType<typeof ultimaCompraRecibidaPorSku>>;
}

/**
 * Junta lo que la regla necesita de los SKU indicados (o de todos los que tienen algún mínimo):
 * disponible (kardex − reservas que no vencieron), en camino (transferencias enviadas y saldo de
 * órdenes emitidas o parciales), mínimos y última compra recibida.
 */
async function cargarDatosReposicion(
  tx: Tx,
  ahora: Date,
  soloSkus?: readonly string[],
): Promise<DatosReposicion> {
  const almacenes = await almacenesNormales(tx);
  const ids = new Set(almacenes.map((a) => a.id));
  const minimos = await tx
    .select({
      almacenId: stockMinimo.almacenId,
      skuId: stockMinimo.skuId,
      minimo: stockMinimo.minimo,
      maximo: stockMinimo.maximo,
    })
    .from(stockMinimo)
    .where(soloSkus ? inArray(stockMinimo.skuId, [...soloSkus]) : undefined);
  const skuIds = soloSkus ? [...new Set(soloSkus)] : [...new Set(minimos.map((m) => m.skuId))];
  if (skuIds.length === 0) {
    return { almacenes, skus: [], datos: new Map(), ultimaCompra: new Map() };
  }

  // En serie: una transacción usa una sola conexión.
  const skus = await tx
    .select({
      skuId: sku.id,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      talla: talla.nombre,
      color: color.nombre,
      activo: sku.activo,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(inArray(sku.id, skuIds))
    .orderBy(asc(producto.nombre), asc(talla.orden), asc(color.nombre), asc(sku.codigoSku));
  const existencias = await tx
    .select({
      almacenId: existencia.almacenId,
      skuId: existencia.skuId,
      cantidad: existencia.cantidad,
    })
    .from(existencia)
    .where(inArray(existencia.skuId, skuIds));
  const reservas = await reservasEnEstadoActiva(tx, skuIds);
  const transferidas = await tx
    .select({
      almacenId: transferencia.almacenDestinoId,
      skuId: transferenciaLinea.skuId,
      cantidad: sql<number>`sum(${transferenciaLinea.cantidadEnviada})::int`,
    })
    .from(transferenciaLinea)
    .innerJoin(transferencia, eq(transferencia.id, transferenciaLinea.transferenciaId))
    .where(and(eq(transferencia.estado, "enviada"), inArray(transferenciaLinea.skuId, skuIds)))
    .groupBy(transferencia.almacenDestinoId, transferenciaLinea.skuId);
  const pedidas = await pendienteDeRecibirPorAlmacenSku(tx, skuIds);
  const ultimaCompra = await ultimaCompraRecibidaPorSku(tx, skuIds);

  const datos = new Map<string, DatoAlmacenSku>();
  const dato = (almacenId: string, skuId: string): DatoAlmacenSku | null => {
    if (!ids.has(almacenId)) return null;
    const clave = `${almacenId}:${skuId}`;
    let d = datos.get(clave);
    if (!d) {
      d = { existencia: 0, reservado: 0, disponible: 0, enCamino: 0, minimo: null, maximo: null };
      datos.set(clave, d);
    }
    return d;
  };
  for (const e of existencias) {
    const d = dato(e.almacenId, e.skuId);
    if (d) d.existencia = e.cantidad;
  }
  const reservasPorClave = new Map<string, typeof reservas>();
  for (const r of reservas) {
    const clave = `${r.almacenId}:${r.skuId}`;
    reservasPorClave.set(clave, [...(reservasPorClave.get(clave) ?? []), r]);
  }
  for (const t of transferidas) {
    const d = dato(t.almacenId, t.skuId);
    if (d) d.enCamino += t.cantidad;
  }
  for (const [clave, pendiente] of pedidas) {
    const [almacenId = "", skuId = ""] = clave.split(":");
    const d = dato(almacenId, skuId);
    if (d) d.enCamino += pendiente;
  }
  for (const m of minimos) {
    const d = dato(m.almacenId, m.skuId);
    if (d) {
      d.minimo = m.minimo;
      d.maximo = m.maximo;
    }
  }
  for (const a of almacenes) {
    for (const s of skuIds) {
      const d = dato(a.id, s);
      if (!d) continue;
      const suyas = reservasPorClave.get(`${a.id}:${s}`) ?? [];
      d.disponible = disponibleDeSku(d.existencia, suyas, ahora);
      d.reservado = d.existencia - d.disponible;
    }
  }
  return { almacenes, skus, datos, ultimaCompra };
}

function paraLaRegla(d: DatosReposicion): SkuReposicion[] {
  return d.skus.map((s) => {
    const compra = d.ultimaCompra.get(s.skuId);
    return {
      skuId: s.skuId,
      activo: s.activo,
      ultimaCompra: compra ? { proveedorId: compra.proveedorId, costo: compra.costo } : null,
      almacenes: d.almacenes.map((a): AlmacenReposicion => {
        const x = d.datos.get(`${a.id}:${s.skuId}`);
        return {
          almacenId: a.id,
          nombre: a.nombre,
          esCentral: a.esCentral,
          minimo: x?.minimo ?? null,
          maximo: x?.maximo ?? null,
          disponible: x?.disponible ?? 0,
          enCamino: x?.enCamino ?? 0,
        };
      }),
    };
  });
}

// ── Reposición (16.5) ───────────────────────────────────────────────────────

export const esquemaFiltrosReposicion = z.object({
  almacenId: z.uuid().nullable().catch(null),
});
export type FiltrosReposicion = z.infer<typeof esquemaFiltrosReposicion>;

export interface FilaReposicion extends EstadoMinimo {
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  almacenId: string;
  almacen: string;
  /** Código del local del almacén. */
  local: string;
  existencia: number;
  reservado: number;
  disponible: number;
  enCamino: number;
  minimo: number;
  maximo: number | null;
}

export interface VistaReposicion {
  /** SKU bajo mínimo por almacén, del más necesitado al menos. */
  filas: FilaReposicion[];
  /** Sugerencia de 16.3. Sin `costos.ver`, el costo de referencia va en `null`. */
  sugerencia: SugerenciaReposicion;
  /** Razón social por proveedor de la sugerencia. */
  proveedores: Record<string, string>;
  conCostos: boolean;
  almacenes: { id: string; nombre: string; local: string; esCentral: boolean }[];
}

/**
 * Pantalla «Reposición» (sección 16.5): qué está bajo mínimo y qué transferir o comprar. Se
 * calcula al momento; no se guarda. La encargada ve solo los almacenes de su tienda (y lo que se
 * sugiere para ellos). Lo autoriza `reportes.stock`.
 */
export async function consultarReposicion(
  actor: Actor,
  entrada: Partial<FiltrosReposicion> = {},
  ahora: Date = new Date(),
): Promise<VistaReposicion> {
  const alcance = exigirAlcance(actor, "reportes.stock", ahora);
  const filtros = esquemaFiltrosReposicion.parse({ almacenId: entrada.almacenId ?? null });
  const conCostos = puedeEnAlgunLocal(actor, "costos.ver", ahora);

  const datos = await obtenerDb().transaction((tx) => cargarDatosReposicion(tx, ahora), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });
  const visibles = datos.almacenes.filter(
    (a) => enAlcance(alcance, a.localId) && (!filtros.almacenId || a.id === filtros.almacenId),
  );
  if (filtros.almacenId && visibles.length === 0) {
    if (datos.almacenes.some((a) => a.id === filtros.almacenId)) {
      throw new ErrorNoAutorizado("reportes.stock", "local");
    }
    throw new ErrorDeNegocio("ALMACEN_NO_EXISTE", "El almacén no existe o no lleva mínimos.");
  }
  const destinos = new Set(visibles.map((a) => a.id));

  const filas: FilaReposicion[] = [];
  for (const s of datos.skus) {
    for (const a of visibles) {
      const d = datos.datos.get(`${a.id}:${s.skuId}`);
      if (!d || d.minimo === null) continue;
      const estado = evaluarMinimo({ ...d, activo: s.activo });
      if (!estado?.bajoMinimo) continue;
      filas.push({
        ...s,
        ...d,
        ...estado,
        minimo: d.minimo,
        almacenId: a.id,
        almacen: a.nombre,
        local: a.localCodigo,
      });
    }
  }
  // Del más necesitado al menos: menor cobertura y mayor faltante (16.3, punto 1).
  filas.sort(
    (x, y) =>
      x.disponible * y.minimo - y.disponible * x.minimo ||
      y.faltante - x.faltante ||
      x.local.localeCompare(y.local, "es") ||
      x.producto.localeCompare(y.producto, "es"),
  );

  const completa = sugerirReposicion(paraLaRegla(datos));
  const sugerencia: SugerenciaReposicion = {
    transferencias: completa.transferencias.filter((t) => destinos.has(t.destinoAlmacenId)),
    compras: completa.compras.flatMap((c) => {
      const lineas = c.lineas
        .filter((l) => destinos.has(l.almacenDestinoId))
        .map((l) => (conCostos ? l : { ...l, costoReferencia: null }));
      return lineas.length > 0 ? [{ ...c, lineas }] : [];
    }),
  };
  const proveedores: Record<string, string> = {};
  for (const compra of datos.ultimaCompra.values()) {
    proveedores[compra.proveedorId] = compra.proveedor;
  }
  return {
    filas,
    sugerencia,
    proveedores,
    conCostos,
    almacenes: datos.almacenes
      .filter((a) => enAlcance(alcance, a.localId))
      .map((a) => ({ id: a.id, nombre: a.nombre, local: a.localCodigo, esCentral: a.esCentral })),
  };
}

export interface FilaSinMinimoConVentas {
  skuId: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  almacenId: string;
  almacen: string;
  local: string;
  /** Unidades vendidas en los últimos 90 días (netas de anulaciones). */
  unidades: number;
}

/**
 * Filtro «Sin mínimo con ventas» (16.5): SKU activos que vendieron en los últimos 90 días en un
 * almacén donde no tienen mínimo. Las ventas salen del kardex (salidas de venta y sus reingresos
 * por anulación). Lo autoriza `reportes.stock`.
 */
export async function listarSinMinimoConVentas(
  actor: Actor,
  entrada: Partial<FiltrosReposicion> = {},
  ahora: Date = new Date(),
): Promise<FilaSinMinimoConVentas[]> {
  const alcance = exigirAlcance(actor, "reportes.stock", ahora);
  const filtros = esquemaFiltrosReposicion.parse({ almacenId: entrada.almacenId ?? null });
  const desde = new Date(ahora.getTime() - DIAS_VENTAS_SIN_MINIMO * 24 * 60 * 60 * 1000);
  const db = obtenerDb();
  const almacenes = (
    await db.transaction((tx) => almacenesNormales(tx), { accessMode: "read only" })
  ).filter(
    (a) => enAlcance(alcance, a.localId) && (!filtros.almacenId || a.id === filtros.almacenId),
  );
  if (almacenes.length === 0) return [];
  const porId = new Map(almacenes.map((a) => [a.id, a]));

  const ventas = await db
    .select({
      almacenId: movimientoKardex.almacenId,
      skuId: movimientoKardex.skuId,
      unidades: sql<number>`(-sum(${movimientoKardex.cantidad}))::int`,
    })
    .from(movimientoKardex)
    .innerJoin(sku, eq(sku.id, movimientoKardex.skuId))
    .where(
      and(
        isNotNull(movimientoKardex.ventaLineaId),
        gte(movimientoKardex.fecha, desde),
        inArray(movimientoKardex.almacenId, [...porId.keys()]),
        eq(sku.activo, true),
      ),
    )
    .groupBy(movimientoKardex.almacenId, movimientoKardex.skuId);
  const skuIds = [...new Set(ventas.map((v) => v.skuId))];
  if (skuIds.length === 0) return [];
  const conMinimo = await db
    .select({ skuId: stockMinimo.skuId, almacenId: stockMinimo.almacenId })
    .from(stockMinimo)
    .where(inArray(stockMinimo.skuId, skuIds));
  const sinMinimo = skusSinMinimoConVentas(ventas, conMinimo);
  if (sinMinimo.length === 0) return [];
  const info = new Map(
    (
      await db
        .select({
          skuId: sku.id,
          codigoSku: sku.codigoSku,
          producto: producto.nombre,
          talla: talla.nombre,
          color: color.nombre,
        })
        .from(sku)
        .innerJoin(producto, eq(producto.id, sku.productoId))
        .leftJoin(talla, eq(talla.id, sku.tallaId))
        .leftJoin(color, eq(color.id, sku.colorId))
        .where(inArray(sku.id, [...new Set(sinMinimo.map((v) => v.skuId))]))
    ).map((s) => [s.skuId, s]),
  );
  return sinMinimo
    .flatMap((v) => {
      const s = info.get(v.skuId);
      const a = porId.get(v.almacenId);
      if (!s || !a) return [];
      return [
        { ...s, almacenId: a.id, almacen: a.nombre, local: a.localCodigo, unidades: v.unidades },
      ];
    })
    .sort(
      (x, y) =>
        y.unidades - x.unidades ||
        x.local.localeCompare(y.local, "es") ||
        x.producto.localeCompare(y.producto, "es"),
    );
}

/**
 * La marca «bajo mínimo» de la pantalla «Stock» (16.5): pares almacén–SKU bajo su mínimo, para
 * quien ya ve el stock. Sin costos. Lo autoriza `stock.ver`.
 */
export async function marcasBajoMinimo(
  actor: Actor,
  skuIds: readonly string[],
  ahora: Date = new Date(),
): Promise<{ almacenId: string; skuId: string }[]> {
  autorizar(actor, "stock.ver", { ahora });
  const ids = [...new Set(z.array(z.uuid()).max(500).parse(skuIds))];
  if (ids.length === 0) return [];
  const datos = await obtenerDb().transaction((tx) => cargarDatosReposicion(tx, ahora, ids), {
    isolationLevel: "repeatable read",
    accessMode: "read only",
  });
  const activos = new Map(datos.skus.map((s) => [s.skuId, s.activo]));
  const marcas: { almacenId: string; skuId: string }[] = [];
  for (const [clave, d] of datos.datos) {
    const [almacenId = "", skuId = ""] = clave.split(":");
    const estado = evaluarMinimo({ ...d, activo: activos.get(skuId) ?? false });
    if (estado?.bajoMinimo) marcas.push({ almacenId, skuId });
  }
  return marcas;
}

// ── Mínimos de un producto (pantalla «Stock mínimo», 16.4) ──────────────────

export interface MinimosDeProducto {
  producto: { id: string; codigo: string; nombre: string };
  almacenes: { id: string; nombre: string; local: string; esCentral: boolean }[];
  skus: {
    skuId: string;
    codigoSku: string;
    talla: string | null;
    color: string | null;
    activo: boolean;
  }[];
  minimos: { skuId: string; almacenId: string; minimo: number; maximo: number | null }[];
}

/** La grilla tallas/colores × almacenes de un producto. Lo autoriza `stock_minimo.gestionar`. */
export async function minimosDeProducto(
  actor: Actor,
  productoId: string,
  ahora: Date = new Date(),
): Promise<MinimosDeProducto> {
  autorizar(actor, "stock_minimo.gestionar", { ahora });
  const id = z.uuid().parse(productoId);
  return obtenerDb().transaction(
    async (tx) => {
      const [p] = await tx
        .select({ id: producto.id, codigo: producto.codigo, nombre: producto.nombre })
        .from(producto)
        .where(eq(producto.id, id));
      if (!p) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "El producto no existe.");
      const skus = await tx
        .select({
          skuId: sku.id,
          codigoSku: sku.codigoSku,
          talla: talla.nombre,
          color: color.nombre,
          activo: sku.activo,
        })
        .from(sku)
        .leftJoin(talla, eq(talla.id, sku.tallaId))
        .leftJoin(color, eq(color.id, sku.colorId))
        .where(eq(sku.productoId, id))
        .orderBy(asc(talla.orden), asc(color.nombre), asc(sku.codigoSku));
      const almacenes = await almacenesNormales(tx);
      const minimos = skus.length
        ? await tx
            .select({
              skuId: stockMinimo.skuId,
              almacenId: stockMinimo.almacenId,
              minimo: stockMinimo.minimo,
              maximo: stockMinimo.maximo,
            })
            .from(stockMinimo)
            .where(
              inArray(
                stockMinimo.skuId,
                skus.map((s) => s.skuId),
              ),
            )
        : [];
      return {
        producto: p,
        almacenes: almacenes.map((a) => ({
          id: a.id,
          nombre: a.nombre,
          local: a.localCodigo,
          esCentral: a.esCentral,
        })),
        skus,
        minimos,
      };
    },
    { accessMode: "read only" },
  );
}

// ── Guardar (16.4) ──────────────────────────────────────────────────────────

/** Mínimo y máximo llegan como número; los no enteros se rechazan con error de negocio (caso 20). */
const esquemaCambio = z.object({
  skuId: z.uuid(),
  almacenId: z.uuid(),
  minimo: z.number().nullable(),
  maximo: z.number().nullable(),
});

export const esquemaGuardarStockMinimos = z.object({
  cambios: z.array(esquemaCambio).min(1).max(MAX_FILAS_STOCK_MINIMO_EXCEL),
});
export type DatosGuardarStockMinimos = z.infer<typeof esquemaGuardarStockMinimos>;

export interface ResultadoGuardarStockMinimos {
  altas: number;
  cambios: number;
  bajas: number;
}

/**
 * Guarda los mínimos de la grilla o del Excel, todo o nada. `minimo = null` quita el mínimo (y el
 * máximo): la fila se borra y queda en la auditoría. Cada alta, cambio y baja se audita con su
 * antes y después. Lo autoriza `stock_minimo.gestionar`.
 */
export async function guardarStockMinimos(
  actor: Actor,
  entrada: DatosGuardarStockMinimos,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<ResultadoGuardarStockMinimos> {
  autorizar(actor, "stock_minimo.gestionar", { ahora });
  const { cambios } = esquemaGuardarStockMinimos.parse(entrada);

  const vistos = new Set<string>();
  for (const c of cambios) {
    const clave = `${c.almacenId}:${c.skuId}`;
    if (vistos.has(clave)) {
      throw new ErrorDeNegocio(
        "STOCK_MINIMO_REPETIDO",
        "Un SKU y almacén se repite en los cambios.",
      );
    }
    vistos.add(clave);
  }

  try {
    return await obtenerDb().transaction(async (tx) => {
      const almacenIds = [...new Set(cambios.map((c) => c.almacenId))];
      const skuIds = [...new Set(cambios.map((c) => c.skuId))];
      const almacenes = new Map(
        (
          await tx
            .select({ id: almacen.id, nombre: almacen.nombre, tipo: almacen.tipo })
            .from(almacen)
            .where(inArray(almacen.id, almacenIds))
        ).map((a) => [a.id, a]),
      );
      const skus = new Map(
        (
          await tx
            .select({ id: sku.id, codigoSku: sku.codigoSku })
            .from(sku)
            .where(inArray(sku.id, skuIds))
        ).map((s) => [s.id, s]),
      );

      for (const c of cambios) {
        const a = almacenes.get(c.almacenId);
        const s = skus.get(c.skuId);
        if (!a) throw new ErrorDeNegocio("ALMACEN_NO_EXISTE", "El almacén no existe.");
        if (!s) throw new ErrorDeNegocio("SKU_NO_EXISTE", "El SKU no existe.");
        try {
          validarAlmacenParaMinimo(a);
          if (c.minimo !== null) validarMinimoMaximo({ minimo: c.minimo, maximo: c.maximo });
        } catch (e) {
          if (!esErrorDeNegocio(e)) throw e;
          throw new ErrorDeNegocio(e.codigo, `${s.codigoSku} en ${a.nombre}: ${e.message}`, {
            cause: e,
          });
        }
      }

      const actuales = new Map(
        (
          await tx
            .select()
            .from(stockMinimo)
            .where(
              and(inArray(stockMinimo.skuId, skuIds), inArray(stockMinimo.almacenId, almacenIds)),
            )
            .for("update")
        ).map((m) => [`${m.almacenId}:${m.skuId}`, m]),
      );

      const resultado: ResultadoGuardarStockMinimos = { altas: 0, cambios: 0, bajas: 0 };
      for (const c of cambios) {
        const actual = actuales.get(`${c.almacenId}:${c.skuId}`);
        const clave = { skuId: c.skuId, almacenId: c.almacenId };
        const maximo = c.minimo === null ? null : c.maximo;
        if (c.minimo === null) {
          if (!actual) continue;
          await tx.delete(stockMinimo).where(eq(stockMinimo.id, actual.id));
          await registrarAuditoria(tx, {
            usuarioId: actor.id,
            accion: "modificar",
            entidad: "stock_minimo",
            entidadId: actual.id,
            antes: { ...clave, minimo: actual.minimo, maximo: actual.maximo },
            despues: null,
            ip,
          });
          resultado.bajas++;
        } else if (!actual) {
          const [fila] = await tx
            .insert(stockMinimo)
            .values({
              ...clave,
              minimo: c.minimo,
              maximo,
              createdBy: actor.id,
              updatedBy: actor.id,
            })
            .returning({ id: stockMinimo.id });
          if (!fila) throw new Error("No se pudo guardar el mínimo.");
          await registrarAuditoria(tx, {
            usuarioId: actor.id,
            accion: "crear",
            entidad: "stock_minimo",
            entidadId: fila.id,
            despues: { ...clave, minimo: c.minimo, maximo },
            ip,
          });
          resultado.altas++;
        } else if (actual.minimo !== c.minimo || actual.maximo !== maximo) {
          await tx
            .update(stockMinimo)
            .set({ minimo: c.minimo, maximo, updatedBy: actor.id, updatedAt: ahora })
            .where(eq(stockMinimo.id, actual.id));
          await registrarAuditoria(tx, {
            usuarioId: actor.id,
            accion: "modificar",
            entidad: "stock_minimo",
            entidadId: actual.id,
            antes: { ...clave, minimo: actual.minimo, maximo: actual.maximo },
            despues: { ...clave, minimo: c.minimo, maximo },
            ip,
          });
          resultado.cambios++;
        }
      }
      return resultado;
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "stock_minimo_almacen_sku")) {
      throw new ErrorDeNegocio(
        "STOCK_MINIMO_CONCURRENTE",
        "Otra persona guardó estos mínimos al mismo tiempo. Vuelve a cargar y revisa.",
        { cause: error },
      );
    }
    throw error;
  }
}

// ── Excel (16.4) ────────────────────────────────────────────────────────────

/** Lo que entrega el lector del .xlsx. Tope holgado: las filas en blanco no cuentan. */
const esquemaHojaStockMinimo = z
  .array(
    z.array(z.union([z.string().max(1000), z.number(), z.boolean(), z.date(), z.null()])).max(60),
  )
  .max(MAX_FILAS_STOCK_MINIMO_EXCEL * 3, "El archivo tiene demasiadas filas.");

/**
 * Quien puede subir mínimos. La acción del servidor la llama ANTES de abrir el archivo:
 * descomprimir un .xlsx cuesta memoria y CPU, y no debe hacerlo quien no gestiona mínimos.
 */
export function autorizarStockMinimoExcel(actor: Actor): void {
  autorizar(actor, "stock_minimo.gestionar");
}

/**
 * Lee la hoja de mínimos contra los SKU y almacenes que existen. No escribe nada: la pantalla se
 * llena y se guarda con `guardarStockMinimos`.
 */
export async function leerStockMinimoDeExcel(
  actor: Actor,
  entrada: unknown,
): Promise<StockMinimoExcel> {
  autorizar(actor, "stock_minimo.gestionar");
  const hoja = esquemaHojaStockMinimo.parse(entrada);
  const db = obtenerDb();
  const [skus, almacenes] = await Promise.all([
    db.select({ skuId: sku.id, codigoSku: sku.codigoSku }).from(sku),
    db
      .select({
        almacenId: almacen.id,
        codigo: local.codigo,
        nombre: almacen.nombre,
        tipo: almacen.tipo,
      })
      .from(almacen)
      .leftJoin(local, eq(local.id, almacen.localId))
      .where(eq(almacen.activo, true)),
  ]);
  return leerStockMinimoExcel(hoja, { skus, almacenes });
}

/**
 * Filas de «Descargar plantilla»: una por SKU activo en el almacén elegido, con sus valores
 * actuales. Lo autoriza `stock_minimo.gestionar`.
 */
export async function filasParaPlantillaStockMinimo(
  actor: Actor,
  almacenId: string,
): Promise<FilaPlantillaStockMinimo[]> {
  autorizar(actor, "stock_minimo.gestionar");
  const id = z.uuid().parse(almacenId);
  const db = obtenerDb();
  const [a] = await db
    .select({ tipo: almacen.tipo, codigo: local.codigo, activo: almacen.activo })
    .from(almacen)
    .leftJoin(local, eq(local.id, almacen.localId))
    .where(eq(almacen.id, id));
  if (!a || !a.activo || a.codigo === null) {
    throw new ErrorDeNegocio("ALMACEN_NO_EXISTE", "Elige un almacén de una tienda o el central.");
  }
  validarAlmacenParaMinimo(a);
  const filas = await db
    .select({
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      talla: talla.nombre,
      color: color.nombre,
      minimo: stockMinimo.minimo,
      maximo: stockMinimo.maximo,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .leftJoin(stockMinimo, and(eq(stockMinimo.skuId, sku.id), eq(stockMinimo.almacenId, id)))
    .where(eq(sku.activo, true))
    .orderBy(asc(producto.nombre), asc(talla.orden), asc(color.nombre), asc(sku.codigoSku));
  const codigo = a.codigo;
  return filas.map((f) => ({
    codigoSku: f.codigoSku,
    descripcion: descripcionSku(f),
    almacen: codigo,
    minimo: f.minimo,
    maximo: f.maximo,
  }));
}
