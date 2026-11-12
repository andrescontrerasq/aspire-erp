// Tomas de inventario contra PostgreSQL (docs/modulos/inventario.md, sección 7).
// Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { ajusteLinea, almacen, local, sku, tomaInventario } from "@aspire/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, crearSkuDePrueba } from "../pruebas/integracion";
import { obtenerToma, vistaConteo } from "./consultas-tomas";
import { aprobarAjuste } from "./servicio-ajustes";
import {
  abrirToma,
  anularToma,
  borrarUltimaLectura,
  cerrarConteoDeToma,
  cerrarTomaDeInventario,
  guardarCostosIniciales,
  marcarZonaContada,
  registrarLectura,
} from "./servicio-tomas";
import { cargarStockDePrueba } from "./stock-de-prueba";

let admin: ActorConDatos;
let operaciones: ActorConDatos;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
});

afterAll(async () => {
  await cerrarDb();
});

async function codigoDe(skuId: string): Promise<string> {
  const [fila] = await obtenerDb()
    .select({ codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.id, skuId));
  return fila?.codigo ?? "";
}

/** El primer código de establecimiento libre, de 9999 hacia abajo (es único). */
async function establecimientoLibre(): Promise<string> {
  const usados = new Set(
    (await obtenerDb().select({ c: local.codigoEstablecimientoSunat }).from(local)).map((f) => f.c),
  );
  for (let n = 9999; n >= 1000; n--) if (!usados.has(String(n))) return String(n);
  throw new Error("No quedan códigos de establecimiento libres.");
}

/**
 * Un local propio para cada prueba: así ninguna otra toma abierta (ni otra prueba) choca con
 * «una toma abierta por almacén», y el stock de otros SKUs no se mezcla.
 */
