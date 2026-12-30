// Compra sin orden de un producto con serie (docs/modulos/garantias.md 4.3, entrega 10.5e): las
// series se guardan con la línea y tienen que ser tantas como unidades desde que se registra, no
// recién al liberarse (si no, la compra quedaba trabada sin poder liberarse). `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { numeroSerie, sku } from "@aspire/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import {
  actorDemo,
  almacenDeLocal,
  codigoDe,
  crearSkuDePrueba,
  rucAlAzar,
} from "../pruebas/integracion";
import { activarSerie } from "../series/servicio-activacion";
import { crearProveedor, crearRecepcionSinOrden, liberarRecepcion } from ".";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let compras: ActorConDatos;
let central: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  compras = await actorDemo("demo.compras");
  central = await almacenDeLocal("CEN");
});

afterAll(async () => {
  await cerrarDb();
});

const nueva = () => `SN-${randomBytes(5).toString("hex").toUpperCase()}`;

async function skuConSerie(): Promise<{ skuId: string; productoId: string }> {
  const skuId = await crearSkuDePrueba(admin.id);
  const [f] = await obtenerDb().select({ p: sku.productoId }).from(sku).where(eq(sku.id, skuId));
  const productoId = f?.p ?? "";
  await activarSerie(admin, { productoId, series: [] }, null);
  return { skuId, productoId };
}

async function comprar(skuId: string, series: string[]) {
  const ruc = rucAlAzar();
  const { id: proveedorId } = await crearProveedor(
    admin,
    {
      ruc,
      razonSocial: `Proveedor de series ${ruc}`,
      contacto: null,
      telefono: null,
      email: null,
      direccion: null,
    },
    null,
  );
  return crearRecepcionSinOrden(
    compras,
    {
      proveedorId,
      almacenId: central,
      conCreditoFiscal: true,
      guiaProveedor: "",
      observacion: "",
      lineas: [
        {
          skuId,
          cantidad: 3,
          afectacionIgv: "10",
          precio: { tipo: "valor_unitario", monto: "50.00" },
        },
      ],
      series: { [skuId]: series },
    },
    null,
  );
}

describe("compra sin orden con serie", () => {
  it("con menos o sin series no se registra (SERIES_INCOMPLETAS)", async () => {
    const { skuId } = await skuConSerie();
    expect(await codigoDe(comprar(skuId, [nueva(), nueva()]))).toBe("SERIES_INCOMPLETAS");
    expect(await codigoDe(comprar(skuId, []))).toBe("SERIES_INCOMPLETAS");
  });

  it("con una serie por unidad queda por liberar y al liberarse las series entran al stock", async () => {
    const { skuId, productoId } = await skuConSerie();
    const series = [nueva(), nueva(), nueva()];
    const r = await comprar(skuId, series);
    await liberarRecepcion(operaciones, r.id, null);
    const filas = await obtenerDb()
      .select({ estado: numeroSerie.estado, almacenId: numeroSerie.almacenId })
      .from(numeroSerie)
      .where(and(eq(numeroSerie.productoId, productoId), inArray(numeroSerie.serie, series)));
    expect(filas).toHaveLength(3);
    expect(filas.every((f) => f.estado === "en_stock" && f.almacenId === central)).toBe(true);
  });
});
