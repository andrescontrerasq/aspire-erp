// Catálogo hacia la tienda web (docs/modulos/tienda.md, secciones 4.1 y 4.5; entrega W1b3a).
//
// Cada función arma el estado COMPLETO de una entidad y lo escribe en el `outbox` dentro de la
// transacción del cambio (`encolarEvento`). El catálogo arma su propio payload: `tienda` no
// importa este módulo. Solo viajan datos de catálogo; nunca códigos de barras, costos ni
// proveedores (sección 7).
//
// Un producto se publica con la casilla «Publicar en la web» (punto 2, desmarcada por defecto):
// solo uno marcado emite eventos de producto, precio y disponibilidad. Marcas y categorías se
// publican siempre.
import { obtenerDb } from "@aspire/db";
import {
  categoria,
  color,
  grupoTalla,
  listaPrecio,
  marca,
  precio,
  producto,
  sku,
  talla,
} from "@aspire/db/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { autorizar, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { actualizarDisponibilidadWeb } from "../inventario/disponibilidad-web";
import { encolarEvento } from "../tienda";
import type { Tx } from "./productos";
import { skusPublicadosEnWeb } from "./web-lectura";

// ── Producto ────────────────────────────────────────────────────────────────

/**
 * Escribe el evento `producto` con todos sus SKU. Solo si el producto está publicado, salvo
 * `aunNoPublicado` (al retirarlo, para que la tienda lo oculte). Devuelve si emitió.
 */
export async function emitirProductoWeb(
  tx: Tx,
  productoId: string,
  opciones: { aunNoPublicado?: boolean } = {},
): Promise<boolean> {
  const [p] = await tx
    .select({
      codigo: producto.codigo,
      nombre: producto.nombre,
      descripcion: producto.descripcion,
      categoriaId: producto.categoriaId,
      marcaId: producto.marcaId,
      grupo: grupoTalla.codigo,
      publicado: producto.publicadoWeb,
    })
    .from(producto)
    .leftJoin(grupoTalla, eq(grupoTalla.id, producto.grupoTallaId))
    .where(eq(producto.id, productoId));
  if (!p || (!p.publicado && !opciones.aunNoPublicado)) return false;

  const skus = await tx
    .select({
      id: sku.id,
      codigo: sku.codigoSku,
      activo: sku.activo,
      tallaNombre: talla.nombre,
      tallaOrden: talla.orden,
      colorId: color.id,
      colorNombre: color.nombre,
      colorHex: color.hex,
    })
    .from(sku)
    .leftJoin(talla, eq(talla.id, sku.tallaId))
    .leftJoin(color, eq(color.id, sku.colorId))
    .where(eq(sku.productoId, productoId))
    .orderBy(asc(talla.orden), asc(sku.codigoSku));

  await encolarEvento(tx, {
    tipo: "producto",
    entidadId: productoId,
    datos: {
      codigo: p.codigo,
      nombre: p.nombre,
      descripcion: p.descripcion,
      subcategoria_id: p.categoriaId,
      marca_id: p.marcaId,
      grupo_tallas: p.grupo,
      publicado: p.publicado,
      // Provisional hasta la entrega D4 (2026-11-29): aún no existen deportes, público ni fecha.
      deportes: [],
      publico: "unisex",
      publicado_desde: null,
      skus: skus.map((s) => ({
        id: s.id,
        codigo: s.codigo,
        talla: s.tallaNombre === null ? null : { nombre: s.tallaNombre, orden: s.tallaOrden ?? 0 },
        color:
          s.colorId === null || s.colorNombre === null
            ? null
            : { id: s.colorId, nombre: s.colorNombre, hex: s.colorHex },
        activo: s.activo,
      })),
      // Las fotos llegan con su propia entrega (sección 4.7).
      fotos_principales: [],
    },
  });
  return true;
}

/** Precio con IGV desde 1 unidad de la lista base, el único que ve la web (punto 3). */
export async function emitirPrecioWeb(tx: Tx, skuId: string, precioTexto: string): Promise<void> {
  if (!(await skusPublicadosEnWeb(tx, [skuId])).has(skuId)) return;
  await encolarEvento(tx, {
    tipo: "precio",
    entidadId: skuId,
    datos: { precio: precioTexto, precio_anterior: null }, // provisional hasta D4
  });
}