async function almacenNuevo(): Promise<{ almacenId: string; codigoLocal: string }> {
  const codigoLocal = `IT${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const db = obtenerDb();
  const [l] = await db
    .insert(local)
    .values({
      codigo: codigoLocal,
      nombre: `Local ${codigoLocal}`,
      tipo: "tienda",
      direccion: "Dirección de prueba",
      ubigeo: "150101",
      codigoEstablecimientoSunat: await establecimientoLibre(),
      createdBy: admin.id,
    })
    .returning({ id: local.id });
  if (!l) throw new Error("No se pudo crear el local de prueba.");
  const [a] = await db
    .insert(almacen)
    .values({ localId: l.id, nombre: "Principal", createdBy: admin.id })
    .returning({ id: almacen.id });
  if (!a) throw new Error("No se pudo crear el almacén de prueba.");
  return { almacenId: a.id, codigoLocal };
}

describe("toma completa", () => {
  it("conteo ciego por zonas, recuento de lo que no cuadra y ajuste de conteo", async () => {
    const { almacenId, codigoLocal } = await almacenNuevo();
    const [pelota, guante, short] = [
      await crearSkuDePrueba(admin.id),
      await crearSkuDePrueba(admin.id),
      await crearSkuDePrueba(admin.id),
    ];
    for (const [id, cantidad] of [
      [pelota, 8],
      [guante, 2],
    ] as const) {
      await cargarStockDePrueba({
        codigoSku: await codigoDe(id),
        codigoLocal,
        cantidad,
        costo: "10.00",
        creadoPor: "demo.operaciones",
        aprobadoPor: "demo.admin",
      });
    }

    const toma = await abrirToma(
      operaciones,
      {
        almacenId,
        tipo: "completa",
        categoriaIds: [],
        marcaIds: [],
        zonas: ["Pared", "Trastienda"],
      },
      null,
    );
    await expect(
      abrirToma(
        operaciones,
        { almacenId, tipo: "completa", categoriaIds: [], marcaIds: [], zonas: ["Otra"] },
        null,
      ),
    ).rejects.toMatchObject({ codigo: "TOMA_ABIERTA" });

    const detalle = await obtenerToma(operaciones, toma.id);
    const [pared, trastienda] = detalle.zonas;
    const leer = async (zonaId: string | null, skuId: string, cantidad = 1) =>
      registrarLectura(admin, { tomaId: toma.id, zonaId, codigo: await codigoDe(skuId), cantidad });

    // Pared: 5 pelotas y un guante leído por error que se borra. Trastienda: 3 pelotas, 1 short.
    await leer(pared?.id ?? null, pelota, 5);
    await leer(pared?.id ?? null, guante);
    await borrarUltimaLectura(admin, { tomaId: toma.id, zonaId: pared?.id ?? null });
    await leer(trastienda?.id ?? null, pelota, 3);
    await leer(trastienda?.id ?? null, short);
    const vista = await vistaConteo(admin, toma.id, pared?.id ?? null);
    expect(vista.contado.map((c) => c.cantidad)).toEqual([5]);

    await expect(cerrarConteoDeToma(operaciones, toma.id, null)).rejects.toMatchObject({
      codigo: "ZONAS_PENDIENTES",
    });
    for (const z of [pared, trastienda]) {
      await marcarZonaContada(admin, { tomaId: toma.id, zonaId: z?.id ?? "" });
    }
    const conteo = await cerrarConteoDeToma(operaciones, toma.id, null);
    // El guante no se escaneó (0 de 2) y el short no estaba en el sistema: los dos a recuento.
    expect(conteo).toEqual({ recuento: 2, ajusteId: null });
    const enRecuento = await obtenerToma(operaciones, toma.id);
    expect(enRecuento.aRecontar.map((r) => r.skuId).sort()).toEqual([guante, short].sort());
    expect(enRecuento.resultados).toEqual([]);

    // Recuento: aparecen los 2 guantes; el short sí estaba. Una pelota ya no se puede recontar.
    await leer(null, guante, 2);
    await leer(null, short);
    await expect(leer(null, pelota)).rejects.toMatchObject({ codigo: "NO_REQUIERE_RECUENTO" });
    const { ajusteId } = await cerrarTomaDeInventario(operaciones, toma.id, null);

    const cerrada = await obtenerToma(operaciones, toma.id);
    expect(cerrada.estado).toBe("cerrada");
    expect(
      cerrada.resultados
        .map((r) => [r.skuId, r.sistema, r.conteo, r.recuento, r.final])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual(
      [
        [pelota, 8, 8, null, 8],
        [guante, 2, 0, 2, 2],
        [short, 0, 1, 1, 1],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    const lineas = await obtenerDb()
      .select({ skuId: ajusteLinea.skuId, contada: ajusteLinea.cantidadContada })
      .from(ajusteLinea)
      .where(eq(ajusteLinea.ajusteId, ajusteId ?? ""));
    expect(lineas).toEqual([{ skuId: short, contada: 1 }]);
  });

  it("una toma anulada libera el almacén", async () => {
    const { almacenId } = await almacenNuevo();
    const datos = {
      almacenId,
      tipo: "completa" as const,
      categoriaIds: [],
      marcaIds: [],
      zonas: ["Vitrina"],
    };
    const toma = await abrirToma(operaciones, datos, null);
    await anularToma(operaciones, toma.id, null);
    await expect(abrirToma(operaciones, datos, null)).resolves.toBeDefined();
  });
});

describe("toma inicial", () => {
  it("lo contado arma el inventario inicial; los costos los pone quien ve costos y lo aprueba otro", async () => {
    const { almacenId } = await almacenNuevo();
    const [m, l] = [await crearSkuDePrueba(admin.id), await crearSkuDePrueba(admin.id)];
    const toma = await abrirToma(
      operaciones,
      { almacenId, tipo: "inicial", categoriaIds: [], marcaIds: [], zonas: ["Todo"] },
      null,
    );
    const [zona] = (await obtenerToma(operaciones, toma.id)).zonas;
    for (const [id, n] of [
      [m, 4],
      [l, 2],
    ] as const) {
      await registrarLectura(admin, {
        tomaId: toma.id,
        zonaId: zona?.id ?? null,
        codigo: await codigoDe(id),
        cantidad: n,
      });
    }
    await marcarZonaContada(admin, { tomaId: toma.id, zonaId: zona?.id ?? "" });
    const { recuento, ajusteId } = await cerrarConteoDeToma(operaciones, toma.id, null);
    expect(recuento).toBe(0);

    await expect(aprobarAjuste(admin, ajusteId ?? "", null)).rejects.toMatchObject({
      codigo: "COSTO_REQUERIDO",
    });
    const vendedora = await actorDemo("demo.vendedora");
    await expect(
      guardarCostosIniciales(
        vendedora,
        { ajusteId: ajusteId ?? "", porProducto: [], porSku: [] },
        null,
      ),
    ).rejects.toMatchObject({ motivo: "rol" });

    const productos = await obtenerDb()
      .select({ skuId: sku.id, productoId: sku.productoId })
      .from(sku)
      .where(inArray(sku.id, [m, l]));
    const { sinCosto } = await guardarCostosIniciales(
      operaciones,
      {
        ajusteId: ajusteId ?? "",
        porProducto: productos.map((p) => ({
          productoId: p.productoId,
          costo: "20.00",
          estimado: false,
        })),
        porSku: [{ skuId: l, costo: "18.50", estimado: true }],
      },
      null,
    );
    expect(sinCosto).toBe(0);
    await aprobarAjuste(admin, ajusteId ?? "", null);
    const [estado] = await obtenerDb()
      .select({ estado: tomaInventario.estado })
      .from(tomaInventario)
      .where(and(eq(tomaInventario.id, toma.id)));
    expect(estado?.estado).toBe("cerrada");
  });
});
