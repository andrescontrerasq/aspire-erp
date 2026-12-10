// GET /v1/fotos/{id} de punta a punta contra PostgreSQL, con el rol aspire_api, un token real y
// el almacenamiento en una carpeta temporal (docs/modulos/catalogo.md, 13.7; caso 28). Las fotos
// se suben antes, con el rol de la app. Se corren con `pnpm test:integracion`.
import {
  crearProducto,
  crearTokenServicio,
  desactivarTokenServicio,
  listarCategorias,
  listarColores,
  listarGruposTalla,
  obtenerActor,
  prepararUsuarioDePrueba,
  publicarEnWeb,
  quitarFoto,
  subirFoto,
  type ActorConDatos,
} from "@aspire/core";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { productoFoto } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearApp } from "./app";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

// Antes de cualquier uso: la app y la API leen el almacenamiento del entorno.
const carpeta = mkdtempSync(path.join(tmpdir(), "fotos-api-"));
process.env.FOTOS_ALMACEN = "carpeta";
process.env.FOTOS_CARPETA = carpeta;

const nombreToken = `tienda-fotos-${randomBytes(4).toString("hex")}`;
const urlApp = process.env.DATABASE_URL;
let token = "";
const ids = { publicada: "", reemplazada: "", noPublicada: "", borrada: "" };
let bytesGuardados = Buffer.alloc(0);
let hashGuardado = "";

async function admin(): Promise<ActorConDatos> {
  const id = await prepararUsuarioDePrueba({
    nombre: "IT fotos API admin",
    usuario: "it.fotos_api.admin",
    rol: "admin",
    locales: [],
    localesPorCodigo: [],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const actor = await obtenerActor(id);
  if (!actor) throw new Error("No se creó el admin de prueba.");
  return actor;
}

async function producto(actor: ActorConDatos, publicar: boolean) {
  const grupo = (await listarGruposTalla(actor)).find((g) => g.tallas.some((t) => t.activo));
  const color = (await listarColores(actor)).find((c) => c.activo);
  const hoja = (await listarCategorias(actor))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]))[0];
  if (!grupo || !color || !hoja) throw new Error("Corre pnpm db:seed:demo.");
  const codigo = `IA${randomBytes(4).toString("hex").toUpperCase()}`;
  const id = await crearProducto(
    actor,
    {
      codigo,
      nombre: `Foto API ${codigo}`,
      descripcion: null,
      categoriaId: hoja.id,
      marcaId: null,
      grupoTallaId: grupo.id,
      tallaIds: [grupo.tallas.find((t) => t.activo)?.id ?? ""],
      colorIds: [color.id],
      generarCodigos: false,
      precioBase: "39.90",
    },
    null,
  );
  if (publicar) await publicarEnWeb(actor, id, true, null);
  return { id, colorId: color.id };
}

let tono = 0;
const foto = () =>
  sharp({
    create: { width: 1000, height: 900, channels: 3, background: { r: ++tono * 40, g: 90, b: 10 } },
  })
    .jpeg()
    .toBuffer();

beforeAll(async () => {
  const actor = await admin();
  const p = await producto(actor, true);
  const subir = async (productoId: string, colorId: string) =>
    (await subirFoto(actor, { productoId, colorId, archivo: await foto() }, null)).fotoId;
  ids.reemplazada = await subir(p.id, p.colorId);
  ids.publicada = await subir(p.id, p.colorId);
  const q = await producto(actor, false);
  ids.noPublicada = await subir(q.id, q.colorId);
  // Una quitada cuyo archivo ya borró la limpieza.
  const r = await producto(actor, true);
  ids.borrada = await subir(r.id, r.colorId);
  await quitarFoto(actor, { productoId: r.id, colorId: r.colorId }, null);
  await obtenerDb()
    .update(productoFoto)
    .set({ archivoBorradoEn: new Date() })
    .where(eq(productoFoto.id, ids.borrada));

  const [f] = await obtenerDb()
    .select({ clave: productoFoto.archivo, hash: productoFoto.hash })
    .from(productoFoto)
    .where(eq(productoFoto.id, ids.publicada));
  hashGuardado = f?.hash ?? "";
  bytesGuardados = readFileSync(path.join(carpeta, ...(f?.clave ?? "").split("/")));

  token = (await crearTokenServicio({ nombre: nombreToken })).token;
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
});

afterAll(async () => {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
  rmSync(carpeta, { recursive: true, force: true });
});

const app = crearApp();
const pedir = (id: string, conToken = true) =>
  app.request(`/v1/fotos/${id}`, {
    headers: conToken ? { authorization: `Bearer ${token}` } : {},
  });

describe("GET /v1/fotos/{id} con el rol aspire_api", () => {
  it("sin token es 401; un id que no es UUID es 400", async () => {
    expect((await pedir(ids.publicada, false)).status).toBe(401);
    expect((await pedir("no-es-uuid")).status).toBe(400);
  });

  it("la vigente de un producto publicado: 200, image/jpeg, ETag = hash y los mismos bytes", async () => {
    const r = await pedir(ids.publicada);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/jpeg");
    expect(r.headers.get("etag")).toBe(`"${hashGuardado}"`);
    expect(Buffer.from(await r.arrayBuffer()).equals(bytesGuardados)).toBe(true);
  });

  it("una reemplazada hace poco se sirve; no publicado, archivo borrado o inexistente: 404", async () => {
    expect((await pedir(ids.reemplazada)).status).toBe(200);
    for (const id of [ids.noPublicada, ids.borrada, "00000000-0000-4000-8000-000000000000"]) {
      const r = await pedir(id);
      expect(r.status).toBe(404);
      expect(await r.json()).toMatchObject({ error: "no_encontrado" });
    }
  });
});
