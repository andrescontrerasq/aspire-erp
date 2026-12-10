// Fotos de producto contra PostgreSQL, con el almacenamiento en una carpeta temporal
// (docs/modulos/catalogo.md, sección 13; casos 15 a 26 de 13.10). Se corren con
// `pnpm test:integracion`.
//
// El `outbox` es de toda la base: cada prueba usa productos propios y, al terminar, deja lo suyo
// como `enviado` para que ningún publicador real lo mande a una tienda.
import { esquemaEvento } from "@aspire/contratos";
import { cerrarDb, obtenerDb } from "@aspire/db";
import { outbox, productoFoto, registroAuditoria, sku } from "@aspire/db/schema";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { obtenerActor, prepararUsuarioDePrueba, type ActorConDatos } from "../acceso/servicio";
import { codigoDe } from "../pruebas/integracion";
import { almacenEnCarpeta, type AlmacenFotos } from "./almacen-fotos";
import { claveFoto } from "./fotos";
import {
  fotoParaTienda,
  fotosDeProducto,
  leerFotoErp,
  limpiarFotosReemplazadas,
  miniaturasDeProductos,
  quitarFoto,
  subirFoto,
} from "./fotos-servicio";
import { listarCategorias, listarColores, listarGruposTalla } from "./maestros";
import { cambiarEstadoSku, crearProducto, listarProductos } from "./productos";
import { publicarEnWeb } from "./publicacion-web";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let vendedora: ActorConDatos;
let encargada: ActorConDatos;
let raiz: string;
let almacen: AlmacenFotos;
const usados = new Set<string>();
const db = () => obtenerDb();

async function usuario(rol: "admin" | "operaciones" | "vendedora" | "encargada") {
  const nombre = `it.fotos.${rol}`;
  const id = await prepararUsuarioDePrueba({
    nombre: `IT fotos ${rol}`,
    usuario: nombre,
    rol,
    locales: [],
    localesPorCodigo: rol === "vendedora" || rol === "encargada" ? ["TDA2"] : [],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const actor = await obtenerActor(id);
  if (!actor) throw new Error(`No se creó ${nombre}.`);
  return actor;
}

beforeAll(async () => {
  admin = await usuario("admin");
  operaciones = await usuario("operaciones");
  vendedora = await usuario("vendedora");
  encargada = await usuario("encargada");
  raiz = await mkdtemp(path.join(tmpdir(), "fotos-it-"));
  almacen = almacenEnCarpeta(raiz);
});

afterAll(async () => {
  if (usados.size > 0) {
    await db()
      .update(outbox)
      .set({ estado: "enviado", enviadoEn: new Date() })
      .where(and(inArray(outbox.entidadId, [...usados]), eq(outbox.estado, "pendiente")));
  }
  await rm(raiz, { recursive: true, force: true });
  await cerrarDb();
});

interface Producto {
  id: string;
  /** Dos colores (con dos SKU cada uno) o `[null]` si es sin color. */
  colores: (string | null)[];
}

async function crear(opciones: { sinColor?: boolean; publicar?: boolean } = {}): Promise<Producto> {
  const grupos = await listarGruposTalla(admin);
  const grupo = grupos.find((g) => g.tallas.filter((t) => t.activo).length >= 2);
  const colores = (await listarColores(admin)).filter((c) => c.activo).slice(0, 3);
  const hojas = (await listarCategorias(admin))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]));
  if (!grupo || colores.length < 3 || !hojas[0]) throw new Error("Corre pnpm db:seed:demo.");
  const codigo = `IF${randomBytes(4).toString("hex").toUpperCase()}`;
  const id = await crearProducto(
    admin,
    {
      codigo,
      nombre: `Foto ${codigo}`,
      descripcion: null,
      categoriaId: hojas[0].id,
      marcaId: null,
      grupoTallaId: opciones.sinColor ? null : grupo.id,
      tallaIds: opciones.sinColor
        ? []
        : grupo.tallas
            .filter((t) => t.activo)
            .slice(0, 2)
            .map((t) => t.id),
      colorIds: opciones.sinColor ? [] : colores.slice(0, 2).map((c) => c.id),
      generarCodigos: false,
      precioBase: "49.90",
    },
    null,
  );
  usados.add(id);
  if (opciones.publicar) await publicarEnWeb(admin, id, true, null);
  return { id, colores: opciones.sinColor ? [null] : colores.slice(0, 2).map((c) => c.id) };
}

