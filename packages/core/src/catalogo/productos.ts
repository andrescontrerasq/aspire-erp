// Productos, SKUs y códigos de barras (docs/modulos/catalogo.md, secciones 3 y 6).
import { obtenerDb } from "@aspire/db";
import {
  categoria,
  codigoBarras,
  color,
  deporte,
  listaPrecio,
  marca,
  precio,
  producto,
  productoDeporte,
  PUBLICOS_PRODUCTO,
  sku,
  talla,
} from "@aspire/db/schema";
import { and, asc, count, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { emitirProductoWeb, publicarEnWebEn } from "./publicacion-web";
import { esUnicoDuplicado } from "../errores/bd";
import {
  codigoInternoEan13,
  codigoSku,
  problemaCodigoBarras,
  tipoCodigoBarras,
  type ProblemaCodigoBarras,
} from "./codigos";
import { condicionSinFoto } from "./fotos-servicio";
import { guardarEscalasEn } from "./servicio-precios";

export { PUBLICOS_PRODUCTO };

export type Tx = Parameters<Parameters<ReturnType<typeof obtenerDb>["transaction"]>[0]>[0];

// ── Entradas ────────────────────────────────────────────────────────────────

export const esquemaDatosProducto = z.object({
  nombre: z.string().trim().min(2, "Escribe el nombre del producto.").max(120),
  descripcion: z.string().trim().max(1000).nullable(),
  categoriaId: z.uuid("Elige la categoría."),
  marcaId: z.uuid().nullable(),
  /** Sin dato = no se toca (al editar) o `unisex` (al crear). */
  publico: z.enum(PUBLICOS_PRODUCTO).optional(),
  /** Sin dato = no se tocan (al editar) o ninguno (al crear). */
  deporteIds: z.array(z.uuid()).max(10).optional(),
});
export type DatosProducto = z.infer<typeof esquemaDatosProducto>;

export const esquemaNuevoProducto = esquemaDatosProducto.extend({
  codigo: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,12}$/, "El código del producto tiene de 2 a 12 letras o números."),
  grupoTallaId: z.uuid().nullable(),
  tallaIds: z.array(z.uuid()).max(40),
  colorIds: z.array(z.uuid()).max(20),
  generarCodigos: z.boolean(),
  /** Precio con IGV para la lista base, desde 1 unidad. Solo si el actor puede cambiar precios. */
  precioBase: z.string().trim().nullable(),
  /**
   * Casilla «Publicar en la web» del alta (entrega 1.4). Desmarcada por defecto; marcada exige
   * precio base, porque un producto sin precio no se publica.
   */
  publicarWeb: z.boolean().optional(),
  /** Casilla «En liquidación» (`cupones.md` P1): un cupón nunca le aplica. Sin dato = no. */
  enLiquidacion: z.boolean().optional(),
});
export type NuevoProducto = z.infer<typeof esquemaNuevoProducto>;

// ── Ayudas internas ─────────────────────────────────────────────────────────

/**
 * Deja al producto con exactamente esos deportes. Un deporte nuevo debe existir y estar activo;
 * uno que ya tenía se conserva aunque se haya desactivado. Devuelve si algo cambió.
 */
async function fijarDeportes(
  tx: Tx,
  productoId: string,
  ids: string[],
): Promise<{ cambio: boolean; antes: string[]; despues: string[] }> {
  const querido = [...new Set(ids)];
  const actuales = (
    await tx
      .select({ id: productoDeporte.deporteId })
      .from(productoDeporte)
      .where(eq(productoDeporte.productoId, productoId))
  ).map((f) => f.id);
  const nuevos = querido.filter((id) => !actuales.includes(id));
  const quitar = actuales.filter((id) => !querido.includes(id));
  if (nuevos.length > 0) {
    const validos = await tx
      .select({ id: deporte.id })
      .from(deporte)
      .where(and(inArray(deporte.id, nuevos), eq(deporte.activo, true)));
    if (validos.length !== nuevos.length) {
      throw new ErrorDeNegocio("DEPORTE_INVALIDO", "Elige deportes que existan y estén activos.");
    }
    await tx.insert(productoDeporte).values(nuevos.map((deporteId) => ({ productoId, deporteId })));
  }
  if (quitar.length > 0) {
    await tx
      .delete(productoDeporte)
      .where(
        and(eq(productoDeporte.productoId, productoId), inArray(productoDeporte.deporteId, quitar)),
      );
  }
  return {
    cambio: nuevos.length + quitar.length > 0,
    antes: [...actuales].sort(),
    despues: [...querido].sort(),
  };
}

