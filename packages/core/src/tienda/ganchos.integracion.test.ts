// Ganchos de la frontera con la tienda contra PostgreSQL (docs/modulos/tienda.md, secciones 4.1,
// 4.5 y 4.6; entrega W1b3a): catálogo, precios e inventario escriben su evento en el `outbox`
// dentro de la misma transacción que el cambio, y solo si el producto está publicado en la web.
// Se corren con `pnpm test:integracion`.
//
// El `outbox` es de toda la base: cada prueba usa entidades propias, lee solo sus eventos y, al
// terminar, deja lo suyo como `enviado` para que ningún publicador real lo mande a una tienda.
import { esquemaEvento } from "@aspire/contratos";
import { cerrarDb, obtenerDb } from "@aspire/db";
import { marca, outbox, producto, registroAuditoria, reservaStock, sku } from "@aspire/db/schema";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { obtenerActor, prepararUsuarioDePrueba, type ActorConDatos } from "../acceso/servicio";
import {
  agregarSkus,
  cambiarEstadoProducto,
  cambiarEstadoSku,
  crearProducto,
  editarProducto,
} from "../catalogo/productos";
import {
  cambiarEstadoCategoria,
  cambiarEstadoDeporte,
  cambiarEstadoValor,
  crearCategoria,
  crearDeporte,
  editarDeporte,
  crearMarca,
  listarCategorias,
  listarColores,
  listarGruposTalla,
} from "../catalogo/maestros";
import { COLUMNAS_IMPORTACION, COLUMNAS_OPCIONALES_IMPORTACION } from "../catalogo/importacion";
import { confirmarImportacion } from "../catalogo/importacion-servicio";
import { emitirProductoWeb, marcarEnLiquidacion, publicarEnWeb } from "../catalogo/publicacion-web";
import { guardarEscalas, guardarEscalasEn, obtenerListaBase } from "../catalogo/servicio-precios";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { cambiarEstadoLocal } from "../maestros";
import { codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { crearTiendaDePrueba } from "../pruebas/tienda";
import { registrarVenta } from "../ventas/servicio-venta";
import { paginaInstantanea } from "./servicio-api";
import { leerNivelWeb } from "./servicio-outbox";

let admin: ActorConDatos;
let vendedora: ActorConDatos;
let operaciones: ActorConDatos;
let token: string;
let almacenTda2: string;
const usadas = new Set<string>();

beforeAll(async () => {
  const ctx = await prepararPos("it.ganchos");
  ({ admin, vendedora } = ctx);
  const operacionesId = await prepararUsuarioDePrueba({
    nombre: "IT ganchos operaciones",
    usuario: "it.ganchos.operaciones",
    rol: "operaciones",
    locales: [],
    localesPorCodigo: [],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const actorOperaciones = await obtenerActor(operacionesId);
  if (!actorOperaciones) throw new Error("No se creó el usuario de operaciones.");
  operaciones = actorOperaciones;
  almacenTda2 = ctx.almacenTda2;
  ({ token } = await cajaLista());
});

afterAll(async () => {
  // Nada de lo que crearon estas pruebas debe llegar a una tienda real.
  if (usadas.size > 0) {
    await obtenerDb()
      .update(outbox)
      .set({ estado: "enviado", enviadoEn: new Date() })
      .where(and(inArray(outbox.entidadId, [...usadas]), eq(outbox.estado, "pendiente")));
  }
  await cerrarDb();
});

const db = () => obtenerDb();

function usar(...ids: string[]): void {
  for (const id of ids) usadas.add(id);
}

interface EventoLeido {
  tipo: string;
  entidadId: string;
  version: bigint;
  /** El sobre completo, ya validado contra el contrato. */
  datos: Record<string, unknown>;
}

/** Los eventos de esas entidades, en orden de version. Falla si alguno no cumple el contrato. */
async function eventosDe(...ids: string[]): Promise<EventoLeido[]> {
  const filas = await db()
    .select()
    .from(outbox)
    .where(inArray(outbox.entidadId, ids))
    .orderBy(asc(outbox.version));
  return filas.map((f) => {
    const sobre = esquemaEvento.safeParse({
      id: f.id,
      tipo: f.tipo,
      entidad_id: f.entidadId,
      version: f.version,
      ocurrido_en: f.createdAt.toISOString(),
      esquema: f.esquema,
      datos: f.datos,
    });
    expect(sobre.success, `El evento ${f.tipo} de ${f.entidadId} no cumple el contrato`).toBe(true);
    return {
      tipo: f.tipo,
      entidadId: f.entidadId,
      version: BigInt(f.version),
      datos: sobre.data as unknown as Record<string, unknown>,
    };
  });
}

const deTipo = (eventos: EventoLeido[], tipo: string) => eventos.filter((e) => e.tipo === tipo);

interface ProductoWeb {
  id: string;
  skuIds: string[];
  /** Una talla del mismo grupo que todavía no tiene SKU, para `agregarSkus`. */
  tallaLibreId: string;
  colorId: string;
}

/**
 * Un producto de verdad (por `crearProducto`) con 2 SKU, precio base 59.90 y sin publicar. Con
 * `publicarWeb`, marca la casilla del alta (entrega 1.4).
 */
async function crearProductoNuevo(
  opciones: {
    publicarWeb?: boolean;
    precioBase?: string | null;
    codigo?: string;
    enLiquidacion?: boolean;
  } = {},
): Promise<ProductoWeb> {
  const grupos = await listarGruposTalla(admin);
  const grupo = grupos.find((g) => g.tallas.filter((t) => t.activo).length >= 3);
  const color = (await listarColores(admin)).find((c) => c.activo);
  // Un producto va en una categoría hoja: una subcategoría, o una raíz que no tiene hijas.
  const hojas = (await listarCategorias(admin))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]));
  const categoria = hojas[0];
  if (!grupo || !color || !categoria)
    throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
  const tallas = grupo.tallas.filter((t) => t.activo);
  const codigo = opciones.codigo ?? `IT${randomBytes(5).toString("hex").toUpperCase()}`;

  const id = await crearProducto(
    admin,
    {
      codigo,
      nombre: `Producto web ${codigo}`,
      descripcion: null,
      categoriaId: categoria.id,
      marcaId: null,
      grupoTallaId: grupo.id,
      tallaIds: tallas.slice(0, 2).map((t) => t.id),
      colorIds: [color.id],
      generarCodigos: true,
      precioBase: opciones.precioBase === undefined ? "59.90" : opciones.precioBase,
      publicarWeb: opciones.publicarWeb,
      enLiquidacion: opciones.enLiquidacion,
    },
    null,
  );
  const skus = await db().select({ id: sku.id }).from(sku).where(eq(sku.productoId, id));
  usar(id, ...skus.map((s) => s.id));
  return {
    id,
    skuIds: skus.map((s) => s.id),
    tallaLibreId: tallas[2]?.id ?? "",
    colorId: color.id,
  };
}

