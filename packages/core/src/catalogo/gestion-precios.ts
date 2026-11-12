// Pantallas de precios (docs/modulos/catalogo.md, sección 4): listas, escalas por SKU con
// historial y cambio masivo. Solo `precios.gestionar` (admin).
import { obtenerDb } from "@aspire/db";
import { categoria, color, listaPrecio, precio, producto, sku, talla } from "@aspire/db/schema";
import { and, asc, desc, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { aplicarPorcentaje, validarEscalas, type FilaEscala } from "./precios";
import { guardarEscalasEn } from "./servicio-precios";

// ── Listas ──────────────────────────────────────────────────────────────────

export interface ListaResumen {
  id: string;
  nombre: string;
  tipo: "base" | "cliente";
  activo: boolean;
}

export async function listarListas(actor: Actor): Promise<ListaResumen[]> {
  autorizar(actor, "precios.gestionar");
  return obtenerDb()
    .select({
      id: listaPrecio.id,
      nombre: listaPrecio.nombre,
      tipo: listaPrecio.tipo,
      activo: listaPrecio.activo,
    })
    .from(listaPrecio)
    .orderBy(asc(listaPrecio.tipo), asc(listaPrecio.nombre));
}

const esquemaNombreLista = z.string().trim().min(2, "Escribe el nombre de la lista.").max(80);

function duplicada(error: unknown): never {
  if (esUnicoDuplicado(error, "lista_precio_nombre_unique")) {
    throw new ErrorDeNegocio("LISTA_DUPLICADA", "Ya existe una lista con ese nombre.");
  }
  throw error;
}

/** Listas especiales (clubes, colegios, ligas). La lista base ya existe y es única. */
export async function crearLista(
  actor: Actor,
  entrada: { nombre: string },
  ip: string | null,
): Promise<string> {
  autorizar(actor, "precios.gestionar");
  const nombre = esquemaNombreLista.parse(entrada.nombre);
  try {
    return await obtenerDb().transaction(async (tx) => {
      const [creada] = await tx
        .insert(listaPrecio)
        .values({ nombre, tipo: "cliente", createdBy: actor.id })
        .returning({ id: listaPrecio.id });
      if (!creada) throw new Error("No se pudo crear la lista.");
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "lista_precio",
        entidadId: creada.id,
        despues: { nombre },
        ip,
      });
      return creada.id;
    });
  } catch (error) {
    duplicada(error);
  }
}

export async function renombrarLista(
  actor: Actor,
  id: string,
  entrada: { nombre: string },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "precios.gestionar");
  const nombre = esquemaNombreLista.parse(entrada.nombre);
  try {
    await obtenerDb().transaction(async (tx) => {
      const [antes] = await tx
        .select({ nombre: listaPrecio.nombre })
        .from(listaPrecio)
        .where(eq(listaPrecio.id, id))
        .for("update");
      if (!antes) throw new ErrorDeNegocio("LISTA_NO_EXISTE", "Esa lista no existe.");
      await tx.update(listaPrecio).set({ nombre }).where(eq(listaPrecio.id, id));
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "modificar",
        entidad: "lista_precio",
        entidadId: id,
        antes,
        despues: { nombre },
        ip,
      });
    });
  } catch (error) {
    duplicada(error);
  }
}

export async function cambiarEstadoLista(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "precios.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({ tipo: listaPrecio.tipo, activo: listaPrecio.activo })
      .from(listaPrecio)
      .where(eq(listaPrecio.id, id))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("LISTA_NO_EXISTE", "Esa lista no existe.");
    if (antes.tipo === "base") {
      throw new ErrorDeNegocio("LISTA_BASE", "La lista base no se desactiva.");
    }
    if (antes.activo === activo) return;
    await tx.update(listaPrecio).set({ activo }).where(eq(listaPrecio.id, id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "lista_precio",
      entidadId: id,
      despues: { activo },
      ip,
    });
  });
}

// ── Precios de un producto ──────────────────────────────────────────────────