export async function siguienteCodigoInterno(tx: Tx): Promise<string> {
  const filas = await tx.execute<{ n: string }>(
    sql`select nextval('erp.codigo_interno_seq')::text as n`,
  );
  const n = filas[0]?.n;
  if (!n) throw new Error("No se pudo obtener el correlativo de código interno.");
  return codigoInternoEan13(Number(n));
}

/** Crea los SKUs de las combinaciones que faltan. Devuelve los creados. */
async function crearCombinaciones(
  tx: Tx,
  actor: Actor,
  prod: { id: string; codigo: string; grupoTallaId: string | null },
  tallaIds: readonly string[],
  colorIds: readonly string[],
  generarCodigos: boolean,
): Promise<{ id: string; codigoSku: string }[]> {
  const tallas = tallaIds.length
    ? await tx
        .select({
          id: talla.id,
          codigo: talla.codigo,
          grupoId: talla.grupoId,
          activo: talla.activo,
        })
        .from(talla)
        .where(inArray(talla.id, [...tallaIds]))
    : [];
  if (tallas.length !== new Set(tallaIds).size || tallas.some((t) => !t.activo)) {
    throw new ErrorDeNegocio("TALLA_INVALIDA", "Alguna talla no existe o está inactiva.");
  }
  if (tallas.some((t) => t.grupoId !== prod.grupoTallaId)) {
    throw new ErrorDeNegocio("TALLA_DE_OTRO_GRUPO", "Las tallas deben ser del grupo del producto.");
  }
  const colores = colorIds.length
    ? await tx
        .select({ id: color.id, abreviatura: color.abreviatura, activo: color.activo })
        .from(color)
        .where(inArray(color.id, [...colorIds]))
    : [];
  if (colores.length !== new Set(colorIds).size || colores.some((c) => !c.activo)) {
    throw new ErrorDeNegocio("COLOR_INVALIDO", "Algún color no existe o está inactivo.");
  }

  const ordenTallas = tallas.length ? tallas : [null];
  const ordenColores = colores.length ? colores : [null];
  const existentes = await tx
    .select({ tallaId: sku.tallaId, colorId: sku.colorId })
    .from(sku)
    .where(eq(sku.productoId, prod.id));
  const ya = new Set(existentes.map((e) => `${e.tallaId ?? ""}|${e.colorId ?? ""}`));

  const creados: { id: string; codigoSku: string }[] = [];
  for (const t of ordenTallas) {
    for (const c of ordenColores) {
      if (ya.has(`${t?.id ?? ""}|${c?.id ?? ""}`)) continue;
      const codigo = codigoSku(prod.codigo, t?.codigo ?? null, c?.abreviatura ?? null);
      const [nuevo] = await tx
        .insert(sku)
        .values({
          productoId: prod.id,
          codigoSku: codigo,
          tallaId: t?.id ?? null,
          colorId: c?.id ?? null,
          createdBy: actor.id,
        })
        .returning({ id: sku.id, codigoSku: sku.codigoSku });
      if (!nuevo) throw new Error("No se pudo crear el SKU.");
      if (generarCodigos) {
        await tx.insert(codigoBarras).values({
          skuId: nuevo.id,
          codigo: await siguienteCodigoInterno(tx),
          tipo: "interno",
          principal: true,
          createdBy: actor.id,
        });
      }
      creados.push(nuevo);
    }
  }
  return creados;
}

export function traducirDuplicados(error: unknown): never {
  if (esUnicoDuplicado(error, "producto_codigo_unique")) {
    throw new ErrorDeNegocio("PRODUCTO_DUPLICADO", "Ya existe un producto con ese código.");
  }
  if (esUnicoDuplicado(error, "sku_codigo_sku_unique")) {
    throw new ErrorDeNegocio("SKU_DUPLICADO", "Ese código de SKU ya lo usa otro producto.");
  }
  if (esUnicoDuplicado(error, "codigo_barras_codigo_unique")) {
    throw new ErrorDeNegocio("CODIGO_DUPLICADO", "Ese código de barras ya está en otro SKU.");
  }
  throw error;
}

