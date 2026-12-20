// Lo que comparten los servicios de importaciones (docs/modulos/importaciones.md): leer el
// expediente bloqueado y armar, con los datos de la base, lo que piden las reglas puras: los
// gastos vigentes, la DUA y los cargos al costo.
import {
  importacion,
  importacionDua,
  importacionDuaSerie,
  importacionGasto,
  importacionLinea,
} from "@aspire/db/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import type { Tx } from "../inventario/servicio-kardex";
import {
  cargoDeGasto,
  cargosDeLaDua,
  type Cargo,
  type DatosCosteo,
  type DuaImportacion,
  type GastoImportacion,
} from "./reglas";

export type FilaImportacion = typeof importacion.$inferSelect;
export type FilaLineaImportacion = typeof importacionLinea.$inferSelect;
export type FilaGasto = typeof importacionGasto.$inferSelect;

export const NO_EXISTE = () =>
  new ErrorDeNegocio("IMPORTACION_NO_EXISTE", "El expediente de importación no existe.");

/** Lee el expediente y lo bloquea hasta el fin de la transacción. */
export async function leerImportacionBloqueada(tx: Tx, id: string): Promise<FilaImportacion> {
  const [fila] = await tx
    .select()
    .from(importacion)
    .where(eq(importacion.id, z.uuid().parse(id)))
    .for("update");
  if (!fila) throw NO_EXISTE();
  return fila;
}

export async function leerImportacion(db: Ejecutor, id: string): Promise<FilaImportacion> {
  const [fila] = await db
    .select()
    .from(importacion)
    .where(eq(importacion.id, z.uuid().parse(id)));
  if (!fila) throw NO_EXISTE();
  return fila;
}

export async function leerLineas(db: Ejecutor, importacionId: string) {
  return db
    .select()
    .from(importacionLinea)
    .where(eq(importacionLinea.importacionId, importacionId))
    .orderBy(asc(importacionLinea.id));
}

/** Gastos no anulados, en el orden en que se registraron. */
export async function leerGastosVigentes(db: Ejecutor, importacionId: string) {
  return db
    .select()
    .from(importacionGasto)
    .where(
      and(eq(importacionGasto.importacionId, importacionId), isNull(importacionGasto.anuladoEn)),
    )
    .orderBy(asc(importacionGasto.id));
}

/**
 * Lo que cuenta para el costo: un estimado deja de contar cuando un gasto vigente lo reemplaza
 * (IM-P9); el real cuenta en su lugar.
 */
export function gastosQueCuentan(gastos: readonly FilaGasto[]): FilaGasto[] {
  const reemplazados = new Set(gastos.map((g) => g.reemplazaA).filter((id) => id !== null));
  return gastos.filter((g) => !reemplazados.has(g.id));
}

export function comoGastoImportacion(g: FilaGasto): GastoImportacion {
  return {
    id: g.id,
    concepto: g.concepto,
    comprobante: g.comprobante,
    moneda: g.moneda,
    tipoCambio: g.tipoCambio,
    base: g.base,
    igv: g.igv,
    total: g.total,
    metodo: g.metodo,
    estimado: g.estimado,
  };
}

export interface DuaLeida extends DuaImportacion {
  id: string;
  numero: string;
  fechaNumeracion: string;
}

export async function leerDua(db: Ejecutor, importacionId: string): Promise<DuaLeida | null> {
  const [dua] = await db
    .select()
    .from(importacionDua)
    .where(eq(importacionDua.importacionId, importacionId));
  if (!dua) return null;
  const series = await db
    .select()
    .from(importacionDuaSerie)
    .where(eq(importacionDuaSerie.duaId, dua.id))
    .orderBy(asc(importacionDuaSerie.numero));
  return {
    id: dua.id,
    numero: dua.numero,
    fechaNumeracion: dua.fechaNumeracion,
    tipoCambio: dua.tipoCambio,
    tasaDespacho: dua.tasaDespacho,
    igv: dua.igv,
    ipm: dua.ipm,
    percepcion: dua.percepcion,
    // Una serie sin SKU nombrados cubre todo el expediente (DUA de una sola serie).
    series: series.map((s) => ({
      numero: s.numero,
      adValorem: s.adValorem,
      skuIds: s.skuIds.length === 0 ? null : s.skuIds,
    })),
  };
}

/** Los cargos al costo: los de la DUA (si ya está) y los gastos que cuentan, en ese orden. */
export function cargosDelExpediente(
  dua: DuaImportacion | null,
  gastos: readonly FilaGasto[],
): Cargo[] {
  const deGastos = gastosQueCuentan(gastos)
    .map((g) => cargoDeGasto(comoGastoImportacion(g)))
    .filter((c): c is Cargo => c !== null);
  return [...(dua ? cargosDeLaDua(dua) : []), ...deGastos];
}

/** Datos para `costear` o `costoProvisional`, con lo recibido hasta ahora. */
export function datosCosteo(
  exp: Pick<FilaImportacion, "moneda">,
  lineas: readonly FilaLineaImportacion[],
  dua: DuaLeida | null,
  gastos: readonly FilaGasto[],
): DatosCosteo {
  return {
    moneda: exp.moneda,
    tipoCambioDua: dua?.tipoCambio ?? null,
    lineas: lineas.map((l) => ({
      skuId: l.skuId,
      cantidad: l.cantidad,
      cantidadRecibida: l.cantidadRecibida,
      fobUnitario: l.fobUnitario,
    })),
    cargos: cargosDelExpediente(dua, gastos),
  };
}