export interface PrecioHistorico {
  cantidadMinima: number;
  precio: string;
  vigenteDesde: Date;
  vigenteHasta: Date | null;
}

export interface SkuConPrecios {
  id: string;
  codigoSku: string;
  talla: string | null;
  color: string | null;
  activo: boolean;
  /** Escalas vigentes en la lista, por cantidad. */
  escalas: FilaEscala[];
  /** Todo lo que tuvo en la lista, del más reciente al más antiguo. */
  historial: PrecioHistorico[];
}

export async function preciosDeProducto(
  actor: Actor,
  productoId: string,
  listaId: string,
): Promise<SkuConPrecios[]> {
  autorizar(actor, "precios.gestionar");
  const db = obtenerDb();
  const skus = await db
    .select({
      id: sku.id,
      codigoSku: sku.codigoSku,
      talla: talla.nombre,
      color: color.nombre,
      activo: sku.activo,
    })
    .from(sku)
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(eq(sku.productoId, productoId))
    .orderBy(asc(talla.orden), asc(color.nombre));
  const ids = skus.map((s) => s.id);
  const filas = ids.length
    ? await db
        .select({
          skuId: precio.skuId,
          cantidadMinima: precio.cantidadMinima,
          precio: precio.precio,
          vigenteDesde: precio.vigenteDesde,
          vigenteHasta: precio.vigenteHasta,
        })
        .from(precio)
        .where(and(eq(precio.listaPrecioId, listaId), inArray(precio.skuId, ids)))
        .orderBy(desc(precio.vigenteDesde), asc(precio.cantidadMinima))
    : [];
  return skus.map((s) => {
    const propias = filas.filter((f) => f.skuId === s.id);
    return {
      ...s,
      escalas: propias
        .filter((f) => f.vigenteHasta === null)
        .sort((a, b) => a.cantidadMinima - b.cantidadMinima)
        .map(({ cantidadMinima, precio: valor }) => ({ cantidadMinima, precio: valor })),
      historial: propias.map(({ skuId: _, ...f }) => f),
    };
  });
}

/** Guarda las mismas escalas para varios SKUs del producto, en una sola transacción. */
export async function guardarEscalasDeVarios(
  actor: Actor,
  listaId: string,
  skuIds: readonly string[],
  filas: readonly FilaEscala[],
  ip: string | null,
): Promise<number> {
  autorizar(actor, "precios.gestionar");
  if (skuIds.length === 0) throw new ErrorDeNegocio("SIN_SKUS", "Elige al menos un SKU.");
  return obtenerDb().transaction(async (tx) => {
    let cambiados = 0;
    for (const skuId of skuIds) {
      const r = await guardarEscalasEn(tx, actor, listaId, skuId, filas, ip);
      if (r.cerradas + r.creadas > 0) cambiados += 1;
    }
    return cambiados;
  });
}

// ── Cambio masivo ───────────────────────────────────────────────────────────

export const esquemaCambioMasivo = z.object({
  listaId: z.uuid("Elige la lista."),
  categoriaId: z.uuid().nullable(),
  marcaId: z.uuid().nullable(),
  porcentaje: z
    .string()
    .trim()
    .regex(/^-?\d{1,3}(\.\d{1,2})?$/, "El porcentaje es un número, por ejemplo 10 o -5.5."),
  a90: z.boolean(),
});
export type CambioMasivo = z.infer<typeof esquemaCambioMasivo>;

export interface FilaCambioMasivo {
  skuId: string;
  codigoSku: string;
  producto: string;
  cantidadMinima: number;
  actual: string;
  nuevo: string;
}

export interface VistaCambioMasivo {
  filas: FilaCambioMasivo[];
  /** Mensajes por SKU cuyas escalas quedarían inválidas (no se aplica nada si hay alguno). */
  errores: string[];
}