async function verificarCategoria(tx: Tx, categoriaId: string): Promise<void> {
  const [cat] = await tx
    .select({ activo: categoria.activo })
    .from(categoria)
    .where(eq(categoria.id, categoriaId));
  if (!cat?.activo) {
    throw new ErrorDeNegocio("CATEGORIA_INVALIDA", "La categoría no existe o está inactiva.");
  }
  const [hija] = await tx
    .select({ id: categoria.id })
    .from(categoria)
    .where(and(eq(categoria.padreId, categoriaId), eq(categoria.activo, true)))
    .limit(1);
  if (hija) {
    throw new ErrorDeNegocio(
      "CATEGORIA_CON_HIJAS",
      "Elige una subcategoría: esta categoría tiene subcategorías.",
    );
  }
}

// ── Escritura ───────────────────────────────────────────────────────────────

/**
 * Crea el producto y un SKU por cada talla × color. Opcionalmente genera los códigos
 * internos y pone el precio base de todos sus SKUs (si el actor puede cambiar precios).
 */
export async function crearProducto(
  actor: Actor,
  entrada: NuevoProducto,
  ip: string | null,
): Promise<string> {
  autorizar(actor, "catalogo.gestionar");
  const datos = esquemaNuevoProducto.parse(entrada);
  if (datos.precioBase !== null) autorizar(actor, "precios.gestionar");
  if (datos.tallaIds.length > 0 && datos.grupoTallaId === null) {
    throw new ErrorDeNegocio("GRUPO_REQUERIDO", "Elige el grupo de tallas.");
  }
  if (datos.publicarWeb === true && datos.precioBase === null) {
    throw new ErrorDeNegocio(
      "PUBLICAR_SIN_PRECIO",
      "Para publicarlo en la web, ponle precio base o deja la casilla sin marcar.",
    );
  }
  try {
    return await obtenerDb().transaction(async (tx) => {
      await verificarCategoria(tx, datos.categoriaId);
      const [prod] = await tx
        .insert(producto)
        .values({
          codigo: datos.codigo,
          nombre: datos.nombre,
          descripcion: datos.descripcion,
          categoriaId: datos.categoriaId,
          marcaId: datos.marcaId,
          grupoTallaId: datos.grupoTallaId,
          publico: datos.publico ?? "unisex",
          enLiquidacion: datos.enLiquidacion ?? false,
          createdBy: actor.id,
        })
        .returning({ id: producto.id });
      if (!prod) throw new Error("No se pudo crear el producto.");
      if (datos.deporteIds && datos.deporteIds.length > 0) {
        await fijarDeportes(tx, prod.id, datos.deporteIds);
      }
      const skus = await crearCombinaciones(
        tx,
        actor,
        { id: prod.id, codigo: datos.codigo, grupoTallaId: datos.grupoTallaId },
        datos.tallaIds,
        datos.colorIds,
        datos.generarCodigos,
      );

      if (datos.precioBase !== null) {
        const [base] = await tx
          .select({ id: listaPrecio.id })
          .from(listaPrecio)
          .where(eq(listaPrecio.tipo, "base"));
        if (!base) throw new Error("No existe la lista base: corre pnpm db:seed.");
        for (const s of skus) {
          await guardarEscalasEn(
            tx,
            actor,
            base.id,
            s.id,
            [{ cantidadMinima: 1, precio: datos.precioBase }],
            ip,
          );
        }
      }

      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "producto",
        entidadId: prod.id,
        despues: { ...datos, skus: skus.map((s) => s.codigoSku) },
        ip,
      });
      // Al final, con los SKU y sus precios ya guardados: emite el producto completo.
      if (datos.publicarWeb === true) await publicarEnWebEn(tx, actor, prod.id, true, ip);
      return prod.id;
    });
  } catch (error) {
    traducirDuplicados(error);
  }
}

