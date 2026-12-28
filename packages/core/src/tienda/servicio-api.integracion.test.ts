// Las lecturas de la API vistas con el rol `aspire_api` (docs/modulos/tienda.md, secciones 5.2, 7 y 8;
// entrega W1c2): disponibilidad e instantánea. Se prepara todo como la app y, desde ahí, el proceso
// usa el rol de la API: si el servicio leyera una columna sin permiso, la consulta fallaría.
// Requiere `API_DATABASE_URL` en el .env. Se corren con `pnpm test:integracion`.
//
// Lo que se crea queda como `enviado` al terminar, para que ningún publicador real lo mande.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { empresa, outbox, sku } from "@aspire/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { listarCategorias, listarColores, listarGruposTalla } from "../catalogo/maestros";
import { crearProducto } from "../catalogo/productos";
import { publicarEnWeb } from "../catalogo/publicacion-web";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { prepararPos } from "../pruebas/pos";
import { consultarDisponibilidad, paginaInstantanea } from "./servicio-api";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const urlApp = process.env.DATABASE_URL;
let admin: ActorConDatos;
let productoId = "";
let skuCentral = ""; // con stock solo en el central
let skuTienda = ""; // con stock solo en TDA2
let skuSinPublicar = "";
let unidadGuardada = 1;
let tda2 = "";
const usadas = new Set<string>();

async function nuevoProducto(publicar: boolean): Promise<{ id: string; skuIds: string[] }> {
  const grupo = (await listarGruposTalla(admin)).find(
    (g) => g.tallas.filter((t) => t.activo).length >= 2,
  );
  const color = (await listarColores(admin)).find((c) => c.activo);
  const hojas = (await listarCategorias(admin))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]));
  const categoria = hojas[0];
  if (!grupo || !color || !categoria)
    throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
  const codigo = `IA${randomBytes(5).toString("hex").toUpperCase()}`;
  const id = await crearProducto(
    admin,
    {
      codigo,
      nombre: `Producto api ${codigo}`,
      descripcion: null,
      categoriaId: categoria.id,
      marcaId: null,
      grupoTallaId: grupo.id,
      tallaIds: grupo.tallas
        .filter((t) => t.activo)
        .slice(0, 2)
        .map((t) => t.id),
      colorIds: [color.id],
      generarCodigos: true,
      precioBase: "59.90",
    },
    null,
  );
  const skus = await obtenerDb().select({ id: sku.id }).from(sku).where(eq(sku.productoId, id));
  usadas.add(id);
  for (const s of skus) usadas.add(s.id);
  if (publicar) await publicarEnWeb(admin, id, true, null);
  return { id, skuIds: skus.map((s) => s.id) };
}