async function preciosBaseDelProducto(
  tx: Tx,
  productoId: string,
): Promise<{ skuId: string; precio: string }[]> {
  return tx
    .select({ skuId: sku.id, precio: precio.precio })
    .from(precio)
    .innerJoin(sku, eq(sku.id, precio.skuId))
    .innerJoin(listaPrecio, eq(listaPrecio.id, precio.listaPrecioId))
    .where(
      and(
        eq(sku.productoId, productoId),
        eq(listaPrecio.tipo, "base"),
        eq(precio.cantidadMinima, 1),
        isNull(precio.vigenteHasta),
      ),
    );
}

/**
 * Marca o retira el producto de la web. Al publicar, la tienda recibe el producto, el precio de
 * cada SKU y su disponibilidad; al retirar, el producto una sola vez con `publicado = false`.
 * Exige que el producto esté activo y tenga precio base.
 */
export async function publicarEnWeb(
  actor: Actor,
  productoId: string,
  publicado: boolean,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "catalogo.gestionar");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({ activo: producto.activo, publicado: producto.publicadoWeb })
      .from(producto)
      .where(eq(producto.id, productoId))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("PRODUCTO_NO_EXISTE", "Ese producto no existe.");
    if (antes.publicado === publicado) return;

    const precios = publicado ? await preciosBaseDelProducto(tx, productoId) : [];
    if (publicado) {
      if (!antes.activo) {
        throw new ErrorDeNegocio("PRODUCTO_INACTIVO", "Reactiva primero el producto.");
      }
      if (precios.length === 0) {
        throw new ErrorDeNegocio(
          "PUBLICAR_SIN_PRECIO",
          "Ponle precio base al producto antes de publicarlo en la web.",
        );
      }
    }

    await tx.update(producto).set({ publicadoWeb: publicado }).where(eq(producto.id, productoId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "producto",
      entidadId: productoId,
      antes: { publicadoWeb: !publicado },
      despues: { publicadoWeb: publicado },
      ip,
    });

    await emitirProductoWeb(tx, productoId, { aunNoPublicado: true });
    if (!publicado) return;
    for (const p of precios) await emitirPrecioWeb(tx, p.skuId, p.precio);
    const skus = await tx.select({ id: sku.id }).from(sku).where(eq(sku.productoId, productoId));
    await actualizarDisponibilidadWeb(
      tx,
      skus.map((s) => s.id),
      { forzar: true },
    );
  });
}

// ── Marca y categoría ───────────────────────────────────────────────────────

export async function emitirMarcaWeb(tx: Tx, marcaId: string): Promise<void> {
  const [m] = await tx
    .select({ nombre: marca.nombre, activo: marca.activo })
    .from(marca)
    .where(eq(marca.id, marcaId));
  if (!m) return;
  await encolarEvento(tx, {
    tipo: "marca",
    entidadId: marcaId,
    datos: { nombre: m.nombre, activo: m.activo },
  });
}

/**
 * Escribe el evento de la categoría. Su `orden` es su lugar entre las hermanas (mismo padre) por
 * nombre. Con `incluirSiguientes`, también las hermanas que quedan después, porque su lugar cambió
 * (al crear una categoría nueva).
 */
export async function emitirCategoriaWeb(
  tx: Tx,
  categoriaId: string,
  opciones: { incluirSiguientes?: boolean } = {},
): Promise<void> {
  const [c] = await tx
    .select({ padreId: categoria.padreId })
    .from(categoria)
    .where(eq(categoria.id, categoriaId));
  if (!c) return;

  const hermanas = await tx
    .select({ id: categoria.id, nombre: categoria.nombre, activo: categoria.activo })
    .from(categoria)
    .where(c.padreId === null ? isNull(categoria.padreId) : eq(categoria.padreId, c.padreId));
  hermanas.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  const lugar = hermanas.findIndex((h) => h.id === categoriaId);
  const aEmitir = hermanas
    .map((h, orden) => ({ ...h, orden }))
    .filter((h) => h.orden === lugar || (opciones.incluirSiguientes === true && h.orden > lugar));
  for (const h of aEmitir) {
    await encolarEvento(tx, {
      tipo: "categoria",
      entidadId: h.id,
      datos: { nombre: h.nombre, padre_id: c.padreId, orden: h.orden, activo: h.activo },
    });
  }
}