/** Un color del catálogo que el producto no usa. */
async function colorAjeno(): Promise<string> {
  const c = (await listarColores(admin)).filter((x) => x.activo)[2];
  if (!c) throw new Error("Faltan colores.");
  return c.id;
}

let semilla = 0;
/** Una foto distinta en cada llamada (el color de fondo cambia), salvo que se pida la misma. */
async function foto(ancho = 1200, alto = 1000, tono?: number): Promise<Buffer> {
  const v = tono ?? ++semilla;
  return sharp({
    create: {
      width: ancho,
      height: alto,
      channels: 3,
      background: { r: v % 256, g: (v * 7) % 256, b: (v * 13) % 256 },
    },
  })
    .jpeg()
    .toBuffer();
}

async function filas(productoId: string) {
  return db()
    .select()
    .from(productoFoto)
    .where(eq(productoFoto.productoId, productoId))
    .orderBy(asc(productoFoto.createdAt));
}

async function eventosProducto(productoId: string) {
  const ev = await db()
    .select()
    .from(outbox)
    .where(and(eq(outbox.entidadId, productoId), eq(outbox.tipo, "producto")))
    .orderBy(asc(outbox.version));
  return ev.map((f) => {
    const sobre = esquemaEvento.parse({
      id: f.id,
      tipo: f.tipo,
      entidad_id: f.entidadId,
      version: f.version,
      ocurrido_en: f.createdAt.toISOString(),
      esquema: f.esquema,
      datos: f.datos,
    });
    return (sobre.datos as { fotos_principales: { color_id: string | null; id: string }[] })
      .fotos_principales;
  });
}

const existe = async (clave: string) => (await almacen.leer(clave)) !== null;

