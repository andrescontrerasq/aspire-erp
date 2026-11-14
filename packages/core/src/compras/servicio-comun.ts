// Lo que comparten los servicios de orden y de recepción sin orden (docs/modulos/compras.md,
// secciones 4 a 6): la forma de las líneas digitadas y las verificaciones de proveedor, almacén
// y SKUs.
import { almacen, proveedor, sku } from "@aspire/db/schema";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import {
  calcularLineaCompra,
  totalesCompra,
  type LineaCompraCalculada,
  type MontosLinea,
} from "./montos";
import { validarLineasOrden } from "./orden";

export const LIMITE_LINEAS_COMPRA = 500;

const esquemaMonto = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,6})?$/, "Escribe un monto válido, por ejemplo 23.60.");

export const esquemaLineaCompra = z.object({
  skuId: z.uuid(),
  cantidad: z.number().int(),
  afectacionIgv: z.enum(["10", "20", "30"]),
  /** Cómo se digitó el precio: sin IGV, con IGV o el total de la línea. */
  precio: z.object({
    tipo: z.enum(["valor_unitario", "precio_unitario", "total_linea"]),
    monto: esquemaMonto,
  }),
});
export type DatosLineaCompra = z.infer<typeof esquemaLineaCompra>;

export const esquemaLineasCompra = z
  .array(esquemaLineaCompra)
  .min(1, "Agrega al menos un producto.")
  .max(LIMITE_LINEAS_COMPRA);

export const esquemaTextoOpcional = (maximo: number) =>
  z
    .string()
    .trim()
    .max(maximo)
    .optional()
    .transform((texto) => (texto === undefined || texto === "" ? null : texto));

export interface LineaCompraLista extends LineaCompraCalculada {
  skuId: string;
  cantidad: number;
  afectacionIgv: DatosLineaCompra["afectacionIgv"];
}

/** Valida las líneas digitadas y calcula sus montos y los totales del documento. */
export function calcularLineasDigitadas(lineas: readonly DatosLineaCompra[]): {
  lineas: LineaCompraLista[];
  totales: MontosLinea;
} {
  validarLineasOrden(lineas);
  const calculadas = lineas.map((l) => ({
    skuId: l.skuId,
    cantidad: l.cantidad,
    afectacionIgv: l.afectacionIgv,
    ...calcularLineaCompra({
      cantidad: l.cantidad,
      afectacionIgv: l.afectacionIgv,
      entrada: l.precio,
    }),
  }));
  return { lineas: calculadas, totales: totalesCompra(calculadas) };
}

/** Un proveedor inactivo no admite compras nuevas. */
export async function verificarProveedorActivo(db: Ejecutor, proveedorId: string): Promise<void> {
  const [fila] = await db
    .select({ activo: proveedor.activo })
    .from(proveedor)
    .where(eq(proveedor.id, proveedorId));
  if (!fila) throw new ErrorDeNegocio("PROVEEDOR_NO_EXISTE", "Ese proveedor no existe.");
  if (!fila.activo) {
    throw new ErrorDeNegocio(
      "PROVEEDOR_INACTIVO",
      "El proveedor está desactivado: no admite compras nuevas.",
    );
  }
}

/** El almacén al que entra una compra: uno normal y activo (nunca el de tránsito). */
export async function leerAlmacenDeCompra(
  db: Ejecutor,
  almacenId: string,
): Promise<{ id: string; localId: string | null }> {
  const [fila] = await db
    .select({
      id: almacen.id,
      localId: almacen.localId,
      tipo: almacen.tipo,
      activo: almacen.activo,
    })
    .from(almacen)
    .where(eq(almacen.id, almacenId));
  if (!fila) throw new ErrorDeNegocio("ALMACEN_INVALIDO", "El almacén no existe.");
  return fila;
}

export async function verificarAlmacenDeCompra(db: Ejecutor, almacenId: string): Promise<void> {
  const [fila] = await db
    .select({ tipo: almacen.tipo, activo: almacen.activo })
    .from(almacen)
    .where(eq(almacen.id, almacenId));
  if (!fila || fila.tipo !== "normal" || !fila.activo) {
    throw new ErrorDeNegocio("ALMACEN_INVALIDO", "Elige un almacén activo de un local.");
  }
}

/** Todos los SKUs existen y están activos. */
export async function verificarSkusActivos(db: Ejecutor, skuIds: readonly string[]): Promise<void> {
  const unicos = [...new Set(skuIds)];
  const filas = await db
    .select({ id: sku.id, activo: sku.activo })
    .from(sku)
    .where(inArray(sku.id, unicos));
  if (filas.length !== unicos.length || filas.some((f) => !f.activo)) {
    throw new ErrorDeNegocio(
      "SKU_INVALIDO",
      "Un producto de la compra no existe o está desactivado.",
    );
  }
}
