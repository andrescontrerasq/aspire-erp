import { listarCategorias, listarMarcas, type Actor } from "@aspire/core";

/** Categorías (con sus subcategorías, como «Ropa > Camisetas») y marcas activas del formulario. */
export async function opcionesDeAlcance(actor: Actor, incluir: (string | null)[] = []) {
  const [arbol, marcas] = await Promise.all([listarCategorias(actor), listarMarcas(actor)]);
  const guardadas = new Set(incluir.filter((x): x is string => x !== null));
  const categorias = arbol.flatMap((r) => [
    { id: r.id, nombre: r.nombre, activo: r.activo },
    ...r.hijas.map((h) => ({ id: h.id, nombre: `${r.nombre} > ${h.nombre}`, activo: h.activo })),
  ]);
  // Una desactivada solo aparece si es la que el cupón ya tiene.
  return {
    categorias: categorias
      .filter((c) => c.activo || guardadas.has(c.id))
      .map(({ id, nombre }) => ({ id, nombre })),
    marcas: marcas
      .filter((m) => m.activo || guardadas.has(m.id))
      .map(({ id, nombre }) => ({ id, nombre })),
  };
}