/** Agrega las combinaciones talla × color que todavía no existen. */
export async function agregarSkus(
  actor: Actor,
  productoId: string,
  entrada: { tallaIds: string[]; colorIds: string[]; generarCodigos: boolean },
  ip: string | null,
): Promise<number> {
  autorizar(actor, "catalogo.gestionar");
  try {
    return await obtenerDb().transaction(async (tx) => {
      const [prod] = await tx
        .select({ id: producto.id, codigo: producto.codigo, grupoTallaId: producto.grupoTallaId })
        .from(producto)
        .where(eq(producto.id, productoId))
        .for("update");
      if (!prod) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
      const creados = await crearCombinaciones(
        tx,
        actor,
        prod,
        entrada.tallaIds,
        entrada.colorIds,
        entrada.generarCodigos,
      );
      if (creados.length > 0) {
        await registrarAuditoria(tx, {
          usuarioId: actor.id,
          accion: "crear",
          entidad: "sku",
          entidadId: null,
          despues: { productoId, skus: creados.map((s) => s.codigoSku) },
          ip,
        });
      }
      if (creados.length > 0) await emitirProductoWeb(tx, productoId);
      return creados.length;
    });
  } catch (error) {
    traducirDuplicados(error);
  }
}

/** Nombre, descripción, categoría y marca. El código y el grupo de tallas no cambian. */
export async function editarProducto(
  actor: Actor,
  id: string,
  entrada: DatosProducto,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  const datos = esquemaDatosProducto.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx.select().from(producto).where(eq(producto.id, id)).for("update");
    if (!antes) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
    if (antes.categoriaId !== datos.categoriaId) await verificarCategoria(tx, datos.categoriaId);
    const { deporteIds, ...columnas } = datos;
    await tx.update(producto).set(columnas).where(eq(producto.id, id));
    const deportes = deporteIds
      ? await fijarDeportes(tx, id, deporteIds)
      : { cambio: false, antes: [], despues: [] };
    await emitirProductoWeb(tx, id);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "producto",
      entidadId: id,
      antes: {
        nombre: antes.nombre,
        descripcion: antes.descripcion,
        categoriaId: antes.categoriaId,
        marcaId: antes.marcaId,
        publico: antes.publico,
        ...(deportes.cambio ? { deporteIds: deportes.antes } : {}),
      },
      despues: { ...columnas, ...(deportes.cambio ? { deporteIds: deportes.despues } : {}) },
      ip,
    });
  });
}

/** Desactivar un producto desactiva sus SKUs; reactivarlo no los reactiva solos. */
export async function cambiarEstadoProducto(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({ activo: producto.activo })
      .from(producto)
      .where(eq(producto.id, id))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
    if (antes.activo === activo) return;
    await tx.update(producto).set({ activo }).where(eq(producto.id, id));
    if (!activo) await tx.update(sku).set({ activo: false }).where(eq(sku.productoId, id));
    await emitirProductoWeb(tx, id);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "producto",
      entidadId: id,
      despues: { activo },
      ip,
    });
  });
}

export async function cambiarEstadoSku(
  actor: Actor,
  id: string,
  activo: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({ activo: sku.activo, productoActivo: producto.activo, productoId: sku.productoId })
      .from(sku)
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .where(eq(sku.id, id))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("SKU_NO_EXISTE", "Ese SKU no existe.");
    if (antes.activo === activo) return;
    if (activo && !antes.productoActivo) {
      throw new ErrorDeNegocio("PRODUCTO_INACTIVO", "Reactiva primero el producto.");
    }
    await tx.update(sku).set({ activo }).where(eq(sku.id, id));
    await emitirProductoWeb(tx, antes.productoId);
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: activo ? "reactivar" : "desactivar",
      entidad: "sku",
      entidadId: id,
      despues: { activo },
      ip,
    });
  });
}

const MENSAJE_CODIGO: Record<ProblemaCodigoBarras, string> = {
  EAN_INVALIDO: "Ese EAN-13 tiene mal el dígito de control: revisa que esté bien escrito.",
  CODIGO_INVALIDO: "El código tiene de 4 a 32 letras, números o guiones.",
  CODIGO_RESERVADO: "Los códigos que empiezan con 29 los genera el ERP: deja el campo vacío.",
};

export const esquemaCodigoBarras = z.object({
  /** Vacío = generar un código interno. */
  codigo: z.string().trim().nullable(),
});

/**
 * Agrega un código al SKU: si viene vacío se genera uno interno (29…); si tiene 13 dígitos
 * debe ser un EAN-13 válido; si no, se guarda como "otro". El primero queda como principal.
 */
