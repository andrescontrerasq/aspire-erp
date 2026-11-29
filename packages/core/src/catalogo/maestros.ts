// Categorías, marcas, tallas y colores (docs/modulos/catalogo.md, sección 3).
// Ver: quien tiene `catalogo.ver`. Cambiar: `catalogo.gestionar` (admin y operaciones).
import { obtenerDb } from "@aspire/db";
import { categoria, color, deporte, grupoTalla, marca, producto, talla } from "@aspire/db/schema";
import { and, asc, eq, max } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { emitirCategoriaWeb, emitirMarcaWeb, emitirProductosDeDeporteWeb } from "./publicacion-web";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";

const nombre = (mensaje: string) => z.string().trim().min(1, mensaje).max(80);

// ── Lectura ─────────────────────────────────────────────────────────────────

export interface CategoriaArbol {
  id: string;
  nombre: string;
  activo: boolean;
  hijas: { id: string; nombre: string; activo: boolean }[];
}

export async function listarCategorias(actor: Actor): Promise<CategoriaArbol[]> {
  autorizar(actor, "catalogo.ver");
  const filas = await obtenerDb()
    .select({
      id: categoria.id,
      padreId: categoria.padreId,
      nombre: categoria.nombre,
      activo: categoria.activo,
    })
    .from(categoria)
    .orderBy(asc(categoria.nombre));
  const raices = filas.filter((f) => f.padreId === null);
  return raices.map((r) => ({
    id: r.id,
    nombre: r.nombre,
    activo: r.activo,
    hijas: filas
      .filter((f) => f.padreId === r.id)
      .map(({ id, nombre, activo }) => ({ id, nombre, activo })),
  }));
}

export async function listarMarcas(actor: Actor) {
  autorizar(actor, "catalogo.ver");
  return obtenerDb()
    .select({ id: marca.id, nombre: marca.nombre, activo: marca.activo })
    .from(marca)
    .orderBy(asc(marca.nombre));
}

export async function listarDeportes(actor: Actor) {
  autorizar(actor, "catalogo.ver");
  return obtenerDb()
    .select({
      id: deporte.id,
      nombre: deporte.nombre,
      orden: deporte.orden,
      activo: deporte.activo,
    })
    .from(deporte)
    .orderBy(asc(deporte.orden), asc(deporte.nombre));
}

export interface GrupoConTallas {
  id: string;
  codigo: string;
  nombre: string;
  tallas: { id: string; codigo: string; nombre: string; orden: number; activo: boolean }[];
}

export async function listarGruposTalla(actor: Actor): Promise<GrupoConTallas[]> {
  autorizar(actor, "catalogo.ver");
  const db = obtenerDb();
  const grupos = await db
    .select({ id: grupoTalla.id, codigo: grupoTalla.codigo, nombre: grupoTalla.nombre })
    .from(grupoTalla)
    .where(eq(grupoTalla.activo, true))
    .orderBy(asc(grupoTalla.orden));
  const tallas = await db
    .select({
      id: talla.id,
      grupoId: talla.grupoId,
      codigo: talla.codigo,
      nombre: talla.nombre,
      orden: talla.orden,
      activo: talla.activo,
    })
    .from(talla)
    .orderBy(asc(talla.orden));
  return grupos.map((g) => ({
    ...g,
    tallas: tallas.filter((t) => t.grupoId === g.id).map(({ grupoId: _, ...t }) => t),
  }));
}

export async function listarColores(actor: Actor) {
  autorizar(actor, "catalogo.ver");
  return obtenerDb()
    .select({
      id: color.id,
      nombre: color.nombre,
      abreviatura: color.abreviatura,
      hex: color.hex,
      activo: color.activo,
    })
    .from(color)
    .orderBy(asc(color.nombre));
}

// ── Escritura ───────────────────────────────────────────────────────────────

