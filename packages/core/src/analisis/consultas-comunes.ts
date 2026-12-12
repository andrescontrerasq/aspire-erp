// Piezas comunes de las consultas de Análisis (alcance por local, periodos y nombres). Internas
// del módulo: no se exportan desde `@aspire/core`.
import { obtenerDb } from "@aspire/db";
import {
  almacen,
  categoria,
  color,
  local,
  marca,
  movimientoKardex,
  producto,
  sku,
  talla,
} from "@aspire/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  autorizar,
  localesPermitidos,
  puedeEnAlgunLocal,
  type Accion,
  type Actor,
} from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { rangoLima } from "../auditoria/consulta";

export type Alcance = "todos" | readonly string[];

/** Los locales que el actor ve con todas las acciones a la vez (la intersección). */
export function alcanceDe(actor: Actor, acciones: readonly Accion[], ahora: Date): Alcance {
  let alcance: Alcance = "todos";
  for (const accion of acciones) {
    const propio = localesPermitidos(actor, accion, ahora);
    if (alcance === "todos") alcance = propio;
    else if (propio !== "todos") {
      const permitidos: readonly string[] = propio;
      alcance = alcance.filter((l) => permitidos.includes(l));
    }
  }
  return alcance;
}

/** Exige cada acción en algún local; si falta una, el error de siempre. */
export function exigir(actor: Actor, acciones: readonly Accion[], ahora: Date): void {
  for (const accion of acciones) {
    if (!puedeEnAlgunLocal(actor, accion, ahora)) autorizar(actor, accion, { ahora });
  }
}

/** El local elegido, si está en el alcance; si no, todos los del alcance. */
export function localesConsultados(alcance: Alcance, localId: string | null): Alcance {
  if (!localId) return alcance;
  if (alcance === "todos" || alcance.includes(localId)) return [localId];
  return [];
}

export const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .catch(null);
export const idOpcional = z.uuid().nullable().catch(null);

/** Nombre de cada categoría con su padre («Fútbol > Camisetas»). */
export async function nombresDeCategorias(): Promise<Map<string, string>> {
  const filas = await obtenerDb()
    .select({ id: categoria.id, nombre: categoria.nombre, padreId: categoria.padreId })
    .from(categoria);
  const porId = new Map(filas.map((f) => [f.id, f]));
  return new Map(
    filas.map((f) => {
      const padre = f.padreId ? porId.get(f.padreId) : undefined;
      return [f.id, padre ? `${padre.nombre} > ${f.nombre}` : f.nombre];
    }),
  );
}

export async function datosDeSkus(ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, never>();
  const filas = await obtenerDb()
    .select({
      id: sku.id,
      codigoSku: sku.codigoSku,
      productoId: producto.id,
      producto: producto.nombre,
      categoriaId: producto.categoriaId,
      marca: marca.nombre,
      talla: talla.nombre,
      tallaOrden: talla.orden,
      color: color.nombre,
    })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .leftJoin(marca, eq(marca.id, producto.marcaId))
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(inArray(sku.id, [...ids]));
  return new Map(filas.map((f) => [f.id, f]));
}

export async function codigosDeLocales(): Promise<Map<string, string>> {
  const filas = await obtenerDb().select({ id: local.id, codigo: local.codigo }).from(local);
  return new Map(filas.map((f) => [f.id, f.codigo]));
}

export interface Periodo {
  desde: string;
  hasta: string;
  /** Instantes: `inicio` incluido, `fin` excluido. */
  inicio: Date;
  fin: Date;
}

const DIA_MS = 86_400_000;

export function sumarDias(fechaLima: string, dias: number): string {
  const d = new Date(`${fechaLima}T00:00:00Z`);
  return new Date(d.getTime() + dias * DIA_MS).toISOString().slice(0, 10);
}

/** El periodo pedido (por defecto, del 1 del mes a hoy) y el anterior de igual duración. */
export function periodos(
  desdePedido: string | null,
  hastaPedido: string | null,
  ahora: Date,
  diasPorDefecto: number | "mes",
): { actual: Periodo; anterior: Periodo } {
  const hoy = diaEnLima(ahora);
  let hasta = hastaPedido && hastaPedido < hoy ? hastaPedido : hoy;
  let desde =
    desdePedido ??
    (diasPorDefecto === "mes" ? `${hoy.slice(0, 8)}01` : sumarDias(hasta, 1 - diasPorDefecto));
  if (desde > hasta) [desde, hasta] = [hasta, desde];
  const dias = Math.round(
    (new Date(`${hasta}T00:00:00Z`).getTime() - new Date(`${desde}T00:00:00Z`).getTime()) / DIA_MS,
  );
  const aPeriodo = (d: string, h: string): Periodo => {
    const r = rangoLima(d, h);
    if (!r.desde || !r.hasta) throw new Error("Rango sin fechas.");
    return { desde: d, hasta: h, inicio: r.desde, fin: r.hasta };
  };
  const hastaAnterior = sumarDias(desde, -1);
  return {
    actual: aPeriodo(desde, hasta),
    anterior: aPeriodo(sumarDias(hastaAnterior, -dias), hastaAnterior),
  };
}

/** Saldo actual (último movimiento) de cada SKU en cada almacén normal de los locales dados. */
export async function saldosActuales(locales: Alcance) {
  if (locales !== "todos" && locales.length === 0) return [];
  return obtenerDb()
    .selectDistinctOn([movimientoKardex.almacenId, movimientoKardex.skuId], {
      almacenId: movimientoKardex.almacenId,
      skuId: movimientoKardex.skuId,
      localId: almacen.localId,
      cantidad: movimientoKardex.saldoCantidad,
      costoPromedio: movimientoKardex.saldoCostoPromedio,
    })
    .from(movimientoKardex)
    .innerJoin(almacen, eq(almacen.id, movimientoKardex.almacenId))
    .where(
      and(
        eq(almacen.tipo, "normal"),
        locales === "todos" ? undefined : inArray(almacen.localId, [...locales]),
      ),
    )
    .orderBy(
      movimientoKardex.almacenId,
      movimientoKardex.skuId,
      desc(movimientoKardex.fecha),
      desc(movimientoKardex.id),
    );
}