/** Un producto ya publicado en la web. */
async function crearProductoPublicado(): Promise<ProductoWeb> {
  const p = await crearProductoNuevo();
  await publicarEnWeb(admin, p.id, true, null);
  return p;
}

async function productoDe(skuId: string): Promise<string> {
  const [fila] = await db().select({ id: sku.productoId }).from(sku).where(eq(sku.id, skuId));
  if (!fila) throw new Error("No existe el SKU de prueba.");
  usar(skuId, fila.id);
  return fila.id;
}

// ── Casilla «Publicar» en el alta y en el Excel (entrega 1.4) ──────────────

describe("casilla «Publicar» en el alta y en el Excel (entrega 1.4)", () => {
  it("el alta con la casilla marcada publica y emite producto, precios y disponibilidad", async () => {
    const p = await crearProductoNuevo({ publicarWeb: true });
    const [fila] = await db()
      .select({ publicado: producto.publicadoWeb, desde: producto.publicadoDesde })
      .from(producto)
      .where(eq(producto.id, p.id));
    expect(fila?.publicado).toBe(true);
    expect(fila?.desde).not.toBeNull();

    const eventos = await eventosDe(p.id, ...p.skuIds);
    const productos = deTipo(eventos, "producto");
    expect(productos).toHaveLength(1);
    const datos = productos[0]?.datos.datos as { publicado: boolean; skus: { id: string }[] };
    expect(datos.publicado).toBe(true);
    expect(datos.skus.map((s) => s.id).sort()).toEqual([...p.skuIds].sort());
    expect(
      deTipo(eventos, "precio")
        .map((e) => e.entidadId)
        .sort(),
    ).toEqual([...p.skuIds].sort());
    expect(
      deTipo(eventos, "disponibilidad")
        .map((e) => e.entidadId)
        .sort(),
    ).toEqual([...p.skuIds].sort());
  });

  it("el alta con la casilla marcada y sin precio no crea nada", async () => {
    const codigo = `IT${randomBytes(5).toString("hex").toUpperCase()}`;
    expect(
      await codigoDe(crearProductoNuevo({ publicarWeb: true, precioBase: null, codigo })),
    ).toBe("PUBLICAR_SIN_PRECIO");
    const filas = await db()
      .select({ id: producto.id })
      .from(producto)
      .where(eq(producto.codigo, codigo));
    expect(filas).toHaveLength(0);
  });

  it("el Excel con «Publicar» = Sí carga el producto publicado y emite sus eventos", async () => {
    const grupos = await listarGruposTalla(admin);
    const grupo = grupos.find((g) => g.tallas.filter((t) => t.activo).length >= 2);
    const color = (await listarColores(admin)).find((c) => c.activo);
    const rutas = (await listarCategorias(admin))
      .filter((c) => c.activo)
      .flatMap((c) =>
        c.hijas.length > 0
          ? c.hijas.filter((h) => h.activo).map((h) => `${c.nombre} > ${h.nombre}`)
          : [c.nombre],
      );
    if (!grupo || !color || !rutas[0])
      throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
    const tallas = grupo.tallas.filter((t) => t.activo).slice(0, 2);
    const codigo = `IT${randomBytes(5).toString("hex").toUpperCase()}`;
    const encabezados = [
      ...COLUMNAS_IMPORTACION.map((c) => c.encabezado),
      ...COLUMNAS_OPCIONALES_IMPORTACION.map((c) => c.encabezado),
    ];
    const filaExcel = (tallaNombre: string) => {
      const valores: Record<string, string | undefined> = {
        "Código de producto": codigo,
        Nombre: `Producto Excel ${codigo}`,
        Categoría: rutas[0],
        "Grupo de tallas": grupo.nombre,
        Talla: tallaNombre,
        Color: color.nombre,
        Precio: "79.90",
        Publicar: "Sí",
      };
      return encabezados.map((e) => valores[e] ?? null);
    };

    const resultado = await confirmarImportacion(
      admin,
      [encabezados, ...tallas.map((t) => filaExcel(t.nombre))],
      null,
    );
    expect(resultado).toMatchObject({ productosCreados: 1, skusCreados: 2 });

    const [fila] = await db()
      .select({ id: producto.id, publicado: producto.publicadoWeb })
      .from(producto)
      .where(eq(producto.codigo, codigo));
    if (!fila) throw new Error("No se creó el producto del Excel.");
    expect(fila.publicado).toBe(true);
    const skuIds = (
      await db().select({ id: sku.id }).from(sku).where(eq(sku.productoId, fila.id))
    ).map((s) => s.id);
    usar(fila.id, ...skuIds);

    const eventos = await eventosDe(fila.id, ...skuIds);
    expect(deTipo(eventos, "producto")).toHaveLength(1);
    for (const e of deTipo(eventos, "precio")) {
      expect(e.datos.datos).toEqual({ precio: "79.90", precio_anterior: null });
    }
    expect(deTipo(eventos, "precio")).toHaveLength(2);
    expect(deTipo(eventos, "disponibilidad")).toHaveLength(2);
  });
});

// ── publicarEnWeb ───────────────────────────────────────────────────────────