export async function crearCategoria(
  actor: Actor,
  entrada: { nombre: string; padreId: string | null },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  const datos = z
    .object({ nombre: nombre("Escribe el nombre de la categoría."), padreId: z.uuid().nullable() })
    .parse(entrada);
  try {
    await obtenerDb().transaction(async (tx) => {
      if (datos.padreId) {
        const [padre] = await tx
          .select({ padreId: categoria.padreId, activo: categoria.activo })
          .from(categoria)
          .where(eq(categoria.id, datos.padreId));
        if (!padre?.activo) {
          throw new ErrorDeNegocio(
            "CATEGORIA_INVALIDA",
            "La categoría padre no existe o está inactiva.",
          );
        }
        if (padre.padreId !== null) {
          throw new ErrorDeNegocio(
            "CATEGORIA_PROFUNDA",
            "Solo hay dos niveles: una subcategoría no puede tener hijas.",
          );
        }
      }
      const [creada] = await tx
        .insert(categoria)
        .values({ ...datos, createdBy: actor.id })
        .returning({ id: categoria.id });
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "categoria",
        entidadId: creada?.id ?? null,
        despues: datos,
        ip,
      });
      // Las hermanas que quedan después cambian de lugar: también se reenvían.
      if (creada) await emitirCategoriaWeb(tx, creada.id, { incluirSiguientes: true });
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "categoria_nombre_por_padre")) {
      throw new ErrorDeNegocio(
        "CATEGORIA_DUPLICADA",
        "Ya existe una categoría con ese nombre ahí.",
      );
    }
    throw error;
  }
}

export async function cambiarEstadoCategoria(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx.select().from(categoria).where(eq(categoria.id, id)).for("update");
    if (!antes) throw new ErrorDeNegocio("CATEGORIA_NO_EXISTE", "Esa categoría no existe.");
    if (antes.activo === activo) return;
    if (!activo) {
      const [conProductos] = await tx
        .select({ id: producto.id })
        .from(producto)
        .where(and(eq(producto.categoriaId, id), eq(producto.activo, true)))
        .limit(1);
      if (conProductos) {
        throw new ErrorDeNegocio(
          "CATEGORIA_CON_PRODUCTOS",
          "La categoría tiene productos activos: muévelos o desactívalos antes.",
        );
      }
    }
    await tx.update(categoria).set({ activo }).where(eq(categoria.id, id));
    await emitirCategoriaWeb(tx, id);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "categoria",
      entidadId: id,
      despues: { activo },
      ip,
    });
  });
}

export async function crearMarca(
  actor: Actor,
  entrada: { nombre: string },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  const datos = z.object({ nombre: nombre("Escribe el nombre de la marca.") }).parse(entrada);
  try {
    await obtenerDb().transaction(async (tx) => {
      const [creada] = await tx
        .insert(marca)
        .values({ ...datos, createdBy: actor.id })
        .returning({ id: marca.id });
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "marca",
        entidadId: creada?.id ?? null,
        despues: datos,
        ip,
      });
      if (creada) await emitirMarcaWeb(tx, creada.id);
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "marca_nombre_unique")) {
      throw new ErrorDeNegocio("MARCA_DUPLICADA", "Esa marca ya existe.");
    }
    throw error;
  }
}

export async function crearTalla(
  actor: Actor,
  grupoId: string,
  entrada: { codigo: string; nombre: string },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  const datos = z
    .object({
      codigo: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9.]{1,6}$/, "El código de talla tiene de 1 a 6 letras, números o punto."),
      nombre: nombre("Escribe cómo se muestra la talla."),
    })
    .parse(entrada);
  try {
    await obtenerDb().transaction(async (tx) => {
      const [ultimo] = await tx
        .select({ orden: max(talla.orden) })
        .from(talla)
        .where(eq(talla.grupoId, grupoId));
      const [creada] = await tx
        .insert(talla)
        .values({ grupoId, ...datos, orden: (ultimo?.orden ?? 0) + 1, createdBy: actor.id })
        .returning({ id: talla.id });
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "talla",
        entidadId: creada?.id ?? null,
        despues: { grupoId, ...datos },
        ip,
      });
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "talla_codigo_por_grupo")) {
      throw new ErrorDeNegocio("TALLA_DUPLICADA", "Esa talla ya existe en el grupo.");
    }
    throw error;
  }
}