async function stock(skuId: string, codigoLocal: "CEN" | "TDA2", cantidad: number) {
  const [fila] = await obtenerDb()
    .select({ codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.id, skuId));
  await cargarStockDePrueba({
    codigoSku: fila?.codigo ?? "",
    codigoLocal,
    cantidad,
    costo: "20.00",
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
}

beforeAll(async () => {
  ({ admin, tienda2: tda2 } = await prepararPos("it.api"));
  const [e] = await obtenerDb().select({ u: empresa.unidadesGuardadasWeb }).from(empresa);
  unidadGuardada = e?.u ?? 1;

  const p = await nuevoProducto(true);
  productoId = p.id;
  [skuCentral, skuTienda] = p.skuIds as [string, string];
  await stock(skuCentral, "CEN", 5);
  await stock(skuTienda, "TDA2", 4 + unidadGuardada); // la web ve 4
  skuSinPublicar = (await nuevoProducto(false)).skuIds[0] as string;

  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
});

afterAll(async () => {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
  if (usadas.size > 0) {
    await obtenerDb()
      .update(outbox)
      .set({ estado: "enviado", enviadoEn: new Date() })
      .where(and(inArray(outbox.entidadId, [...usadas]), eq(outbox.estado, "pendiente")));
  }
  await cerrarDb();
});

describe("consultarDisponibilidad con el rol aspire_api", () => {
  it("la conexión es de aspire_api", async () => {
    const [fila] = await obtenerDb().execute<{ usuario: string }>(
      sql`select current_user as usuario`,
    );
    expect(fila?.usuario).toBe("aspire_api");
  });

  it("devuelve el precio desde 1 unidad y el nivel, y que cabe en un almacén", async () => {
    const r = await consultarDisponibilidad([{ skuId: skuCentral, cantidad: 2 }]);
    expect(r).toMatchObject({
      lineas: [{ skuId: skuCentral, precio: "59.90", nivel: "disponible" }],
      cabeEnUnAlmacen: true,
    });
  });

  it("dice en qué tienda alcanza el carrito para recoger (recojo-tienda.md, R2)", async () => {
    const enTda2 = async (skuId: string, cantidad: number) =>
      (await consultarDisponibilidad([{ skuId, cantidad }])).recojo.find((x) => x.localId === tda2);
    expect(await enTda2(skuTienda, 4)).toEqual({ localId: tda2, disponible: true });
    expect(await enTda2(skuTienda, 5)).toEqual({ localId: tda2, disponible: false });
    // Lo que solo tiene el central no se recoge en ninguna tienda.
    const r = await consultarDisponibilidad([{ skuId: skuCentral, cantidad: 1 }]);
    expect(r.recojo.length).toBeGreaterThanOrEqual(2);
    expect(r.recojo.every((x) => !x.disponible)).toBe(true);
  });

  it("pide lo que solo tiene una tienda: cabe, y la unidad guardada no cuenta", async () => {
    expect(
      (await consultarDisponibilidad([{ skuId: skuTienda, cantidad: 4 }])).cabeEnUnAlmacen,
    ).toBe(true);
    expect(
      (await consultarDisponibilidad([{ skuId: skuTienda, cantidad: 5 }])).cabeEnUnAlmacen,
    ).toBe(false);
  });

  it("dos SKU que están en almacenes distintos no caben en uno solo", async () => {
    const r = await consultarDisponibilidad([
      { skuId: skuCentral, cantidad: 1 },
      { skuId: skuTienda, cantidad: 1 },
    ]);
    expect(r.cabeEnUnAlmacen).toBe(false);
    expect(r.lineas.map((l) => l.skuId)).toEqual([skuCentral, skuTienda]);
  });

  it("un SKU de un producto sin publicar o inexistente es SKU_NO_DISPONIBLE", async () => {
    for (const id of [skuSinPublicar, "00000000-0000-4000-8000-000000000000"]) {
      await expect(consultarDisponibilidad([{ skuId: id, cantidad: 1 }])).rejects.toMatchObject({
        codigo: "SKU_NO_DISPONIBLE",
      });
    }
  });

  it("no devuelve costos ni cantidades (sección 7)", async () => {
    const r = await consultarDisponibilidad([
      { skuId: skuCentral, cantidad: 1 },
      { skuId: skuTienda, cantidad: 1 },
    ]);
    const texto = JSON.stringify(r).toLowerCase();
    expect(texto).not.toContain("costo");
    expect(texto).not.toContain("20.00");
    expect(Object.keys(r.lineas[0] ?? {}).sort()).toEqual(["nivel", "precio", "skuId"]);
  });
});

describe("paginaInstantanea con el rol aspire_api", () => {
  async function todas() {
    const items = [];
    let cursor: string | null = null;
    do {
      const pagina = await paginaInstantanea({ cursor, limite: 500 });
      items.push(...pagina.items);
      cursor = pagina.siguiente;
    } while (cursor);
    return items;
  }

  it("trae el último evento de cada entidad publicada, en orden de versión y sin repetir", async () => {
    const items = await todas();
    const versiones = items.map((i) => BigInt(i.version));
    expect(versiones).toEqual([...versiones].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    const claves = items.map((i) => `${i.tipo}:${i.entidad_id}`);
    expect(new Set(claves).size).toBe(claves.length);

    const mios = items.filter((i) => usadas.has(i.entidad_id));
    expect(mios.some((i) => i.tipo === "producto" && i.entidad_id === productoId)).toBe(true);
    for (const s of [skuCentral, skuTienda]) {
      expect(mios.some((i) => i.tipo === "precio" && i.entidad_id === s)).toBe(true);
      expect(mios.some((i) => i.tipo === "disponibilidad" && i.entidad_id === s)).toBe(true);
    }
  });

  it("de varios cambios de una entidad solo va el último", async () => {
    const mias = (await todas()).filter(
      (i) => i.tipo === "disponibilidad" && i.entidad_id === skuCentral,
    );
    expect(mias).toHaveLength(1);
    expect(mias[0]?.datos).toEqual({ nivel: "disponible" });
  });

  it("pagina con un cursor y la última página no tiene siguiente", async () => {
    const primera = await paginaInstantanea({ limite: 1 });
    expect(primera.items).toHaveLength(1);
    if (primera.siguiente) {
      const segunda = await paginaInstantanea({ cursor: primera.siguiente, limite: 1 });
      expect(BigInt(segunda.items[0]?.version ?? "0")).toBeGreaterThan(
        BigInt(primera.items[0]?.version ?? "0"),
      );
    }
    const resto = await paginaInstantanea({ cursor: "9223372036854775807", limite: 10 });
    expect(resto).toEqual({ items: [], siguiente: null });
  });

  it("rechaza un cursor que no es un entero", async () => {
    await expect(paginaInstantanea({ cursor: "1; drop table" })).rejects.toThrow("Cursor inválido");
  });
});