describe("publicarEnWeb (punto 2: casilla «Publicar en la web»)", () => {
  it("un producto nuevo no se publica y no emite nada", async () => {
    const p = await crearProductoNuevo();
    const [fila] = await db()
      .select({ publicado: producto.publicadoWeb })
      .from(producto)
      .where(eq(producto.id, p.id));
    expect(fila?.publicado).toBe(false);
    expect(await eventosDe(p.id, ...p.skuIds)).toHaveLength(0);
  });

  it("al publicar emite el producto con sus SKU, el precio y la disponibilidad de cada uno", async () => {
    const p = await crearProductoNuevo();
    await publicarEnWeb(admin, p.id, true, null);

    const eventos = await eventosDe(p.id, ...p.skuIds);
    const productos = deTipo(eventos, "producto");
    expect(productos).toHaveLength(1);
    const datos = productos[0]?.datos.datos as { publicado: boolean; skus: { id: string }[] };
    expect(datos.publicado).toBe(true);
    expect(datos.skus.map((s) => s.id).sort()).toEqual([...p.skuIds].sort());

    const precios = deTipo(eventos, "precio");
    expect(precios.map((e) => e.entidadId).sort()).toEqual([...p.skuIds].sort());
    for (const e of precios)
      expect(e.datos.datos).toEqual({ precio: "59.90", precio_anterior: null });

    // Sin stock cargado: la clienta ve «Agotado».
    const disp = deTipo(eventos, "disponibilidad");
    expect(disp.map((e) => e.entidadId).sort()).toEqual([...p.skuIds].sort());
    for (const e of disp) expect(e.datos.datos).toEqual({ nivel: "agotado" });
  });

  it("publicar un producto que ya está publicado no emite de nuevo", async () => {
    const p = await crearProductoPublicado();
    const antes = await eventosDe(p.id, ...p.skuIds);
    await publicarEnWeb(admin, p.id, true, null);
    expect(await eventosDe(p.id, ...p.skuIds)).toHaveLength(antes.length);
  });

  it("deja el cambio en la auditoría", async () => {
    const p = await crearProductoNuevo();
    await publicarEnWeb(admin, p.id, true, null);
    const filas = await db()
      .select()
      .from(registroAuditoria)
      .where(and(eq(registroAuditoria.entidad, "producto"), eq(registroAuditoria.entidadId, p.id)));
    const publicacion = filas.find(
      (f) => (f.despues as { publicadoWeb?: boolean } | null)?.publicadoWeb === true,
    );
    expect(publicacion).toMatchObject({ usuarioId: admin.id, accion: "modificar" });
  });

  it("solo quien gestiona el catálogo puede publicar: la vendedora no", async () => {
    const p = await crearProductoNuevo();
    expect(await codigoDe(publicarEnWeb(vendedora, p.id, true, null))).toBe("NO_AUTORIZADO");
    expect(await eventosDe(p.id, ...p.skuIds)).toHaveLength(0);
  });

  it("no publica un producto sin precio base", async () => {
    // Un producto con SKU pero sin ningún precio vigente en la lista base.
    const skuId = await skuConStock({ precio: "30.00", stock: 0, costo: "10" });
    const sinPrecio = await productoDe(skuId);
    const lista = await obtenerListaBase(admin);
    await db().execute(
      sql`update erp.precio set vigente_hasta = now() where sku_id = ${skuId} and lista_precio_id = ${lista.id}`,
    );
    expect(await codigoDe(publicarEnWeb(admin, sinPrecio, true, null))).toBe("PUBLICAR_SIN_PRECIO");
    expect(await eventosDe(sinPrecio, skuId)).toHaveLength(0);
  });

  it("no publica un producto inactivo", async () => {
    const p = await crearProductoNuevo();
    await cambiarEstadoProducto(admin, p.id, false, null);
    expect(await codigoDe(publicarEnWeb(admin, p.id, true, null))).toBe("PRODUCTO_INACTIVO");
  });

  it("retirarlo de la web emite una sola vez el producto con publicado = false", async () => {
    const p = await crearProductoPublicado();
    const antes = deTipo(await eventosDe(p.id), "producto").length;

    await publicarEnWeb(admin, p.id, false, null);
    const despues = deTipo(await eventosDe(p.id), "producto");
    expect(despues).toHaveLength(antes + 1);
    expect(despues.at(-1)?.datos.datos).toMatchObject({ publicado: false });

    // Retirarlo otra vez no emite nada.
    await publicarEnWeb(admin, p.id, false, null);
    expect(deTipo(await eventosDe(p.id), "producto")).toHaveLength(antes + 1);
  });

  it("retirado de la web, deja de emitir: editar, cambiar el precio y vender no generan eventos", async () => {
    const p = await crearProductoPublicado();
    await publicarEnWeb(admin, p.id, false, null);
    const antes = (await eventosDe(p.id, ...p.skuIds)).length;

    await editarProducto(
      admin,
      p.id,
      {
        nombre: "Nombre nuevo",
        descripcion: null,
        categoriaId: await categoriaDe(p.id),
        marcaId: null,
      },
      null,
    );
    const lista = await obtenerListaBase(admin);
    await guardarEscalas(
      admin,
      lista.id,
      p.skuIds[0] ?? "",
      [{ cantidadMinima: 1, precio: "70.00" }],
      null,
    );
    expect(await eventosDe(p.id, ...p.skuIds)).toHaveLength(antes);
  });
});

async function categoriaDe(productoId: string): Promise<string> {
  const [fila] = await db()
    .select({ id: producto.categoriaId })
    .from(producto)
    .where(eq(producto.id, productoId));
  if (!fila) throw new Error("No existe el producto.");
  return fila.id;
}

// ── precio ──────────────────────────────────────────────────────────────────

