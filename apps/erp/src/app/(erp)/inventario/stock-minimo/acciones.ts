"use server";

import {
  autorizarStockMinimoExcel,
  guardarStockMinimos,
  leerStockMinimoDeExcel,
  listarProductos,
  minimosDeProducto,
  puedeEnAlgunLocal,
  esquemaGuardarStockMinimos,
  type CambioStockMinimo,
  type MensajeStockMinimoExcel,
  type MinimosDeProducto,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { HOJA_STOCK_MINIMO, leerExcel } from "@/servidor/excel";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const MAX_PRODUCTOS = 20;

export interface ProductoBuscado {
  id: string;
  codigo: string;
  nombre: string;
}

/** Búsqueda de productos activos para elegir cuál se edita. Solo quien gestiona mínimos. */
export async function accionBuscarProductosParaMinimo(
  textoBuscado: string,
): Promise<ProductoBuscado[]> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "stock_minimo.gestionar")) return [];
  const t = z.string().trim().min(2).max(60).safeParse(textoBuscado);
  if (!t.success) return [];
  const encontrados = await listarProductos(actor, { texto: t.data, estado: "activos" });
  return encontrados
    .slice(0, MAX_PRODUCTOS)
    .map((p) => ({ id: p.id, codigo: p.codigo, nombre: p.nombre }));
}

/** La grilla tallas/colores × almacenes de un producto; `null` si no se puede mostrar. */
export async function accionMinimosDeProducto(
  productoId: string,
): Promise<MinimosDeProducto | { error: string }> {
  const { actor } = await requerirSesion();
  const id = z.uuid().safeParse(productoId);
  if (!id.success) return { error: "El producto no existe." };
  let grilla: MinimosDeProducto | undefined;
  const r = await ejecutar(async () => {
    grilla = await minimosDeProducto(actor, id.data);
  });
  return grilla ?? { error: r.error ?? "No se pudo abrir el producto." };
}

const esquemaCambiosJson = z.array(
  z.object({
    skuId: z.string(),
    almacenId: z.string(),
    minimo: z.number().nullable(),
    maximo: z.number().nullable(),
  }),
);

/** Guarda los mínimos de la pantalla, todo o nada (`guardarStockMinimos`). */
export async function accionGuardarStockMinimos(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let mensaje = "";
  const resultado = await ejecutar(async () => {
    let crudo: unknown;
    try {
      crudo = JSON.parse(texto(formulario, "cambios") ?? "[]");
    } catch {
      crudo = [];
    }
    const cambios = esquemaCambiosJson.parse(crudo);
    const r = await guardarStockMinimos(actor, esquemaGuardarStockMinimos.parse({ cambios }), ip);
    const partes = [
      r.altas > 0 ? `${String(r.altas)} nuevos` : null,
      r.cambios > 0 ? `${String(r.cambios)} cambiados` : null,
      r.bajas > 0 ? `${String(r.bajas)} quitados` : null,
    ].filter((p) => p !== null);
    mensaje = partes.length > 0 ? `Mínimos guardados: ${partes.join(", ")}.` : "No había cambios.";
  });
  if (resultado.error) return resultado;
  revalidatePath("/inventario/stock-minimo");
  revalidatePath("/inventario/reposicion");
  return { ok: mensaje };
}

export interface EstadoStockMinimoExcel {
  error?: string;
  /** Lo leído del archivo; la pantalla lo copia a la grilla sin guardar. */
  cambios?: CambioStockMinimo[];
  errores?: MensajeStockMinimoExcel[];
  /** Para que la pantalla aplique cada lectura una sola vez. */
  lectura?: number;
}

/** Lee el Excel de mínimos. No guarda nada: la pantalla se llena y se guarda aparte. */
export async function accionLeerStockMinimoExcel(
  _previo: EstadoStockMinimoExcel,
  formulario: FormData,
): Promise<EstadoStockMinimoExcel> {
  const { actor } = await requerirSesion();
  const valor = formulario.get("archivo");
  const archivo = valor instanceof File ? valor : new File([], "");
  let lectura: { cambios: CambioStockMinimo[]; errores: MensajeStockMinimoExcel[] } | undefined;
  const resultado = await ejecutar(async () => {
    // Primero el permiso: abrir un .xlsx cuesta memoria y CPU, y no es para quien no lo gestiona.
    autorizarStockMinimoExcel(actor);
    const hoja = await leerExcel(archivo, HOJA_STOCK_MINIMO);
    lectura = await leerStockMinimoDeExcel(actor, hoja);
  });
  if (resultado.error) return { error: resultado.error };
  return { ...lectura, lectura: Date.now() };
}