describe("subirFoto", () => {
  it("15. la primera foto de un color deja una fila vigente, sus dos archivos y la auditoría", async () => {
    const p = await crear();
    const color = p.colores[0] ?? null;
    const r = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: color, archivo: await foto() },
      null,
      { almacen },
    );
    expect(r.estado).toBe("subida");
    const [f, ...resto] = await filas(p.id);
    expect(resto).toHaveLength(0);
    expect(f).toMatchObject({ id: r.fotoId, colorId: color, reemplazadaEn: null, ancho: 1200 });
    expect(f?.archivo).toBe(claveFoto(p.id, color, f?.hash ?? "").clave);
    expect(await existe(f?.archivo ?? "")).toBe(true);
    expect(await existe(f?.archivoMiniatura ?? "")).toBe(true);
    const [aud] = await db()
      .select()
      .from(registroAuditoria)
      .where(
        and(
          eq(registroAuditoria.entidad, "producto_foto"),
          eq(registroAuditoria.entidadId, r.fotoId),
        ),
      );
    expect(aud).toMatchObject({ accion: "crear", usuarioId: operaciones.id });
    expect(aud?.despues).toMatchObject({ productoId: p.id, colorId: color, sha256: f?.hash });
  });

  it("16. reemplazar deja la anterior con reemplazada_en y reemplazada_por; una sola vigente", async () => {
    const p = await crear();
    const color = p.colores[0] ?? null;
    const a = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: color, archivo: await foto() },
      null,
      { almacen },
    );
    const b = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: color, archivo: await foto() },
      null,
      { almacen },
    );
    expect(b.estado).toBe("reemplazada");
    const todas = await filas(p.id);
    const vieja = todas.find((f) => f.id === a.fotoId);
    expect(vieja?.reemplazadaEn).toBeInstanceOf(Date);
    expect(vieja?.reemplazadaPor).toBe(b.fotoId);
    expect(todas.filter((f) => f.reemplazadaEn === null).map((f) => f.id)).toEqual([b.fotoId]);
    const [aud] = await db()
      .select()
      .from(registroAuditoria)
      .where(eq(registroAuditoria.entidadId, b.fotoId));
    expect(aud?.accion).toBe("modificar");
    expect(aud?.antes).toMatchObject({ sha256: vieja?.hash });
  });

  it("17. dos subidas simultáneas al mismo color dejan una sola vigente", async () => {
    const p = await crear();
    const color = p.colores[0] ?? null;
    const [x, y] = await Promise.all([foto(), foto()]);
    const resultados = await Promise.all(
      [x, y].map((archivo) =>
        subirFoto(operaciones, { productoId: p.id, colorId: color, archivo: archivo }, null, {
          almacen,
        }),
      ),
    );
    expect(resultados.map((r) => r.estado).sort()).toEqual(["reemplazada", "subida"]);
    const vigentes = (await filas(p.id)).filter((f) => f.reemplazadaEn === null);
    expect(vigentes).toHaveLength(1);
  });

  it("18. la misma foto otra vez no crea fila ni evento", async () => {
    const p = await crear({ publicar: true });
    const color = p.colores[0] ?? null;
    const archivo = await foto(1200, 1000, 200);
    await subirFoto(operaciones, { productoId: p.id, colorId: color, archivo }, null, { almacen });
    const eventos = (await eventosProducto(p.id)).length;
    const r = await subirFoto(operaciones, { productoId: p.id, colorId: color, archivo }, null, {
      almacen,
    });
    expect(r).toMatchObject({ estado: "sin_cambios", mensaje: "Es la misma foto que ya está." });
    expect(await filas(p.id)).toHaveLength(1);
    expect(await eventosProducto(p.id)).toHaveLength(eventos);
  });

  it("19. un color que el producto no usa es color_no_pertenece, y no guarda archivo", async () => {
    const p = await crear();
    expect(
      await codigoDe(
        subirFoto(
          operaciones,
          { productoId: p.id, colorId: await colorAjeno(), archivo: await foto() },
          null,
          {
            almacen,
          },
        ),
      ),
    ).toBe("color_no_pertenece");
    // Sin color tampoco, si el producto tiene colores.
    expect(
      await codigoDe(
        subirFoto(operaciones, { productoId: p.id, colorId: null, archivo: await foto() }, null, {
          almacen,
        }),
      ),
    ).toBe("color_no_pertenece");
    expect(await filas(p.id)).toHaveLength(0);
    const carpetas: string[] = await readdir(path.join(raiz, "productos")).catch(() => []);
    expect(carpetas.includes(p.id)).toBe(false);
  });

  it("20. publicado: subir, reemplazar y quitar emiten un evento cada uno; no publicado, ninguno", async () => {
    const p = await crear({ publicar: true });
    const color = p.colores[0] ?? null;
    const base = (await eventosProducto(p.id)).length;
    const a = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: color, archivo: await foto() },
      null,
      { almacen },
    );
    const b = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: color, archivo: await foto() },
      null,
      { almacen },
    );
    await quitarFoto(operaciones, { productoId: p.id, colorId: color }, null);
    const eventos = (await eventosProducto(p.id)).slice(base);
    expect(eventos).toHaveLength(3);
    expect(eventos[0]?.map((f) => f.id)).toEqual([a.fotoId]);
    expect(eventos[1]?.map((f) => f.id)).toEqual([b.fotoId]);
    expect(eventos[2]).toEqual([]);
    expect(eventos[0]?.[0]?.color_id).toBe(color);

    const q = await crear();
    await subirFoto(
      operaciones,
      { productoId: q.id, colorId: q.colores[0] ?? null, archivo: await foto() },
      null,
      {
        almacen,
      },
    );
    await quitarFoto(operaciones, { productoId: q.id, colorId: q.colores[0] ?? null }, null);
    expect(await eventosProducto(q.id)).toHaveLength(0);
  });

  it("21. la foto de un color con todos sus SKU inactivos no viaja en el evento", async () => {
    const p = await crear({ publicar: true });
    const [rojo, azul] = p.colores;
    await subirFoto(
      operaciones,
      { productoId: p.id, colorId: rojo ?? null, archivo: await foto() },
      null,
      { almacen },
    );
    const skusRojo = await db()
      .select({ id: sku.id })
      .from(sku)
      .where(and(eq(sku.productoId, p.id), eq(sku.colorId, rojo ?? "")));
    for (const s of skusRojo) await cambiarEstadoSku(admin, s.id, false, null);
    const b = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: azul ?? null, archivo: await foto() },
      null,
      {
        almacen,
      },
    );
    const ultimo = (await eventosProducto(p.id)).at(-1);
    expect(ultimo).toEqual([expect.objectContaining({ id: b.fotoId, color_id: azul })]);
  });

  it("22. un producto sin color tiene una foto con color_id nulo que viaja como null", async () => {
    const p = await crear({ sinColor: true, publicar: true });
    const r = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: null, archivo: await foto() },
      null,
      { almacen },
    );
    const [f] = await filas(p.id);
    expect(f?.colorId).toBeNull();
    expect(f?.archivo).toContain("/sin-color/");
    expect((await eventosProducto(p.id)).at(-1)).toEqual([
      expect.objectContaining({ id: r.fotoId, color_id: null }),
    ]);
    // Una segunda foto «sin color» reemplaza a la primera (NULLS NOT DISTINCT).
    await subirFoto(operaciones, { productoId: p.id, colorId: null, archivo: await foto() }, null, {
      almacen,
    });
    expect((await filas(p.id)).filter((x) => x.reemplazadaEn === null)).toHaveLength(1);
    // Y la base no deja dos vigentes «sin color» aunque alguien lo intente directo.
    const vigente = (await filas(p.id)).find((x) => x.reemplazadaEn === null);
    await expect(
      db()
        .insert(productoFoto)
        .values({ ...vigente!, id: undefined, createdAt: undefined }),
    ).rejects.toThrow();
  });

  it("23. vendedora y encargada no pueden subir llamando directo; operaciones sí", async () => {
    const p = await crear();
    const color = p.colores[0] ?? null;
    for (const actor of [vendedora, encargada]) {
      expect(
        await codigoDe(
          subirFoto(actor, { productoId: p.id, colorId: color, archivo: await foto() }, null, {
            almacen,
          }),
        ),
      ).toBe("NO_AUTORIZADO");
      expect(await codigoDe(quitarFoto(actor, { productoId: p.id, colorId: color }, null))).toBe(
        "NO_AUTORIZADO",
      );
    }
    expect(await filas(p.id)).toHaveLength(0);
    await expect(
      subirFoto(operaciones, { productoId: p.id, colorId: color, archivo: await foto() }, null, {
        almacen,
      }),
    ).resolves.toMatchObject({ estado: "subida" });
    // Ver sí pueden.
    expect((await fotosDeProducto(vendedora, p.id)).some((c) => c.foto !== null)).toBe(true);
  });

  it("25. quitar en un producto publicado avisa, la quita igual y la audita; sin publicar, sin aviso", async () => {
    const p = await crear({ publicar: true });
    const color = p.colores[0] ?? null;
    const r = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: color, archivo: await foto() },
      null,
      { almacen },
    );
    expect(await quitarFoto(operaciones, { productoId: p.id, colorId: color }, null)).toEqual({
      aviso: "En la web este color quedará sin foto.",
    });
    expect((await filas(p.id))[0]).toMatchObject({ reemplazadaPor: null });
    expect((await filas(p.id))[0]?.reemplazadaEn).toBeInstanceOf(Date);
    const auditorias = await db()
      .select()
      .from(registroAuditoria)
      .where(eq(registroAuditoria.entidadId, r.fotoId));
    expect(auditorias.map((a) => a.accion).sort()).toEqual(["crear", "desactivar"]);
    // Quitar otra vez: ya no hay foto.
    expect(
      await codigoDe(quitarFoto(operaciones, { productoId: p.id, colorId: color }, null)),
    ).toBe("FOTO_NO_EXISTE");

    const q = await crear();
    await subirFoto(
      operaciones,
      { productoId: q.id, colorId: q.colores[0] ?? null, archivo: await foto() },
      null,
      {
        almacen,
      },
    );
    expect(
      await quitarFoto(operaciones, { productoId: q.id, colorId: q.colores[0] ?? null }, null),
    ).toEqual({
      aviso: null,
    });
  });

  it("26. una foto de 2400 × 1000 se guarda 2000 × 833", async () => {
    const p = await crear();
    await subirFoto(
      operaciones,
      { productoId: p.id, colorId: p.colores[0] ?? null, archivo: await foto(2400, 1000) },
      null,
      {
        almacen,
      },
    );
    expect((await filas(p.id))[0]).toMatchObject({ ancho: 2000, alto: 833 });
  });
});