describe("precio: solo el de 1 unidad de la lista base de un producto publicado (puntos 2 y 3)", () => {
  it("cambiar el precio emite un evento con el precio nuevo, solo de ese SKU", async () => {
    const p = await crearProductoPublicado();
    const [a, b] = p.skuIds as [string, string];
    const lista = await obtenerListaBase(admin);
    const antes = deTipo(await eventosDe(a, b), "precio").length;

    await guardarEscalas(admin, lista.id, a, [{ cantidadMinima: 1, precio: "64.90" }], null);

    const precios = deTipo(await eventosDe(a, b), "precio");
    expect(precios).toHaveLength(antes + 1);
    const ultimo = precios.at(-1);
    expect(ultimo?.entidadId).toBe(a);
    expect(ultimo?.datos.datos).toEqual({ precio: "64.90", precio_anterior: null });
  });

  it("guardar el mismo precio no emite nada", async () => {
    const p = await crearProductoPublicado();
    const [a, b] = p.skuIds as [string, string];
    const lista = await obtenerListaBase(admin);
    const antes = (await eventosDe(a, b)).length;
    await guardarEscalas(admin, lista.id, a, [{ cantidadMinima: 1, precio: "59.90" }], null);
    expect(await eventosDe(a, b)).toHaveLength(antes);
  });

  it("una escala por volumen (desde 6) no emite: la web vende solo al precio desde 1 unidad", async () => {
    const p = await crearProductoPublicado();
    const [a, b] = p.skuIds as [string, string];
    const lista = await obtenerListaBase(admin);
    const antes = (await eventosDe(a, b)).length;
    await guardarEscalas(
      admin,
      lista.id,
      a,
      [
        { cantidadMinima: 1, precio: "59.90" },
        { cantidadMinima: 6, precio: "54.90" },
      ],
      null,
    );
    expect(await eventosDe(a, b)).toHaveLength(antes);
  });

  it("cambiar el precio de 1 unidad y una escala a la vez emite un solo evento", async () => {
    const p = await crearProductoPublicado();
    const [a, b] = p.skuIds as [string, string];
    const lista = await obtenerListaBase(admin);
    const antes = deTipo(await eventosDe(a, b), "precio").length;
    await guardarEscalas(
      admin,
      lista.id,
      a,
      [
        { cantidadMinima: 1, precio: "62.90" },
        { cantidadMinima: 6, precio: "55.00" },
      ],
      null,
    );
    expect(deTipo(await eventosDe(a, b), "precio")).toHaveLength(antes + 1);
  });

  it("un producto sin publicar no emite al cambiar el precio", async () => {
    const p = await crearProductoNuevo();
    const [a, b] = p.skuIds as [string, string];
    const lista = await obtenerListaBase(admin);
    await guardarEscalas(admin, lista.id, a, [{ cantidadMinima: 1, precio: "80.00" }], null);
    expect(await eventosDe(a, b)).toHaveLength(0);
  });

  it("un cambio de precio que se revierte no deja evento", async () => {
    const p = await crearProductoPublicado();
    const [a, b] = p.skuIds as [string, string];
    const lista = await obtenerListaBase(admin);
    const antes = (await eventosDe(a, b)).length;
    await expect(
      db().transaction(async (tx) => {
        await guardarEscalasEn(
          tx,
          admin,
          lista.id,
          a,
          [{ cantidadMinima: 1, precio: "99.90" }],
          null,
        );
        throw new Error("se revierte");
      }),
    ).rejects.toThrow("se revierte");
    expect(await eventosDe(a, b)).toHaveLength(antes);
  });
});

// ── producto ────────────────────────────────────────────────────────────────

describe("producto: cambios de datos, de SKU y de estado (sección 4.1)", () => {
  it("editar un producto publicado emite el producto con sus datos nuevos", async () => {
    const p = await crearProductoPublicado();
    const antes = deTipo(await eventosDe(p.id), "producto").length;
    await editarProducto(
      admin,
      p.id,
      {
        nombre: "Zapatilla editada",
        descripcion: "Nueva descripción",
        categoriaId: await categoriaDe(p.id),
        marcaId: null,
      },
      null,
    );
    const productos = deTipo(await eventosDe(p.id), "producto");
    expect(productos).toHaveLength(antes + 1);
    expect(productos.at(-1)?.datos.datos).toMatchObject({
      nombre: "Zapatilla editada",
      descripcion: "Nueva descripción",
      publicado: true,
    });
  });

  it("editar un producto sin publicar no emite nada", async () => {
    const p = await crearProductoNuevo();
    await editarProducto(
      admin,
      p.id,
      {
        nombre: "Otro nombre",
        descripcion: null,
        categoriaId: await categoriaDe(p.id),
        marcaId: null,
      },
      null,
    );
    expect(await eventosDe(p.id)).toHaveLength(0);
  });

  it("agregar SKU a un producto publicado emite el producto con todos sus SKU", async () => {
    const p = await crearProductoPublicado();
    const antes = deTipo(await eventosDe(p.id), "producto").length;
    const creados = await agregarSkus(
      admin,
      p.id,
      { tallaIds: [p.tallaLibreId], colorIds: [p.colorId], generarCodigos: true },
      null,
    );
    expect(creados).toBe(1);
    const productos = deTipo(await eventosDe(p.id), "producto");
    expect(productos).toHaveLength(antes + 1);
    const skus = (productos.at(-1)?.datos.datos as { skus: unknown[] }).skus;
    expect(skus).toHaveLength(3);
  });

  it("desactivar un SKU lo manda con activo = false", async () => {
    const p = await crearProductoPublicado();
    const [a] = p.skuIds as [string, string];
    await cambiarEstadoSku(admin, a, false, null);
    const ultimo = deTipo(await eventosDe(p.id), "producto").at(-1);
    const skus = (ultimo?.datos.datos as { skus: { id: string; activo: boolean }[] }).skus;
    expect(skus.find((s) => s.id === a)?.activo).toBe(false);
  });

  it("desactivar el producto manda todos sus SKU con activo = false", async () => {
    const p = await crearProductoPublicado();
    await cambiarEstadoProducto(admin, p.id, false, null);
    const ultimo = deTipo(await eventosDe(p.id), "producto").at(-1);
    const skus = (ultimo?.datos.datos as { skus: { activo: boolean }[] }).skus;
    expect(skus.every((s) => !s.activo)).toBe(true);
  });

  it("una edición que se revierte no deja evento", async () => {
    const p = await crearProductoPublicado();
    const antes = (await eventosDe(p.id)).length;
    await expect(
      db().transaction(async (tx) => {
        await emitirProductoWeb(tx, p.id);
        throw new Error("se revierte");
      }),
    ).rejects.toThrow("se revierte");
    expect(await eventosDe(p.id)).toHaveLength(antes);
  });
});

// ── categoría y marca ───────────────────────────────────────────────────────

