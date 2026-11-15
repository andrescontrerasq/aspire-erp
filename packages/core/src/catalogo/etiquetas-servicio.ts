// Etiquetas contra la base (docs/modulos/catalogo.md, sección 8). Las reglas están en
// `etiquetas.ts` (puras); aquí se leen los SKUs, su precio base, su código y el tamaño.
import { obtenerDb } from "@aspire/db";
import {
  codigoBarras,
  color,
  empresa,
  listaPrecio,
  precio,
  producto,
  sku,
  talla,
} from "@aspire/db/schema";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { autorizar, ErrorNoAutorizado, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import {
  armarEtiquetas,
  esquemaFormatoEtiqueta,
  MAX_ETIQUETAS_POR_IMPRESION,
  type FormatoEtiqueta,
  type ResultadoEtiquetas,
  type SkuParaEtiqueta,
} from "./etiquetas";

const FORMATO_POR_DEFECTO: FormatoEtiqueta = {
  anchoMm: 50,
  altoMm: 25,
  columnas: 1,
  margenMm: 0,
  separacionMm: 0,
};

const esquemaPedido = z
  .array(z.object({ skuId: z.uuid("Uno de los SKUs pedidos no es válido."), copias: z.number() }))
  .max(MAX_ETIQUETAS_POR_IMPRESION, "Demasiados SKUs en una impresión.");

/**
 * Imprimir etiquetas: admin y operaciones en todas las tiendas, la encargada en la suya.
 * La etiqueta no depende de la tienda (el precio es el mismo en todas): basta con tener
 * el permiso en algún local.
 */
function autorizarImpresion(actor: Actor): void {
  if (!puedeEnAlgunLocal(actor, "etiquetas.imprimir")) {
    throw new ErrorNoAutorizado("etiquetas.imprimir", "rol");
  }
}

type Lector = Pick<ReturnType<typeof obtenerDb>, "select">;

const columnasFormato = {
  anchoMm: empresa.etiquetaAnchoMm,
  altoMm: empresa.etiquetaAltoMm,
  columnas: empresa.etiquetaColumnas,
  margenMm: empresa.etiquetaMargenMm,
  separacionMm: empresa.etiquetaSeparacionMm,
};

async function leerFormato(db: Lector): Promise<FormatoEtiqueta> {
  const [fila] = await db.select(columnasFormato).from(empresa);
  return fila ?? FORMATO_POR_DEFECTO;
}

/** Formato del rollo configurado en Empresa (50 × 25 mm, 1 columna si aún no hay empresa). */
export async function obtenerFormatoEtiqueta(actor: Actor): Promise<FormatoEtiqueta> {
  if (!puedeEnAlgunLocal(actor, "maestros.gestionar")) autorizarImpresion(actor);
  return leerFormato(obtenerDb());
}

/** Cambia el formato del rollo. Solo el admin (maestros); queda en la auditoría. */
export async function guardarFormatoEtiqueta(
  actor: Actor,
  entrada: FormatoEtiqueta,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "maestros.gestionar");
  const datos = esquemaFormatoEtiqueta.parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select({ id: empresa.id, ...columnasFormato })
      .from(empresa)
      .for("update");
    if (!antes) {
      throw new ErrorDeNegocio(
        "EMPRESA_REQUERIDA",
        "Primero guarda los datos de la empresa; luego, el formato de las etiquetas.",
      );
    }
    await tx
      .update(empresa)
      .set({
        etiquetaAnchoMm: datos.anchoMm,
        etiquetaAltoMm: datos.altoMm,
        etiquetaColumnas: datos.columnas,
        etiquetaMargenMm: datos.margenMm,
        etiquetaSeparacionMm: datos.separacionMm,
      })
      .where(eq(empresa.id, antes.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "empresa",
      entidadId: antes.id,
      antes: {
        etiqueta: {
          anchoMm: antes.anchoMm,
          altoMm: antes.altoMm,
          columnas: antes.columnas,
          margenMm: antes.margenMm,
          separacionMm: antes.separacionMm,
        },
      },
      despues: { etiqueta: datos },
      ip,
    });
  });
}

/**
 * El precio vigente de la lista base por unidad (el que va en la etiqueta), de cada SKU que lo
 * tenga. Lo usan también otros módulos (compras) para mostrar qué se va a imprimir.
 */
export async function leerPreciosBase(
  db: Lector,
  skuIds: readonly string[],
): Promise<{ skuId: string; precio: string }[]> {
  if (skuIds.length === 0) return [];
  return db
    .select({ skuId: precio.skuId, precio: precio.precio })
    .from(precio)
    .innerJoin(listaPrecio, eq(listaPrecio.id, precio.listaPrecioId))
    .where(
      and(
        eq(listaPrecio.tipo, "base"),
        inArray(precio.skuId, [...skuIds]),
        eq(precio.cantidadMinima, 1),
        isNull(precio.vigenteHasta),
      ),
    );
}

/** Etiquetas listas para imprimir, más el tamaño del rollo y lo que no se puede imprimir. */
export async function prepararEtiquetas(
  actor: Actor,
  entrada: unknown,
): Promise<ResultadoEtiquetas & { formato: FormatoEtiqueta }> {
  autorizarImpresion(actor);
  const pedido = esquemaPedido.parse(entrada);
  const db = obtenerDb();
  const formato = await leerFormato(db);
  const ids = [...new Set(pedido.map((p) => p.skuId))];

  const filas = ids.length
    ? await db
        .select({
          id: sku.id,
          codigoSku: sku.codigoSku,
          nombre: producto.nombre,
          talla: talla.nombre,
          color: color.nombre,
          skuActivo: sku.activo,
          productoActivo: producto.activo,
        })
        .from(sku)
        .innerJoin(producto, eq(producto.id, sku.productoId))
        .leftJoin(talla, eq(talla.id, sku.tallaId))
        .leftJoin(color, eq(color.id, sku.colorId))
        .where(inArray(sku.id, ids))
    : [];
  const precios = await leerPreciosBase(db, ids);
  const codigos = ids.length
    ? await db
        .select({ skuId: codigoBarras.skuId, codigo: codigoBarras.codigo, tipo: codigoBarras.tipo })
        .from(codigoBarras)
        .where(and(inArray(codigoBarras.skuId, ids), eq(codigoBarras.principal, true)))
    : [];

  const precioDe = new Map(precios.map((p) => [p.skuId, p.precio]));
  const codigoDe = new Map(codigos.map((c) => [c.skuId, { codigo: c.codigo, tipo: c.tipo }]));
  const skus: SkuParaEtiqueta[] = filas.map((f) => ({
    id: f.id,
    codigoSku: f.codigoSku,
    nombre: f.nombre,
    talla: f.talla,
    color: f.color,
    activo: f.skuActivo && f.productoActivo,
    precioBase: precioDe.get(f.id) ?? null,
    codigoPrincipal: codigoDe.get(f.id) ?? null,
  }));

  return { ...armarEtiquetas(pedido, skus, formato), formato };
}