describe("lecturas", () => {
  it("la lista filtra «sin foto» y da la miniatura del primer color con foto", async () => {
    const p = await crear();
    const [c1, c2] = p.colores;
    const r = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: c1 ?? null, archivo: await foto() },
      null,
      {
        almacen,
      },
    );
    const codigo = (await listarProductos(admin, { texto: `Foto ` })).find(
      (x) => x.id === p.id,
    )?.codigo;
    expect(codigo).toBeDefined();
    expect(
      (await listarProductos(admin, { texto: codigo, sinFoto: true })).map((x) => x.id),
    ).toEqual([p.id]);
    await subirFoto(
      operaciones,
      { productoId: p.id, colorId: c2 ?? null, archivo: await foto() },
      null,
      { almacen },
    );
    expect(await listarProductos(admin, { texto: codigo, sinFoto: true })).toHaveLength(0);
    const mapa = await miniaturasDeProductos(vendedora, [p.id]);
    expect(mapa.has(p.id)).toBe(true);
    const fotosColor = await fotosDeProducto(admin, p.id);
    expect(fotosColor).toHaveLength(2);
    expect(fotosColor.find((c) => c.colorId === c1)?.foto?.id).toBe(r.fotoId);

    const mini = await leerFotoErp(vendedora, r.fotoId, { miniatura: true }, { almacen });
    const meta = await sharp(Buffer.from(mini?.bytes ?? [])).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(240);
  });
});