describe("categoría y marca: se publican siempre, aunque no haya productos en la web", () => {
  const nombreUnico = (base: string) => `${base} ${randomBytes(4).toString("hex")}`;

  async function marcaPorNombre(nombre: string) {
    const [fila] = await db().select({ id: marca.id }).from(marca).where(eq(marca.nombre, nombre));
    if (!fila) throw new Error(`No se creó la marca ${nombre}.`);
    usar(fila.id);
    return fila.id;
  }

  it("crear una marca emite su evento", async () => {
    const nombre = nombreUnico("Marca web");
    await crearMarca(admin, { nombre }, null);
    const id = await marcaPorNombre(nombre);
    const eventos = deTipo(await eventosDe(id), "marca");
    expect(eventos).toHaveLength(1);
    expect(eventos[0]?.datos.datos).toEqual({ nombre, activo: true });
  });

  it("desactivar una marca emite su evento con activo = false", async () => {
    const nombre = nombreUnico("Marca baja");
    await crearMarca(admin, { nombre }, null);
    const id = await marcaPorNombre(nombre);
    await cambiarEstadoValor(admin, "marca", id, false, null);
    const ultimo = deTipo(await eventosDe(id), "marca").at(-1);
    expect(ultimo?.datos.datos).toEqual({ nombre, activo: false });
  });

  it("una talla o un color no tienen evento propio (viajan dentro del producto)", async () => {
    const color = (await listarColores(admin)).find((c) => c.activo);
    if (!color) throw new Error("Faltan colores: corre pnpm db:seed.");
    usar(color.id);
    await cambiarEstadoValor(admin, "color", color.id, false, null);
    await cambiarEstadoValor(admin, "color", color.id, true, null);
    expect(await eventosDe(color.id)).toHaveLength(0);
  });

  async function categoriaPorNombre(nombre: string, padreId: string | null) {
    const arbol = await listarCategorias(admin);
    const fila = padreId
      ? arbol.find((c) => c.id === padreId)?.hijas.find((h) => h.nombre === nombre)
      : arbol.find((c) => c.nombre === nombre);
    if (!fila) throw new Error(`No se creó la categoría ${nombre}.`);
    usar(fila.id);
    return fila.id;
  }

  it("crear una categoría raíz emite su evento sin padre", async () => {
    const nombre = nombreUnico("Categoría web");
    await crearCategoria(admin, { nombre, padreId: null }, null);
    const id = await categoriaPorNombre(nombre, null);
    const eventos = deTipo(await eventosDe(id), "categoria");
    expect(eventos).toHaveLength(1);
    expect(eventos[0]?.datos.datos).toMatchObject({ nombre, padre_id: null, activo: true });
  });

  it("el orden de las hermanas sale del nombre, y al crear una nueva se reenvían las que se corren", async () => {
    const padreNombre = nombreUnico("Padre orden");
    await crearCategoria(admin, { nombre: padreNombre, padreId: null }, null);
    const padreId = await categoriaPorNombre(padreNombre, null);

    await crearCategoria(admin, { nombre: "Bb", padreId }, null);
    const bb = await categoriaPorNombre("Bb", padreId);
    expect(deTipo(await eventosDe(bb), "categoria").at(-1)?.datos.datos).toMatchObject({
      padre_id: padreId,
      orden: 0,
    });

    // «Aa» va antes que «Bb»: «Bb» pasa a ser la segunda y su evento se vuelve a enviar.
    await crearCategoria(admin, { nombre: "Aa", padreId }, null);
    const aa = await categoriaPorNombre("Aa", padreId);
    expect(deTipo(await eventosDe(aa), "categoria").at(-1)?.datos.datos).toMatchObject({
      orden: 0,
    });
    expect(deTipo(await eventosDe(bb), "categoria").at(-1)?.datos.datos).toMatchObject({
      orden: 1,
    });
  });

  it("desactivar una categoría emite su evento con activo = false", async () => {
    const nombre = nombreUnico("Categoría baja");
    await crearCategoria(admin, { nombre, padreId: null }, null);
    const id = await categoriaPorNombre(nombre, null);
    await cambiarEstadoCategoria(admin, id, false, null);
    expect(deTipo(await eventosDe(id), "categoria").at(-1)?.datos.datos).toMatchObject({
      activo: false,
    });
  });
});

// ── disponibilidad por kardex ───────────────────────────────────────────────

describe("disponibilidad: el nivel se recalcula con cada movimiento del kardex (sección 4.6)", () => {
  const COSTO = "10";
  const vender = (skuId: string, cantidad: number) =>
    registrarVenta(vendedora, token, ventaSimple(skuId, cantidad, String(30 * cantidad)), null);

  /** SKU con precio 30.00 y stock en TDA2, ya publicado. La unidad guardada es 1. */
  async function publicadoConStock(stock: number): Promise<{ skuId: string; productoId: string }> {
    const skuId = await skuConStock({ precio: "30.00", stock, costo: COSTO });
    const productoId = await productoDe(skuId);
    await publicarEnWeb(admin, productoId, true, null);
    return { skuId, productoId };
  }

  async function niveles(skuId: string): Promise<string[]> {
    return deTipo(await eventosDe(skuId), "disponibilidad").map(
      (e) => (e.datos.datos as { nivel: string }).nivel,
    );
  }

  async function codigoDeSku(skuId: string): Promise<string> {
    const [fila] = await db().select({ c: sku.codigoSku }).from(sku).where(eq(sku.id, skuId));
    return fila?.c ?? "";
  }

  it("emite solo cuando cambia el nivel: la tienda se guarda 1 unidad (6 en tienda = 5 en la web)", async () => {
    const { skuId } = await publicadoConStock(6);
    expect(await niveles(skuId)).toEqual(["disponible"]); // 6 − 1 guardada = 5
    expect(await leerNivelWeb(skuId)).toBe("disponible");

    await vender(skuId, 1); // quedan 5 → web 4: sigue «disponible», no emite
    expect(await niveles(skuId)).toEqual(["disponible"]);

    await vender(skuId, 1); // quedan 4 → web 3: «últimas unidades»
    expect(await niveles(skuId)).toEqual(["disponible", "ultimas"]);

    await vender(skuId, 3); // queda 1 → web 0: «agotado» (la unidad guardada no se ofrece)
    expect(await niveles(skuId)).toEqual(["disponible", "ultimas", "agotado"]);
    expect(await leerNivelWeb(skuId)).toBe("agotado");
  });

  it("suma el central completo y lo que cada tienda tiene por encima de la unidad guardada", async () => {
    const skuId = await skuConStock({ precio: "30.00", stock: 3, costo: COSTO });
    await cargarStockDePrueba({
      codigoSku: await codigoDeSku(skuId),
      codigoLocal: "CEN",
      cantidad: 2,
      costo: COSTO,
      creadoPor: "demo.operaciones",
      aprobadoPor: "demo.admin",
    });
    await publicarEnWeb(admin, await productoDe(skuId), true, null);
    // central 2 + (tienda 3 − 1) = 4 → «disponible»
    expect(await niveles(skuId)).toEqual(["disponible"]);

    await vender(skuId, 1); // tienda 2 → central 2 + 1 = 3 → «últimas unidades»
    expect(await niveles(skuId)).toEqual(["disponible", "ultimas"]);
  });

  it("descuenta las reservas activas y no cuenta las vencidas", async () => {
    const conReserva = await skuConStock({ precio: "30.00", stock: 6, costo: COSTO });
    const conVencida = await skuConStock({ precio: "30.00", stock: 6, costo: COSTO });
    const reservar = (skuId: string, venceEn: Date) =>
      db().insert(reservaStock).values({
        origen: "pedido_mensaje",
        origenId: randomUUID(),
        skuId,
        almacenId: almacenTda2,
        cantidad: 3,
        estado: "activa",
        venceEn,
      });
    await reservar(conReserva, new Date(Date.now() + 3600_000));
    await reservar(conVencida, new Date(Date.now() - 3600_000));

    await publicarEnWeb(admin, await productoDe(conReserva), true, null);
    await publicarEnWeb(admin, await productoDe(conVencida), true, null);

    // 6 − 3 reservadas = 3 − 1 guardada = 2 → «últimas unidades»
    expect(await niveles(conReserva)).toEqual(["ultimas"]);
    // La reserva vencida ya no aparta nada: 6 − 1 = 5 → «disponible»
    expect(await niveles(conVencida)).toEqual(["disponible"]);
  });

  it("un SKU de un producto sin publicar no emite ni guarda nivel", async () => {
    const skuId = await skuConStock({ precio: "30.00", stock: 6, costo: COSTO });
    usar(skuId);
    await vender(skuId, 4);
    expect(await eventosDe(skuId)).toHaveLength(0);
    expect(await leerNivelWeb(skuId)).toBeNull();
  });

  it("una venta que falla (stock insuficiente) no deja evento ni cambia el nivel", async () => {
    const { skuId } = await publicadoConStock(3);
    const antes = await niveles(skuId);
    await expect(vender(skuId, 9)).rejects.toThrow();
    expect(await niveles(skuId)).toEqual(antes);
    expect(await leerNivelWeb(skuId)).toBe(antes.at(-1));
  });

  it("dos ventas a la vez del mismo SKU terminan con el nivel correcto y sin eventos repetidos", async () => {
    const { skuId } = await publicadoConStock(5); // web 4: «disponible»
    await Promise.all([vender(skuId, 1), vender(skuId, 1)]); // quedan 3 → web 2: «últimas»

    const secuencia = await niveles(skuId);
    expect(secuencia.at(-1)).toBe("ultimas");
    expect(await leerNivelWeb(skuId)).toBe("ultimas");
    // Nunca dos eventos seguidos con el mismo nivel.
    secuencia.forEach((nivel, i) => {
      if (i > 0) expect(nivel).not.toBe(secuencia[i - 1]);
    });
  });
});

