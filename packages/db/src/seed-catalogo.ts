// Datos iniciales del catálogo (docs/modulos/catalogo.md, sección 3). Idempotente.
import { eq } from "drizzle-orm";
import type { BaseDatos } from "./client";
import { categoria, color, grupoTalla, listaPrecio, marca, talla } from "./schema";

type Transaccion = Parameters<Parameters<BaseDatos["transaction"]>[0]>[0];

const MEDIAS_TALLAS_CALZADO = Array.from({ length: 23 }, (_, i) => String(34 + i / 2));

/** Tallas aprobadas (referencia retail). `codigo` va en el código del SKU. */
const GRUPOS: { codigo: string; nombre: string; tallas: [codigo: string, nombre: string][] }[] = [
  {
    codigo: "ROPA",
    nombre: "Ropa",
    tallas: ["XS", "S", "M", "L", "XL", "XXL", "3XL"].map((t) => [t, t]),
  },
  {
    codigo: "NINO",
    nombre: "Ropa niño",
    tallas: ["4", "6", "8", "10", "12", "14", "16"].map((t) => [t, t]),
  },
  {
    codigo: "ACCE",
    nombre: "Accesorios",
    tallas: ["S", "M", "L", "XL"].map((t) => [t, t]),
  },
  { codigo: "CALZ", nombre: "Calzado", tallas: MEDIAS_TALLAS_CALZADO.map((t) => [t, t]) },
  { codigo: "PELO", nombre: "Pelota", tallas: ["3", "4", "5"].map((t) => [t, `N.° ${t}`]) },
  {
    codigo: "GUAN",
    nombre: "Guante de box",
    tallas: ["8", "10", "12", "14", "16"].map((t) => [`${t}OZ`, `${t} oz`]),
  },
  { codigo: "UNICA", nombre: "Única", tallas: [["UNI", "Única"]] },
];

/** Colores frecuentes; se agregan más desde el ERP. */
const COLORES: [nombre: string, abreviatura: string, hex: string][] = [
  ["Negro", "NEG", "#000000"],
  ["Blanco", "BLA", "#ffffff"],
  ["Azul", "AZU", "#1d4ed8"],
  ["Azul marino", "MAR", "#000970"],
  ["Celeste", "CEL", "#7dd3fc"],
  ["Rojo", "ROJ", "#dc2626"],
  ["Verde", "VER", "#16a34a"],
  ["Amarillo", "AMA", "#facc15"],
  ["Naranja", "NAR", "#f97316"],
  ["Gris", "GRI", "#6b7280"],
  ["Rosado", "ROS", "#f472b6"],
  ["Morado", "MOR", "#7c3aed"],
];

/** Siempre (también en producción): tallas, colores y la lista base. */
export async function sembrarCatalogoBase(tx: Transaccion): Promise<void> {
  for (const [orden, g] of GRUPOS.entries()) {
    await tx
      .insert(grupoTalla)
      .values({ codigo: g.codigo, nombre: g.nombre, orden })
      .onConflictDoNothing();
    const [grupo] = await tx
      .select({ id: grupoTalla.id })
      .from(grupoTalla)
      .where(eq(grupoTalla.codigo, g.codigo));
    if (!grupo) throw new Error(`No se encontró el grupo de tallas ${g.codigo}.`);
    for (const [i, [codigo, nombre]] of g.tallas.entries()) {
      await tx
        .insert(talla)
        .values({ grupoId: grupo.id, codigo, nombre, orden: i + 1 })
        .onConflictDoNothing();
    }
  }
  for (const [nombre, abreviatura, hex] of COLORES) {
    await tx.insert(color).values({ nombre, abreviatura, hex }).onConflictDoNothing();
  }
  await tx.insert(listaPrecio).values({ nombre: "Lista base", tipo: "base" }).onConflictDoNothing();
}

/** Solo desarrollo: categorías y marcas ficticias para probar. */
export async function sembrarCatalogoDemo(tx: Transaccion): Promise<void> {
  const arbol: [string, string[]][] = [
    ["Fútbol", ["Pelotas", "Camisetas", "Canilleras"]],
    ["Box", ["Guantes", "Vendas"]],
    ["Accesorios", ["Rodilleras", "Tobilleras", "Taloneras"]],
    ["Calzado", ["Zapatillas"]],
  ];
  for (const [padre, hijas] of arbol) {
    await tx.insert(categoria).values({ nombre: padre }).onConflictDoNothing();
    const [fila] = await tx
      .select({ id: categoria.id })
      .from(categoria)
      .where(eq(categoria.nombre, padre));
    if (!fila) throw new Error(`No se encontró la categoría ${padre}.`);
    for (const nombre of hijas) {
      await tx.insert(categoria).values({ nombre, padreId: fila.id }).onConflictDoNothing();
    }
  }
  for (const nombre of ["Marca Demo", "Otra Marca Demo"]) {
    await tx.insert(marca).values({ nombre }).onConflictDoNothing();
  }
}