export async function crearColor(
  actor: Actor,
  entrada: { nombre: string; abreviatura: string; hex: string | null },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  const datos = z
    .object({
      nombre: nombre("Escribe el nombre del color."),
      abreviatura: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{3}$/, "La abreviatura tiene 3 letras (por ejemplo AZU)."),
      hex: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^#[0-9a-f]{6}$/, "El color en pantalla va como #rrggbb.")
        .nullable(),
    })
    .parse(entrada);
  try {
    await obtenerDb().transaction(async (tx) => {
      const [creado] = await tx
        .insert(color)
        .values({ ...datos, createdBy: actor.id })
        .returning({ id: color.id });
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "color",
        entidadId: creado?.id ?? null,
        despues: datos,
        ip,
      });
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "color_nombre_unique")) {
      throw new ErrorDeNegocio("COLOR_DUPLICADO", "Ese color ya existe.");
    }
    if (esUnicoDuplicado(error, "color_abreviatura_unique")) {
      throw new ErrorDeNegocio("ABREVIATURA_DUPLICADA", "Esa abreviatura ya la usa otro color.");
    }
    throw error;
  }
}

/** Activa o desactiva una marca, talla o color. Lo ya creado no se toca. */
export async function cambiarEstadoValor(
  actor: Actor,
  tipo: "marca" | "talla" | "color",
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  const tabla = { marca, talla, color }[tipo];
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({ activo: tabla.activo })
      .from(tabla)
      .where(eq(tabla.id, id))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("NO_EXISTE", "Ese valor no existe.");
    if (antes.activo === activo) return;
    await tx.update(tabla).set({ activo }).where(eq(tabla.id, id));
    if (tipo === "marca") await emitirMarcaWeb(tx, id);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: tipo,
      entidadId: id,
      despues: { activo },
      ip,
    });
  });
}

// ── Deportes (tienda.md, 4.1b) ──────────────────────────────────────────────
// Los mantienen `admin` y `operaciones` (`catalogo.gestionar`). Se desactivan, no se borran. Todo
// cambio reemite los productos publicados que usan el deporte (llevan su nombre dentro).

const esquemaDeporte = z.object({
  nombre: nombre("Escribe el nombre del deporte."),
  orden: z.number().int().min(0).max(9999),
});

function traducirDeporteDuplicado(error: unknown): never {
  if (esUnicoDuplicado(error, "deporte_nombre_unique")) {
    throw new ErrorDeNegocio("DEPORTE_DUPLICADO", "Ese deporte ya existe.");
  }
  throw error;
}

export async function crearDeporte(
  actor: Actor,
  entrada: { nombre: string; orden?: number },
  ip: string | null,
): Promise<string> {
  autorizar(actor, "catalogo.gestionar");
  try {
    return await obtenerDb().transaction(async (tx) => {
      const [tope] = await tx.select({ m: max(deporte.orden) }).from(deporte);
      const datos = esquemaDeporte.parse({
        nombre: entrada.nombre,
        orden: entrada.orden ?? (tope?.m ?? -1) + 1,
      });
      const [creado] = await tx
        .insert(deporte)
        .values({ ...datos, createdBy: actor.id })
        .returning({ id: deporte.id });
      if (!creado) throw new Error("No se pudo crear el deporte.");
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "deporte",
        entidadId: creado.id,
        despues: datos,
        ip,
      });
      return creado.id;
    });
  } catch (error) {
    return traducirDeporteDuplicado(error);
  }
}

export async function editarDeporte(
  actor: Actor,
  id: string,
  entrada: { nombre: string; orden: number },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  const datos = esquemaDeporte.parse(entrada);
  try {
    await obtenerDb().transaction(async (tx) => {
      const [antes] = await tx.select().from(deporte).where(eq(deporte.id, id)).for("update");
      if (!antes) throw new ErrorDeNegocio("NO_EXISTE", "Ese deporte no existe.");
      if (antes.nombre === datos.nombre && antes.orden === datos.orden) return;
      await tx.update(deporte).set(datos).where(eq(deporte.id, id));
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "modificar",
        entidad: "deporte",
        entidadId: id,
        antes: { nombre: antes.nombre, orden: antes.orden },
        despues: datos,
        ip,
      });
      await emitirProductosDeDeporteWeb(tx, id);
    });
  } catch (error) {
    traducirDeporteDuplicado(error);
  }
}

export async function cambiarEstadoDeporte(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({ activo: deporte.activo })
      .from(deporte)
      .where(eq(deporte.id, id))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("NO_EXISTE", "Ese deporte no existe.");
    if (antes.activo === activo) return;
    await tx.update(deporte).set({ activo }).where(eq(deporte.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "deporte",
      entidadId: id,
      despues: { activo },
      ip,
    });
    await emitirProductosDeDeporteWeb(tx, id);
  });
}