// ── deportes, público, publicado_desde y precio anterior (2026-11-29, tienda.md 4.1b) ─────────

const nombreUnico = (base: string) => `${base} ${randomBytes(4).toString("hex")}`;

/** Los datos editables de un producto, con lo que ya tiene. */
async function datosEdicion(productoId: string) {
  const [f] = await db().select().from(producto).where(eq(producto.id, productoId));
  if (!f) throw new Error("No existe el producto.");
  return {
    nombre: f.nombre,
    descripcion: f.descripcion,
    categoriaId: f.categoriaId,
    marcaId: f.marcaId,
  };
}

const ultimoProducto = async (id: string) => deTipo(await eventosDe(id), "producto").at(-1);

describe("precio anterior en el evento precio", () => {
  it("de 99.90 a 79.90 emite precio_anterior '99.90'", async () => {
    const p = await crearProductoPublicado();
    const [a, b] = p.skuIds as [string, string];
    const lista = await obtenerListaBase(admin);
    await guardarEscalas(admin, lista.id, a, [{ cantidadMinima: 1, precio: "99.90" }], null);
    await guardarEscalas(admin, lista.id, a, [{ cantidadMinima: 1, precio: "79.90" }], null);
    const ultimo = deTipo(await eventosDe(a, b), "precio").at(-1);
    expect(ultimo?.datos.datos).toEqual({ precio: "79.90", precio_anterior: "99.90" });
  });

  it("si el precio sube, no hay precio_anterior", async () => {
    const p = await crearProductoPublicado();
    const [a, b] = p.skuIds as [string, string];
    const lista = await obtenerListaBase(admin);
    await guardarEscalas(admin, lista.id, a, [{ cantidadMinima: 1, precio: "89.90" }], null);
    const ultimo = deTipo(await eventosDe(a, b), "precio").at(-1);
    expect(ultimo?.datos.datos).toEqual({ precio: "89.90", precio_anterior: null });
  });

  it("al publicar por primera vez, un SKU con un solo precio sale sin precio_anterior", async () => {
    const p = await crearProductoPublicado();
    const precios = deTipo(await eventosDe(...p.skuIds), "precio");
    expect(precios.length).toBeGreaterThan(0);
    for (const e of precios) {
      expect(e.datos.datos).toEqual({ precio: "59.90", precio_anterior: null });
    }
  });
});

