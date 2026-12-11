// Carga por Excel contra la base (docs/modulos/catalogo.md, sección 7). Las reglas están en
// `importacion.ts` (puras); aquí se carga lo que ya existe y se escribe todo o nada.
import { obtenerDb } from "@aspire/db";
import type { PUBLICOS_PRODUCTO } from "@aspire/db/schema";
import {
  categoria,
  codigoBarras,
  color,
  grupoTalla,
  listaPrecio,
  marca,
  deporte,
  productoDeporte,
  producto,
  sku,
  talla,
} from "@aspire/db/schema";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { autorizar, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { registrarAuditoria } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import { tipoCodigoBarras } from "./codigos";
import {
  leerHoja,
  MAX_FILAS_IMPORTACION,
  validarImportacion,
  type Celda,
  type ContextoImportacion,
  type FilaImportacion,
  type VistaImportacion,
} from "./importacion";
import { siguienteCodigoInterno, traducirDuplicados, type Tx } from "./productos";
import { publicarEnWebEn } from "./publicacion-web";
import { guardarEscalasEn } from "./servicio-precios";

type Lector = Tx | ReturnType<typeof obtenerDb>;

/** Lo que entrega el lector del .xlsx. Tope holgado: las filas en blanco no cuentan. */
const esquemaHoja = z
  .array(
    z.array(z.union([z.string().max(1000), z.number(), z.boolean(), z.date(), z.null()])).max(60),
  )
  .max(MAX_FILAS_IMPORTACION * 3, "El archivo tiene demasiadas filas.");

export interface ResultadoImportacion {
  productosCreados: number;
  skusCreados: number;
  omitidos: number;
}

async function cargarContexto(
  db: Lector,
  filas: readonly FilaImportacion[],
  puedeCambiarPrecios: boolean,
): Promise<ContextoImportacion> {
  const codigos = [...new Set(filas.flatMap((f) => f.valores.codigoProducto?.toUpperCase() ?? []))];
  const barras = [...new Set(filas.flatMap((f) => f.valores.codigoBarras ?? []))];

  const cats = await db
    .select({
      id: categoria.id,
      padreId: categoria.padreId,
      nombre: categoria.nombre,
      activo: categoria.activo,
    })
    .from(categoria)
    .orderBy(asc(categoria.nombre));
  const marcas = await db
    .select({ id: marca.id, nombre: marca.nombre, activo: marca.activo })
    .from(marca);
  const deportes = await db
    .select({ id: deporte.id, nombre: deporte.nombre, activo: deporte.activo })
    .from(deporte);
  const grupos = await db
    .select({ id: grupoTalla.id, codigo: grupoTalla.codigo, nombre: grupoTalla.nombre })
    .from(grupoTalla)
    .where(eq(grupoTalla.activo, true));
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
  const colores = await db
    .select({
      id: color.id,
      nombre: color.nombre,
      abreviatura: color.abreviatura,
      activo: color.activo,
    })
    .from(color);
  const productos = codigos.length
    ? await db
        .select({
          id: producto.id,
          codigo: producto.codigo,
          nombre: producto.nombre,
          categoriaId: producto.categoriaId,
          marcaId: producto.marcaId,
          grupoTallaId: producto.grupoTallaId,
          publico: producto.publico,
        })
        .from(producto)
        .where(inArray(producto.codigo, codigos))
    : [];
  const skus = productos.length
    ? await db
        .select({
          productoId: sku.productoId,
          tallaId: sku.tallaId,
          colorId: sku.colorId,
          codigoSku: sku.codigoSku,
        })
        .from(sku)
        .where(
          inArray(
            sku.productoId,
            productos.map((p) => p.id),
          ),
        )
    : [];
  const deportesDeProductos = productos.length
    ? await db
        .select({ productoId: productoDeporte.productoId, deporteId: productoDeporte.deporteId })
        .from(productoDeporte)
        .where(
          inArray(
            productoDeporte.productoId,
            productos.map((p) => p.id),
          ),
        )
    : [];
  const usados = barras.length
    ? await db
        .select({ codigo: codigoBarras.codigo })
        .from(codigoBarras)
        .where(inArray(codigoBarras.codigo, barras))
    : [];

  return {
    categorias: cats
      .filter((c) => c.padreId === null)
      .map((r) => ({
        id: r.id,
        nombre: r.nombre,
        activo: r.activo,
        hijas: cats
          .filter((c) => c.padreId === r.id)
          .map(({ id, nombre, activo }) => ({ id, nombre, activo })),
      })),
    marcas,
    deportes,
    grupos: grupos.map((g) => ({
      ...g,
      tallas: tallas.filter((t) => t.grupoId === g.id).map(({ grupoId: _, ...t }) => t),
    })),
    colores,
    productos: productos.map((p) => ({
      ...p,
      deporteIds: deportesDeProductos.filter((d) => d.productoId === p.id).map((d) => d.deporteId),
      skus: skus.filter((s) => s.productoId === p.id).map(({ productoId: _, ...s }) => s),
    })),
    codigosBarras: new Set(usados.map((u) => u.codigo)),
    puedeCambiarPrecios,
  };
}

async function armarVista(db: Lector, actor: Actor, entrada: unknown): Promise<VistaImportacion> {
  const hoja: Celda[][] = esquemaHoja.parse(entrada);
  const lectura = leerHoja(hoja);
  const contexto = await cargarContexto(
    db,
    lectura.filas,
    puedeEnAlgunLocal(actor, "precios.gestionar"),
  );
  const vista = validarImportacion(lectura.filas, contexto);
  const errores = [...lectura.errores, ...vista.errores].sort(
    (a, b) => (a.fila ?? 0) - (b.fila ?? 0),
  );
  return { ...vista, errores };
}

/**
 * Quien puede importar productos. La acción del servidor la llama ANTES de leer el archivo:
 * descomprimir un .xlsx cuesta memoria y CPU, y no debe hacerlo quien no tiene permiso.
 */
export function autorizarImportacion(actor: Actor): void {
  autorizar(actor, "catalogo.gestionar");
}

/** Vista previa: no escribe nada. */
export async function previsualizarImportacion(
  actor: Actor,
  hoja: unknown,
): Promise<VistaImportacion> {
  autorizar(actor, "catalogo.gestionar");
  return armarVista(obtenerDb(), actor, hoja);
}

/**
 * Vuelve a validar el archivo dentro de la transacción y lo carga entero. Con un solo
 * error no se escribe nada.
 */
export async function confirmarImportacion(
  actor: Actor,
  hoja: unknown,
  ip: string | null,
): Promise<ResultadoImportacion> {
  autorizar(actor, "catalogo.gestionar");
  try {
    return await obtenerDb().transaction(async (tx) => {
      const vista = await armarVista(tx, actor, hoja);
      if (vista.errores.length > 0) {
        throw new ErrorDeNegocio(
          "IMPORTACION_CON_ERRORES",
          `El archivo tiene ${String(vista.errores.length)} errores: corrígelos y vuelve a subirlo.`,
        );
      }

      const conPrecio = vista.productos.some((p) => p.skus.some((s) => s.escalas.length > 0));
      let listaBaseId: string | null = null;
      if (conPrecio) {
        autorizar(actor, "precios.gestionar");
        const [base] = await tx
          .select({ id: listaPrecio.id })
          .from(listaPrecio)
          .where(eq(listaPrecio.tipo, "base"));
        if (!base) throw new Error("No existe la lista base: corre pnpm db:seed.");
        listaBaseId = base.id;
      }

      let productosCreados = 0;
      let skusCreados = 0;
      for (const p of vista.productos) {
        let productoId = p.existenteId;
        if (productoId === null) {
          const [nuevo] = await tx
            .insert(producto)
            .values({
              codigo: p.codigo,
              nombre: p.nombre,
              descripcion: null,
              categoriaId: p.categoriaId,
              marcaId: p.marcaId,
              grupoTallaId: p.grupoTallaId,
              publico: p.publico as (typeof PUBLICOS_PRODUCTO)[number],
              enLiquidacion: p.enLiquidacion,
              createdBy: actor.id,
            })
            .returning({ id: producto.id });
          if (!nuevo) throw new Error("No se pudo crear el producto.");
          if (p.deporteIds.length > 0) {
            await tx
              .insert(productoDeporte)
              .values(p.deporteIds.map((deporteId) => ({ productoId: nuevo.id, deporteId })));
          }
          productoId = nuevo.id;
          productosCreados++;
        }

        for (const s of p.skus) {
          const [creado] = await tx
            .insert(sku)
            .values({
              productoId,
              codigoSku: s.codigoSku,
              tallaId: s.tallaId,
              colorId: s.colorId,
              createdBy: actor.id,
            })
            .returning({ id: sku.id });
          if (!creado) throw new Error("No se pudo crear el SKU.");
          await tx.insert(codigoBarras).values({
            skuId: creado.id,
            codigo: s.codigoBarras ?? (await siguienteCodigoInterno(tx)),
            tipo: s.codigoBarras === null ? "interno" : tipoCodigoBarras(s.codigoBarras),
            principal: true,
            createdBy: actor.id,
          });
          if (listaBaseId !== null && s.escalas.length > 0) {
            await guardarEscalasEn(tx, actor, listaBaseId, creado.id, s.escalas, ip);
          }
          skusCreados++;
        }

        await registrarAuditoria(tx, {
          usuarioId: actor.id,
          accion: "crear",
          entidad: p.existenteId === null ? "producto" : "sku",
          entidadId: productoId,
          despues: {
            origen: "excel",
            codigo: p.codigo,
            ...(p.existenteId === null
              ? {
                  nombre: p.nombre,
                  categoriaId: p.categoriaId,
                  marcaId: p.marcaId,
                  grupoTallaId: p.grupoTallaId,
                  publico: p.publico,
                  deporteIds: p.deporteIds,
                  publicarWeb: p.publicar,
                  enLiquidacion: p.enLiquidacion,
                }
              : {}),
            skus: p.skus.map((s) => ({
              codigoSku: s.codigoSku,
              codigoBarras: s.codigoBarras,
              escalas: s.escalas,
            })),
          },
          ip,
        });
        // Con sus SKU y precios ya guardados, para que la tienda reciba el producto completo.
        if (p.existenteId === null && p.publicar) {
          await publicarEnWebEn(tx, actor, productoId, true, ip);
        }
      }

      return { productosCreados, skusCreados, omitidos: vista.omitidos.length };
    });
  } catch (error) {
    traducirDuplicados(error);
  }
}