describe("limpiarFotosReemplazadas (24)", () => {
  const DIA = 24 * 60 * 60 * 1000;

  it("borra a los 91 días lo reemplazado o quitado, nunca una vigente ni lo que la base no conoce", async () => {
    const p = await crear();
    const [c1, c2] = p.colores;
    const subir = async (colorId: string | null) =>
      (
        await subirFoto(operaciones, { productoId: p.id, colorId, archivo: await foto() }, null, {
          almacen,
        })
      ).fotoId;
    const reemplazada89 = await subir(c1 ?? null);
    const reemplazada91 = await subir(c1 ?? null);
    const vigenteVieja = await subir(c1 ?? null);
    const quitada91 = await subir(c2 ?? null);
    await quitarFoto(operaciones, { productoId: p.id, colorId: c2 ?? null }, null);

    const ahora = new Date();
    const hace = (dias: number) => new Date(ahora.getTime() - dias * DIA);
    // Se fechan las filas de esta prueba como si hubieran pasado los días.
    await db()
      .update(productoFoto)
      .set({ reemplazadaEn: hace(89) })
      .where(eq(productoFoto.id, reemplazada89));
    await db()
      .update(productoFoto)
      .set({ reemplazadaEn: hace(91) })
      .where(eq(productoFoto.id, reemplazada91));
    await db()
      .update(productoFoto)
      .set({ reemplazadaEn: hace(91) })
      .where(eq(productoFoto.id, quitada91));
    await db()
      .update(productoFoto)
      .set({ createdAt: hace(365) })
      .where(eq(productoFoto.id, vigenteVieja));

    // Un archivo que la base no conoce.
    const huerfano = claveFoto(p.id, c1 ?? null, "f".repeat(64)).clave;
    await almacen.guardar(huerfano, new Uint8Array([1]));

    await limpiarFotosReemplazadas({ ahora }, { almacen });
    const porId = new Map((await filas(p.id)).map((f) => [f.id, f]));
    for (const id of [reemplazada91, quitada91]) {
      const f = porId.get(id);
      expect(f?.archivoBorradoEn).toBeInstanceOf(Date);
      expect(await existe(f?.archivo ?? "")).toBe(false);
      expect(await existe(f?.archivoMiniatura ?? "")).toBe(false);
    }
    for (const id of [reemplazada89, vigenteVieja]) {
      const f = porId.get(id);
      expect(f?.archivoBorradoEn).toBeNull();
      expect(await existe(f?.archivo ?? "")).toBe(true);
    }
    expect(await existe(huerfano)).toBe(true);

    // 28 (parte de la API): una reemplazada hace 10 días se sirve si el producto está publicado;
    // la de archivo borrado no.
    await publicarEnWeb(admin, p.id, true, null);
    await db()
      .update(productoFoto)
      .set({ reemplazadaEn: hace(10) })
      .where(eq(productoFoto.id, reemplazada89));
    expect(await fotoParaTienda(reemplazada89, { ahora }, { almacen })).not.toBeNull();
    expect(await fotoParaTienda(reemplazada91, { ahora }, { almacen })).toBeNull();
    expect(await fotoParaTienda(vigenteVieja, { ahora }, { almacen })).not.toBeNull();
  });

  it("si la misma foto se volvió a subir, no borra el archivo que la vigente usa", async () => {
    const p = await crear();
    const color = p.colores[0] ?? null;
    const misma = await foto(1200, 1000, 77);
    const primera = (
      await subirFoto(operaciones, { productoId: p.id, colorId: color, archivo: misma }, null, {
        almacen,
      })
    ).fotoId;
    await subirFoto(
      operaciones,
      { productoId: p.id, colorId: color, archivo: await foto() },
      null,
      { almacen },
    );
    const otraVez = (
      await subirFoto(operaciones, { productoId: p.id, colorId: color, archivo: misma }, null, {
        almacen,
      })
    ).fotoId;
    await db()
      .update(productoFoto)
      .set({ reemplazadaEn: new Date(Date.now() - 100 * DIA) })
      .where(eq(productoFoto.id, primera));
    await limpiarFotosReemplazadas({}, { almacen });
    const vigente = (await filas(p.id)).find((f) => f.id === otraVez);
    expect(vigente?.reemplazadaEn).toBeNull();
    expect(await existe(vigente?.archivo ?? "")).toBe(true);
    expect((await filas(p.id)).find((f) => f.id === primera)?.archivoBorradoEn).toBeInstanceOf(
      Date,
    );
  });
});

describe("fotoParaTienda", () => {
  it("no publicado o id inexistente: null; vigente de un publicado: los bytes guardados", async () => {
    const p = await crear();
    const r = await subirFoto(
      operaciones,
      { productoId: p.id, colorId: p.colores[0] ?? null, archivo: await foto() },
      null,
      {
        almacen,
      },
    );
    expect(await fotoParaTienda(r.fotoId, {}, { almacen })).toBeNull();
    await publicarEnWeb(admin, p.id, true, null);
    const servida = await fotoParaTienda(r.fotoId, {}, { almacen });
    const [f] = await db()
      .select()
      .from(productoFoto)
      .where(and(eq(productoFoto.id, r.fotoId), isNull(productoFoto.reemplazadaEn)));
    expect(servida?.hash).toBe(f?.hash);
    expect(
      Buffer.from(servida?.bytes ?? []).equals(
        Buffer.from((await almacen.leer(f?.archivo ?? "")) ?? []),
      ),
    ).toBe(true);
    expect(
      await fotoParaTienda("00000000-0000-4000-8000-000000000000", {}, { almacen }),
    ).toBeNull();
  });
});