describe("deportes y público del producto", () => {
  it("un producto con dos deportes los lleva en el evento, con id y nombre", async () => {
    const p = await crearProductoPublicado();
    const run = await crearDeporte(admin, { nombre: nombreUnico("Running") }, null);
    const tra = await crearDeporte(admin, { nombre: nombreUnico("Training") }, null);
    usar(run, tra);
    await editarProducto(
      admin,
      p.id,
      { ...(await datosEdicion(p.id)), deporteIds: [run, tra], publico: "mujer" },
      null,
    );
    const datos = (await ultimoProducto(p.id))?.datos.datos as {
      deportes: { id: string; nombre: string }[];
      publico: string;
    };
    expect(datos.deportes.map((d) => d.id).sort()).toEqual([run, tra].sort());
    expect(datos.publico).toBe("mujer");
  });

  it("editar sin deportes ni público no los toca", async () => {
    const p = await crearProductoPublicado();
    const run = await crearDeporte(admin, { nombre: nombreUnico("Fútbol") }, null);
    usar(run);
    await editarProducto(
      admin,
      p.id,
      { ...(await datosEdicion(p.id)), deporteIds: [run], publico: "nino" },
      null,
    );
    await editarProducto(
      admin,
      p.id,
      { ...(await datosEdicion(p.id)), nombre: "Otro nombre" },
      null,
    );
    const datos = (await ultimoProducto(p.id))?.datos.datos as {
      deportes: unknown[];
      publico: string;
    };
    expect(datos.deportes).toHaveLength(1);
    expect(datos.publico).toBe("nino");
  });

  it("un producto nuevo es unisex y sin deportes", async () => {
    const p = await crearProductoPublicado();
    const datos = (await ultimoProducto(p.id))?.datos.datos as {
      deportes: unknown[];
      publico: string;
    };
    expect(datos.publico).toBe("unisex");
    expect(datos.deportes).toEqual([]);
  });

  it("un deporte desactivado no se puede asignar a otro producto", async () => {
    const p = await crearProductoNuevo();
    const id = await crearDeporte(admin, { nombre: nombreUnico("Vóley") }, null);
    usar(id);
    await cambiarEstadoDeporte(admin, id, false, null);
    await expect(
      editarProducto(admin, p.id, { ...(await datosEdicion(p.id)), deporteIds: [id] }, null),
    ).rejects.toMatchObject({ codigo: "DEPORTE_INVALIDO" });
  });

  it("renombrar o desactivar un deporte reemite los productos publicados que lo usan", async () => {
    const p = await crearProductoPublicado();
    const id = await crearDeporte(admin, { nombre: nombreUnico("Natación") }, null);
    usar(id);
    await editarProducto(admin, p.id, { ...(await datosEdicion(p.id)), deporteIds: [id] }, null);
    const nuevoNombre = nombreUnico("Natación libre");
    await editarDeporte(admin, id, { nombre: nuevoNombre, orden: 3 }, null);
    let datos = (await ultimoProducto(p.id))?.datos.datos as { deportes: { nombre: string }[] };
    expect(datos.deportes.map((d) => d.nombre)).toEqual([nuevoNombre]);
    await cambiarEstadoDeporte(admin, id, false, null);
    datos = (await ultimoProducto(p.id))?.datos.datos as { deportes: { nombre: string }[] };
    expect(datos.deportes).toEqual([]);
  });

  it("una edición que se revierte no deja evento", async () => {
    const p = await crearProductoPublicado();
    const antes = (await eventosDe(p.id)).length;
    await expect(
      db().transaction(async (tx) => {
        await tx.update(producto).set({ publico: "hombre" }).where(eq(producto.id, p.id));
        await emitirProductoWeb(tx, p.id);
        throw new Error("se revierte");
      }),
    ).rejects.toThrow("se revierte");
    expect(await eventosDe(p.id)).toHaveLength(antes);
  });

  it("solo admin y operaciones mantienen deportes y público; una vendedora no", async () => {
    await expect(crearDeporte(vendedora, { nombre: nombreUnico("Pádel") }, null)).rejects.toThrow();
    const p = await crearProductoNuevo();
    await expect(
      editarProducto(vendedora, p.id, { ...(await datosEdicion(p.id)), publico: "mujer" }, null),
    ).rejects.toThrow();
  });

  it("dos deportes con el mismo nombre no se permiten", async () => {
    const n = nombreUnico("Remo");
    usar(await crearDeporte(admin, { nombre: n }, null));
    await expect(crearDeporte(admin, { nombre: n }, null)).rejects.toMatchObject({
      codigo: "DEPORTE_DUPLICADO",
    });
  });
});

describe("publicado_desde", () => {
  it("se fija al publicar por primera vez y se conserva al despublicar y republicar", async () => {
    const p = await crearProductoNuevo();
    const leer = async () => {
      const [f] = await db()
        .select({ d: producto.publicadoDesde })
        .from(producto)
        .where(eq(producto.id, p.id));
      return f?.d ?? null;
    };
    expect(await leer()).toBeNull();
    await publicarEnWeb(admin, p.id, true, null);
    const primera = await leer();
    expect(primera).not.toBeNull();
    await publicarEnWeb(admin, p.id, false, null);
    await publicarEnWeb(admin, p.id, true, null);
    expect(await leer()).toEqual(primera);
    const datos = (await ultimoProducto(p.id))?.datos.datos as { publicado_desde: string };
    expect(datos.publicado_desde).toBe(primera?.toISOString());
  });
});

// ── En liquidación (cupones.md P1) ──────────────────────────────────────────