export async function agregarCodigoBarras(
  actor: Actor,
  skuId: string,
  entrada: { codigo: string | null },
  ip: string | null,
): Promise<string> {
  autorizar(actor, "catalogo.gestionar");
  const { codigo } = esquemaCodigoBarras.parse(entrada);
  const problema = codigo === null ? null : problemaCodigoBarras(codigo);
  if (problema !== null) throw new ErrorDeNegocio(problema, MENSAJE_CODIGO[problema]);
  try {
    return await obtenerDb().transaction(async (tx) => {
      const [elSku] = await tx
        .select({ id: sku.id })
        .from(sku)
        .where(eq(sku.id, skuId))
        .for("update");
      if (!elSku) throw new ErrorDeNegocio("SKU_NO_EXISTE", "Ese SKU no existe.");
      const [{ total } = { total: 0 }] = await tx
        .select({ total: count() })
        .from(codigoBarras)
        .where(eq(codigoBarras.skuId, skuId));
      const valor = codigo ?? (await siguienteCodigoInterno(tx));
      const tipo = codigo === null ? "interno" : tipoCodigoBarras(codigo);
      await tx.insert(codigoBarras).values({
        skuId,
        codigo: valor,
        tipo,
        principal: total === 0,
        createdBy: actor.id,
      });
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "codigo_barras",
        entidadId: skuId,
        despues: { codigo: valor, tipo, principal: total === 0 },
        ip,
      });
      return valor;
    });
  } catch (error) {
    traducirDuplicados(error);
  }
}

export async function marcarCodigoPrincipal(
  actor: Actor,
  codigoId: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [elCodigo] = await tx
      .select({ skuId: codigoBarras.skuId, codigo: codigoBarras.codigo })
      .from(codigoBarras)
      .where(eq(codigoBarras.id, codigoId))
      .for("update");
    if (!elCodigo) throw new ErrorDeNegocio("CODIGO_NO_EXISTE", "Ese código no existe.");
    await tx
      .update(codigoBarras)
      .set({ principal: false })
      .where(eq(codigoBarras.skuId, elCodigo.skuId));
    await tx.update(codigoBarras).set({ principal: true }).where(eq(codigoBarras.id, codigoId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "codigo_barras",
      entidadId: elCodigo.skuId,
      despues: { principal: elCodigo.codigo },
      ip,
    });
  });
}

/**
 * Quita un código mal escrito. Las ventas apuntan al SKU, no al código, así que no se
 * pierde historia; el cambio queda en la auditoría.
 */
export async function quitarCodigoBarras(
  actor: Actor,
  codigoId: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [elCodigo] = await tx
      .select()
      .from(codigoBarras)
      .where(eq(codigoBarras.id, codigoId))
      .for("update");
    if (!elCodigo) throw new ErrorDeNegocio("CODIGO_NO_EXISTE", "Ese código no existe.");
    await tx.delete(codigoBarras).where(eq(codigoBarras.id, codigoId));
    if (elCodigo.principal) {
      const [otro] = await tx
        .select({ id: codigoBarras.id })
        .from(codigoBarras)
        .where(eq(codigoBarras.skuId, elCodigo.skuId))
        .orderBy(asc(codigoBarras.createdAt))
        .limit(1);
      if (otro) {
        await tx.update(codigoBarras).set({ principal: true }).where(eq(codigoBarras.id, otro.id));
      }
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "codigo_barras",
      entidadId: elCodigo.skuId,
      antes: { codigo: elCodigo.codigo, tipo: elCodigo.tipo, principal: elCodigo.principal },
      ip,
    });
  });
}

// ── Lectura ─────────────────────────────────────────────────────────────────

export interface ProductoListado {
  id: string;
  codigo: string;
  nombre: string;
  categoria: string;
  marca: string | null;
  activo: boolean;
  /** Casilla «Publicar en la web»: la lista lo muestra con una insignia (entrega 1.4). */
  publicadoWeb: boolean;
  /** Casilla «En liquidación»: la lista lo muestra con una insignia (cupones.md P1). */
  enLiquidacion: boolean;
  skus: number;
}

export interface FiltrosProductos {
  texto?: string | null;
  categoriaId?: string | null;
  marcaId?: string | null;
  estado?: "activos" | "inactivos" | null;
  /** Solo los que tienen algún color con SKU activo y sin foto (catalogo.md 13.1). */
  sinFoto?: boolean | null;
  /** Solo los marcados «En liquidación». */
  enLiquidacion?: boolean | null;
}

