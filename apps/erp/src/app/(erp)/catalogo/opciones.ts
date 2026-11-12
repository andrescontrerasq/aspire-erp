import type { CategoriaArbol } from "@aspire/core";

export interface OpcionCategoria {
  grupo: string | null;
  opciones: { id: string; nombre: string }[];
}

/**
 * Un producto va en una subcategoría, o en una categoría sin subcategorías activas.
 * Devuelve las opciones agrupadas por categoría padre, solo activas.
 */
export function opcionesCategoria(arbol: CategoriaArbol[]): OpcionCategoria[] {
  const sueltas: OpcionCategoria = { grupo: null, opciones: [] };
  const grupos: OpcionCategoria[] = [];
  for (const raiz of arbol.filter((r) => r.activo)) {
    const hijas = raiz.hijas.filter((h) => h.activo);
    if (hijas.length) grupos.push({ grupo: raiz.nombre, opciones: hijas });
    else sueltas.opciones.push({ id: raiz.id, nombre: raiz.nombre });
  }
  return sueltas.opciones.length ? [sueltas, ...grupos] : grupos;
}
