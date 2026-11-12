"use server";

import { buscarSkus, puedeEnAlgunLocal, type SkuEncontrado } from "@aspire/core";
import { z } from "zod";
import { requerirSesion } from "@/servidor/sesion";

const MAX_RESULTADOS = 30;

/** Búsqueda para elegir qué etiquetas imprimir: nombre, código o código de barras exacto. */
export async function accionBuscarParaEtiquetas(texto: string): Promise<SkuEncontrado[]> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "etiquetas.imprimir")) return [];
  const t = z.string().trim().min(1).max(60).safeParse(texto);
  if (!t.success) return [];
  return (await buscarSkus(actor, t.data)).slice(0, MAX_RESULTADOS);
}