/** Escapa % y _ para usar el texto del usuario dentro de un LIKE. */
function patron(texto: string): string {
  return `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function listarProductos(
  actor: Actor,
  filtros: FiltrosProductos = {},
): Promise<ProductoListado[]> {
  autorizar(actor, "catalogo.ver");
  const db = obtenerDb();
  const condiciones: SQL[] = [];
  const texto = filtros.texto?.trim();
  if (texto) {
    const conCodigo = db
      .select({ id: sku.productoId })
      .from(sku)
      .innerJoin(codigoBarras, eq(codigoBarras.skuId, sku.id))
      .where(eq(codigoBarras.codigo, texto));
    const p = patron(texto);
    const condicion = or(
      ilike(producto.nombre, p),
      ilike(producto.codigo, p),
      inArray(
        producto.id,
        db.select({ id: sku.productoId }).from(sku).where(ilike(sku.codigoSku, p)),
      ),
      inArray(producto.id, conCodigo),
    );
    if (condicion) condiciones.push(condicion);
  }
  if (filtros.categoriaId) condiciones.push(eq(producto.categoriaId, filtros.categoriaId));
  if (filtros.marcaId) condiciones.push(eq(producto.marcaId, filtros.marcaId));
  if (filtros.estado) condiciones.push(eq(producto.activo, filtros.estado === "activos"));
  if (filtros.sinFoto) condiciones.push(condicionSinFoto());
  if (filtros.enLiquidacion) condiciones.push(eq(producto.enLiquidacion, true));

  return db
    .select({
      id: producto.id,
      codigo: producto.codigo,
      nombre: producto.nombre,
      categoria: categoria.nombre,
      marca: marca.nombre,
      activo: producto.activo,
      publicadoWeb: producto.publicadoWeb,
      enLiquidacion: producto.enLiquidacion,
      skus: count(sku.id),
    })
    .from(producto)
    .innerJoin(categoria, eq(categoria.id, producto.categoriaId))
    .leftJoin(marca, eq(marca.id, producto.marcaId))
    .leftJoin(sku, eq(sku.productoId, producto.id))
    .where(and(...condiciones))
    .groupBy(producto.id, categoria.nombre, marca.nombre)
    .orderBy(asc(producto.nombre))
    .limit(200);
}

export interface SkuDetalle {
  id: string;
  codigoSku: string;
  talla: string | null;
  tallaOrden: number | null;
  color: string | null;
  activo: boolean;
  /** Precio vigente de la lista base desde 1 unidad (con IGV), o null si no tiene. */
  precioBase: string | null;
  codigos: { id: string; codigo: string; tipo: "ean13" | "interno" | "otro"; principal: boolean }[];
}

export interface ProductoDetalle {
  id: string;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  categoriaId: string;
  marcaId: string | null;
  grupoTallaId: string | null;
  activo: boolean;
  publico: (typeof PUBLICOS_PRODUCTO)[number];
  deporteIds: string[];
  publicadoWeb: boolean;
  publicadoDesde: Date | null;
  enLiquidacion: boolean;
  /** Bolsa plástica: su venta paga el ICBPER (bolsas.md). */
  pagaIcbper: boolean;
  skus: SkuDetalle[];
}

async function preciosBaseUno(skuIds: string[]): Promise<Map<string, string>> {
  if (skuIds.length === 0) return new Map();
  const filas = await obtenerDb()
    .select({ skuId: precio.skuId, precio: precio.precio })
    .from(precio)
    .innerJoin(listaPrecio, eq(listaPrecio.id, precio.listaPrecioId))
    .where(
      and(
        eq(listaPrecio.tipo, "base"),
        inArray(precio.skuId, skuIds),
        eq(precio.cantidadMinima, 1),
        isNull(precio.vigenteHasta),
      ),
    );
  return new Map(filas.map((f) => [f.skuId, f.precio]));
}

export async function obtenerProducto(actor: Actor, id: string): Promise<ProductoDetalle> {
  autorizar(actor, "catalogo.ver");
  const db = obtenerDb();
  const [prod] = await db
    .select({
      id: producto.id,
      codigo: producto.codigo,
      nombre: producto.nombre,
      descripcion: producto.descripcion,
      categoriaId: producto.categoriaId,
      marcaId: producto.marcaId,
      grupoTallaId: producto.grupoTallaId,
      activo: producto.activo,
      publico: producto.publico,
      publicadoWeb: producto.publicadoWeb,
      publicadoDesde: producto.publicadoDesde,
      enLiquidacion: producto.enLiquidacion,
      pagaIcbper: producto.pagaIcbper,
    })
    .from(producto)
    .where(eq(producto.id, id));
  if (!prod) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");

  const skus = await db
    .select({
      id: sku.id,
      codigoSku: sku.codigoSku,
      talla: talla.nombre,
      tallaOrden: talla.orden,
      color: color.nombre,
      activo: sku.activo,
    })
    .from(sku)
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(eq(sku.productoId, id))
    .orderBy(asc(talla.orden), asc(color.nombre));
  const ids = skus.map((s) => s.id);
  const codigos = ids.length
    ? await db
        .select({
          id: codigoBarras.id,
          skuId: codigoBarras.skuId,
          codigo: codigoBarras.codigo,
          tipo: codigoBarras.tipo,
          principal: codigoBarras.principal,
        })
        .from(codigoBarras)
        .where(inArray(codigoBarras.skuId, ids))
        .orderBy(asc(codigoBarras.createdAt))
    : [];
  const precios = await preciosBaseUno(ids);
  const deporteIds = (
    await db
      .select({ id: productoDeporte.deporteId })
      .from(productoDeporte)
      .where(eq(productoDeporte.productoId, id))
  ).map((d) => d.id);

  return {
    ...prod,
    deporteIds,
    skus: skus.map((s) => ({
      ...s,
      precioBase: precios.get(s.id) ?? null,
      codigos: codigos.filter((c) => c.skuId === s.id).map(({ skuId: _, ...c }) => c),
    })),
  };
}

export interface SkuEncontrado {
  id: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
  activo: boolean;
  precioBase: string | null;
  /** El producto pide una serie por unidad (garantias.md 4.1). */
  controlaSerie: boolean;
}

/**
 * Búsqueda para el POS y las pantallas: un código de barras exacto va directo a su SKU;
 * si no, busca por nombre, código de producto o de SKU.
 */
export async function buscarSkus(
  actor: Actor,
  texto: string,
  { incluirInactivos = false }: { incluirInactivos?: boolean } = {},
): Promise<SkuEncontrado[]> {
  autorizar(actor, "catalogo.ver");
  const t = texto.trim();
  if (t.length < 2) return [];
  const db = obtenerDb();
  const columnas = {
    id: sku.id,
    codigoSku: sku.codigoSku,
    producto: producto.nombre,
    talla: talla.nombre,
    color: color.nombre,
    activo: sku.activo,
    controlaSerie: producto.controlaSerie,
  };
  const base = () =>
    db
      .select(columnas)
      .from(sku)
      .innerJoin(producto, eq(producto.id, sku.productoId))
      .leftJoin(talla, eq(talla.id, sku.tallaId))
      .leftJoin(color, eq(color.id, sku.colorId));

  const activos = incluirInactivos ? undefined : eq(sku.activo, true);
  let filas = await base()
    .innerJoin(codigoBarras, eq(codigoBarras.skuId, sku.id))
    .where(and(eq(codigoBarras.codigo, t), activos));
  if (filas.length === 0) {
    const p = patron(t);
    filas = await base()
      .where(
        and(
          or(ilike(producto.nombre, p), ilike(producto.codigo, p), ilike(sku.codigoSku, p)),
          activos,
        ),
      )
      .orderBy(asc(producto.nombre), asc(talla.orden), asc(color.nombre))
      .limit(50);
  }
  const precios = await preciosBaseUno(filas.map((f) => f.id));
  return filas.map((f) => ({ ...f, precioBase: precios.get(f.id) ?? null }));
}

/** Para la pantalla: si el actor puede ver y cambiar precios. */
export function permisosCatalogo(actor: Actor) {
  return {
    gestiona: puedeEnAlgunLocal(actor, "catalogo.gestionar"),
    cambiaPrecios: puedeEnAlgunLocal(actor, "precios.gestionar"),
    imprimeEtiquetas: puedeEnAlgunLocal(actor, "etiquetas.imprimir"),
  };
}