describe("casilla «En liquidación» (cupones.md P1)", () => {
  const enLiquidacionDe = async (id: string) => {
    const [f] = await db()
      .select({ l: producto.enLiquidacion })
      .from(producto)
      .where(eq(producto.id, id));
    return f?.l;
  };
  const datosProductoWeb = async (id: string) =>
    (await ultimoProducto(id))?.datos.datos as { en_liquidacion: boolean } | undefined;

  it("un producto nuevo no está en liquidación y el evento lo dice", async () => {
    const p = await crearProductoPublicado();
    expect(await enLiquidacionDe(p.id)).toBe(false);
    expect((await datosProductoWeb(p.id))?.en_liquidacion).toBe(false);
  });

  it("el alta con la casilla marcada lo crea en liquidación y al publicarlo viaja así", async () => {
    const p = await crearProductoNuevo({ enLiquidacion: true, publicarWeb: true });
    expect(await enLiquidacionDe(p.id)).toBe(true);
    expect((await datosProductoWeb(p.id))?.en_liquidacion).toBe(true);
  });

  it("marcar y desmarcar un producto publicado reemite el producto cada vez", async () => {
    const p = await crearProductoPublicado();
    const antes = deTipo(await eventosDe(p.id), "producto").length;
    await marcarEnLiquidacion(admin, p.id, true, null);
    expect(await enLiquidacionDe(p.id)).toBe(true);
    expect(deTipo(await eventosDe(p.id), "producto")).toHaveLength(antes + 1);
    expect((await datosProductoWeb(p.id))?.en_liquidacion).toBe(true);

    await marcarEnLiquidacion(admin, p.id, false, null);
    expect(deTipo(await eventosDe(p.id), "producto")).toHaveLength(antes + 2);
    expect((await datosProductoWeb(p.id))?.en_liquidacion).toBe(false);
  });

  it("marcar lo que ya estaba marcado no emite ni audita de nuevo", async () => {
    const p = await crearProductoPublicado();
    await marcarEnLiquidacion(admin, p.id, true, null);
    const eventos = (await eventosDe(p.id)).length;
    await marcarEnLiquidacion(admin, p.id, true, null);
    expect(await eventosDe(p.id)).toHaveLength(eventos);
  });

  it("un producto sin publicar se marca, pero no emite nada", async () => {
    const p = await crearProductoNuevo();
    await marcarEnLiquidacion(admin, p.id, true, null);
    expect(await enLiquidacionDe(p.id)).toBe(true);
    expect(await eventosDe(p.id, ...p.skuIds)).toHaveLength(0);
  });

  it("deja el cambio en la auditoría con quién lo hizo", async () => {
    const p = await crearProductoNuevo();
    await marcarEnLiquidacion(operaciones, p.id, true, null);
    const filas = await db()
      .select()
      .from(registroAuditoria)
      .where(and(eq(registroAuditoria.entidad, "producto"), eq(registroAuditoria.entidadId, p.id)));
    const cambio = filas.find(
      (f) => (f.despues as { enLiquidacion?: boolean } | null)?.enLiquidacion === true,
    );
    expect(cambio).toMatchObject({
      usuarioId: operaciones.id,
      accion: "modificar",
      antes: { enLiquidacion: false },
    });
  });

  it("operaciones puede marcarlo; la vendedora no", async () => {
    const p = await crearProductoPublicado();
    expect(await codigoDe(marcarEnLiquidacion(vendedora, p.id, true, null))).toBe("NO_AUTORIZADO");
    expect(await enLiquidacionDe(p.id)).toBe(false);
    await marcarEnLiquidacion(operaciones, p.id, true, null);
    expect(await enLiquidacionDe(p.id)).toBe(true);
  });

  it("un producto que no existe da error de negocio", async () => {
    expect(await codigoDe(marcarEnLiquidacion(admin, randomUUID(), true, null))).toBe(
      "PRODUCTO_NO_EXISTE",
    );
  });

  it("la instantánea del catálogo trae el producto con en_liquidacion", async () => {
    const p = await crearProductoPublicado();
    await marcarEnLiquidacion(admin, p.id, true, null);
    const ultimo = await ultimoProducto(p.id);
    if (!ultimo) throw new Error("Falta el evento del producto.");
    const pagina = await paginaInstantanea({
      cursor: (ultimo.version - 1n).toString(),
      limite: 1,
    });
    const item = pagina.items[0];
    expect(item?.entidad_id).toBe(p.id);
    expect(item?.tipo === "producto" && item.datos.en_liquidacion).toBe(true);
  });

  it("el Excel con «En liquidación» = Sí carga el producto marcado", async () => {
    const grupos = await listarGruposTalla(admin);
    const grupo = grupos.find((g) => g.tallas.some((t) => t.activo));
    const color = (await listarColores(admin)).find((c) => c.activo);
    const ruta = (await listarCategorias(admin))
      .filter((c) => c.activo)
      .flatMap((c) =>
        c.hijas.length > 0
          ? c.hijas.filter((h) => h.activo).map((h) => `${c.nombre} > ${h.nombre}`)
          : [c.nombre],
      )[0];
    const talla = grupo?.tallas.find((t) => t.activo);
    if (!grupo || !color || !ruta || !talla)
      throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
    const codigo = `IT${randomBytes(5).toString("hex").toUpperCase()}`;
    const encabezados = [
      ...COLUMNAS_IMPORTACION.map((c) => c.encabezado),
      ...COLUMNAS_OPCIONALES_IMPORTACION.map((c) => c.encabezado),
    ];
    const valores: Record<string, string> = {
      "Código de producto": codigo,
      Nombre: `Liquidación Excel ${codigo}`,
      Categoría: ruta,
      "Grupo de tallas": grupo.nombre,
      Talla: talla.nombre,
      Color: color.nombre,
      Precio: "49.90",
      "En liquidación": "Sí",
    };
    await confirmarImportacion(
      admin,
      [encabezados, encabezados.map((e) => valores[e] ?? null)],
      null,
    );
    const [fila] = await db()
      .select({ id: producto.id, l: producto.enLiquidacion })
      .from(producto)
      .where(eq(producto.codigo, codigo));
    if (!fila) throw new Error("No se creó el producto del Excel.");
    usar(fila.id);
    expect(fila.l).toBe(true);
  });
});

// ── Un local desactivado no vende en la web (recojo-tienda.md, sección 7) ──────────────────

describe("desactivar o reactivar un local recalcula el nivel web", () => {
  const locales: string[] = [];

  afterAll(async () => {
    for (const id of locales) await cambiarEstadoLocal(admin, id, false, null);
  });

  /** Un local propio: el estado de TDA1, TDA2 y el central lo usan las pruebas que corren a la vez. */
  async function localPropio(tipo: "tienda" | "almacen" = "tienda") {
    const creado = await crearTiendaDePrueba(admin, tipo);
    locales.push(creado.id);
    return creado;
  }

  /** Un SKU publicado con ese stock por local. */
  async function skuCon(stock: [codigoLocal: string, cantidad: number][]): Promise<string> {
    const p = await crearProductoPublicado();
    const skuId = p.skuIds[0] ?? "";
    const [fila] = await db().select({ codigo: sku.codigoSku }).from(sku).where(eq(sku.id, skuId));
    for (const [codigoLocal, cantidad] of stock) {
      await cargarStockDePrueba({
        codigoSku: fila?.codigo ?? "",
        codigoLocal,
        cantidad,
        costo: "20.00",
        creadoPor: "demo.operaciones",
        aprobadoPor: "demo.admin",
      });
    }
    return skuId;
  }

  const niveles = async (skuId: string) =>
    deTipo(await eventosDe(skuId), "disponibilidad").map(
      (e) => (e.datos.datos as { nivel: string }).nivel,
    );

  it("RC-24 y RC-26: al desactivarla baja a «últimas» y al reactivarla vuelve, con un evento cada vez", async () => {
    const abierta = await localPropio();
    const otra = await localPropio();
    const skuId = await skuCon([
      [abierta.codigo, 2],
      [otra.codigo, 5],
    ]);
    const antes = await niveles(skuId);
    expect(antes.at(-1)).toBe("disponible");

    await cambiarEstadoLocal(admin, otra.id, false, null);
    expect(await niveles(skuId)).toEqual([...antes, "ultimas"]);
    expect(await leerNivelWeb(skuId)).toBe("ultimas");

    await cambiarEstadoLocal(admin, otra.id, true, null);
    expect(await niveles(skuId)).toEqual([...antes, "ultimas", "disponible"]);
  });

  it("RC-25: si el nivel no cambia, no sale ningún evento", async () => {
    const otra = await localPropio();
    const skuId = await skuCon([
      ["CEN", 10],
      [otra.codigo, 5],
    ]);
    const antes = await niveles(skuId);
    await cambiarEstadoLocal(admin, otra.id, false, null);
    expect(await niveles(skuId)).toEqual(antes);
    expect(await leerNivelWeb(skuId)).toBe("disponible");
  });

  it("RC-29: un almacén central desactivado tampoco vende", async () => {
    const almacenPropio = await localPropio("almacen");
    const abierta = await localPropio();
    const skuId = await skuCon([
      [almacenPropio.codigo, 10],
      [abierta.codigo, 2],
    ]);
    const antes = await niveles(skuId);
    await cambiarEstadoLocal(admin, almacenPropio.id, false, null);
    expect(await niveles(skuId)).toEqual([...antes, "ultimas"]);
  });
});