/** Calcula el cambio sin guardar nada. Solo SKUs y productos activos con precio vigente. */
export async function previsualizarCambioMasivo(
  actor: Actor,
  entrada: CambioMasivo,
): Promise<VistaCambioMasivo> {
  autorizar(actor, "precios.gestionar");
  const datos = esquemaCambioMasivo.parse(entrada);
  const db = obtenerDb();

  const condiciones: SQL[] = [
    eq(precio.listaPrecioId, datos.listaId),
    isNull(precio.vigenteHasta),
    eq(sku.activo, true),
    eq(producto.activo, true),
  ];
  if (datos.categoriaId) {
    const hijas = db
      .select({ id: categoria.id })
      .from(categoria)
      .where(eq(categoria.padreId, datos.categoriaId));
    const enCategoria = or(
      eq(producto.categoriaId, datos.categoriaId),
      inArray(producto.categoriaId, hijas),
    );
    if (enCategoria) condiciones.push(enCategoria);
  }
  if (datos.marcaId) condiciones.push(eq(producto.marcaId, datos.marcaId));

  const vigentes = await db
    .select({
      skuId: sku.id,
      codigoSku: sku.codigoSku,
      producto: producto.nombre,
      cantidadMinima: precio.cantidadMinima,
      precio: precio.precio,
    })
    .from(precio)
    .innerJoin(sku, eq(sku.id, precio.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(and(...condiciones))
    .orderBy(asc(producto.nombre), asc(sku.codigoSku), asc(precio.cantidadMinima))
    .limit(5000);

  const [lista] = await db
    .select({ tipo: listaPrecio.tipo })
    .from(listaPrecio)
    .where(eq(listaPrecio.id, datos.listaId));
  const esBase = lista?.tipo === "base";

  const filas: FilaCambioMasivo[] = [];
  const errores: string[] = [];
  const porSku = new Map<string, FilaCambioMasivo[]>();
  for (const v of vigentes) {
    let nuevo: string;
    try {
      nuevo = aplicarPorcentaje(v.precio, datos.porcentaje, datos.a90);
    } catch (error) {
      errores.push(`${v.codigoSku}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const fila = { ...v, actual: v.precio, nuevo };
    filas.push(fila);
    porSku.set(v.skuId, [...(porSku.get(v.skuId) ?? []), fila]);
  }
  for (const [, filasSku] of porSku) {
    const problemas = validarEscalas(
      filasSku.map((f) => ({ cantidadMinima: f.cantidadMinima, precio: f.nuevo })),
      { esBase },
    );
    for (const p of problemas) errores.push(`${filasSku[0]?.codigoSku ?? ""}: ${p}`);
  }
  return {
    filas: filas.map(({ skuId, codigoSku, producto: p, cantidadMinima, actual, nuevo }) => ({
      skuId,
      codigoSku,
      producto: p,
      cantidadMinima,
      actual,
      nuevo,
    })),
    errores,
  };
}

/** Aplica el cambio de la vista previa, todo o nada, en una sola transacción. */
export async function aplicarCambioMasivo(
  actor: Actor,
  entrada: CambioMasivo,
  ip: string | null,
): Promise<number> {
  autorizar(actor, "precios.gestionar");
  const vista = await previsualizarCambioMasivo(actor, entrada);
  if (vista.errores.length > 0) {
    throw new ErrorDeNegocio("CAMBIO_MASIVO_INVALIDO", vista.errores.join(" "));
  }
  if (vista.filas.length === 0) {
    throw new ErrorDeNegocio("SIN_PRECIOS", "No hay precios que cambiar con esos filtros.");
  }
  const porSku = new Map<string, FilaEscala[]>();
  for (const f of vista.filas) {
    porSku.set(f.skuId, [
      ...(porSku.get(f.skuId) ?? []),
      { cantidadMinima: f.cantidadMinima, precio: f.nuevo },
    ]);
  }
  return obtenerDb().transaction(async (tx) => {
    const ahora = new Date();
    for (const [skuId, escalas] of porSku) {
      await guardarEscalasEn(tx, actor, entrada.listaId, skuId, escalas, ip, ahora);
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "precio",
      entidadId: null,
      despues: { cambioMasivo: { ...entrada, skus: porSku.size } },
      ip,
    });
    return porSku.size;
  });
}
