// Transferencias contra PostgreSQL (docs/modulos/inventario.md, sección 8).
// Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { almacen, existencia, local, sku, transferencia } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, almacenTransito, crearSkuDePrueba } from "../pruebas/integracion";
import { obtenerTransferencia } from "./consultas-transferencias";
import { aprobarAjuste } from "./servicio-ajustes";
import {
  anularTransferencia,
  crearTransferencia,
  enviarTransferencia,
  recibirTransferencia,
} from "./servicio-transferencias";
import { cargarStockDePrueba, crearLocalDePrueba } from "./stock-de-prueba";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let transito: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  transito = await almacenTransito();
});

afterAll(async () => {
  await cerrarDb();
});

async function localNuevo(): Promise<{ codigo: string; almacenId: string }> {
  const codigo = `IT${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  await crearLocalDePrueba({ codigo, creadoPor: "demo.admin" });
  const [a] = await obtenerDb()
    .select({ id: almacen.id })
    .from(almacen)
    .innerJoin(local, eq(local.id, almacen.localId))
    .where(eq(local.codigo, codigo));
  return { codigo, almacenId: a?.id ?? "" };
}

async function codigoDe(skuId: string): Promise<string> {
  const [f] = await obtenerDb().select({ c: sku.codigoSku }).from(sku).where(eq(sku.id, skuId));
  return f?.c ?? "";
}

async function saldo(almacenId: string, skuId: string) {
  const [f] = await obtenerDb()
    .select({ cantidad: existencia.cantidad, costoPromedio: existencia.costoPromedio })
    .from(existencia)
    .where(and(eq(existencia.almacenId, almacenId), eq(existencia.skuId, skuId)));
  return f ?? { cantidad: 0, costoPromedio: null };
}

describe("transferencia con faltante y sobrante", () => {
  it("envía, recibe a ciegas y deja el faltante por resolver en tránsito", async () => {
    const [origen, destino] = [await localNuevo(), await localNuevo()];
    const [camiseta, short, extra] = [
      await crearSkuDePrueba(admin.id),
      await crearSkuDePrueba(admin.id),
      await crearSkuDePrueba(admin.id),
    ];
    for (const [id, n] of [
      [camiseta, 10],
      [short, 2],
    ] as const) {
      await cargarStockDePrueba({
        codigoSku: await codigoDe(id),
        codigoLocal: origen.codigo,
        cantidad: n,
        costo: "30.00",
        creadoPor: "demo.operaciones",
        aprobadoPor: "demo.admin",
      });
    }

    const tr = await crearTransferencia(
      operaciones,
      {
        almacenOrigenId: origen.almacenId,
        almacenDestinoId: destino.almacenId,
        observacion: "",
        lineas: [
          { skuId: camiseta, cantidad: 4 },
          { skuId: short, cantidad: 2 },
          { skuId: camiseta, cantidad: 6 },
        ],
      },
      null,
    );
    // El borrador no mueve stock.
    expect((await saldo(origen.almacenId, camiseta)).cantidad).toBe(10);

    await enviarTransferencia(operaciones, tr.id, null);
    expect(await saldo(origen.almacenId, camiseta)).toMatchObject({ cantidad: 0 });
    const enTransito = await saldo(transito, camiseta);
    expect(enTransito.cantidad).toBeGreaterThanOrEqual(10);

    // Quien envió no recibe (ni por la app ni en la base).
    await expect(
      recibirTransferencia(
        operaciones,
        { transferenciaId: tr.id, lecturas: [{ skuId: camiseta, cantidad: 1 }] },
        null,
      ),
    ).rejects.toMatchObject({ motivo: "separacion_funciones" });

    const recibida = await recibirTransferencia(
      admin,
      {
        transferenciaId: tr.id,
        lecturas: [
          { skuId: camiseta, cantidad: 5 },
          { skuId: camiseta, cantidad: 4 },
          { skuId: short, cantidad: 2 },
          { skuId: extra, cantidad: 1 },
        ],
      },
      null,
    );
    expect(recibida).toMatchObject({
      estado: "recibida_con_diferencias",
      faltantes: 1,
      sobrantes: 1,
    });
    // Llegó 9 de 10 al costo de origen; la que falta sigue en tránsito.
    expect(await saldo(destino.almacenId, camiseta)).toEqual({
      cantidad: 9,
      costoPromedio: "30.000000",
    });
    expect(await saldo(destino.almacenId, extra)).toEqual({ cantidad: 0, costoPromedio: null });

    const detalle = await obtenerTransferencia(admin, tr.id);
    expect(
      detalle.lineas.map((l) => [l.skuId, l.cantidadEnviada, l.cantidadRecibida]).sort(),
    ).toEqual(
      [
        [camiseta, 10, 9],
        [short, 2, 2],
      ].sort(),
    );
    expect(detalle.ajustes.map((a) => a.motivo).sort()).toEqual([
      "diferencia_transferencia",
      "otro",
    ]);

    // Al aprobar el faltante, sale de tránsito.
    const antes = (await saldo(transito, camiseta)).cantidad;
    await aprobarAjuste(operaciones, recibida.ajusteFaltanteId ?? "", null);
    expect((await saldo(transito, camiseta)).cantidad).toBe(antes - 1);
  });

  it("no envía más de lo que hay y una anulada no se envía", async () => {
    const [origen, destino] = [await localNuevo(), await localNuevo()];
    const pelota = await crearSkuDePrueba(admin.id);
    await cargarStockDePrueba({
      codigoSku: await codigoDe(pelota),
      codigoLocal: origen.codigo,
      cantidad: 1,
      costo: "40.00",
      creadoPor: "demo.operaciones",
      aprobadoPor: "demo.admin",
    });
    const datos = {
      almacenOrigenId: origen.almacenId,
      almacenDestinoId: destino.almacenId,
      observacion: "",
      lineas: [{ skuId: pelota, cantidad: 2 }],
    };
    const tr = await crearTransferencia(admin, datos, null);
    await expect(enviarTransferencia(admin, tr.id, null)).rejects.toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
    });
    await anularTransferencia(admin, tr.id, null);
    await expect(enviarTransferencia(admin, tr.id, null)).rejects.toMatchObject({
      codigo: "ESTADO_TRANSFERENCIA",
    });
    const [fila] = await obtenerDb()
      .select({ estado: transferencia.estado })
      .from(transferencia)
      .where(eq(transferencia.id, tr.id));
    expect(fila?.estado).toBe("anulada");
  });
});

describe("recepción ciega", () => {
  it("quien solo recibe no ve las cantidades enviadas mientras está en camino", async () => {
    const encargada = await actorDemo("demo.encargada");
    const [tda1] = await obtenerDb()
      .select({ id: almacen.id })
      .from(almacen)
      .innerJoin(local, eq(local.id, almacen.localId))
      .where(eq(local.codigo, "TDA1"));
    const origen = await localNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    await cargarStockDePrueba({
      codigoSku: await codigoDe(pelota),
      codigoLocal: origen.codigo,
      cantidad: 3,
      costo: "40.00",
      creadoPor: "demo.operaciones",
      aprobadoPor: "demo.admin",
    });
    const tr = await crearTransferencia(
      operaciones,
      {
        almacenOrigenId: origen.almacenId,
        almacenDestinoId: tda1?.id ?? "",
        observacion: "",
        lineas: [{ skuId: pelota, cantidad: 3 }],
      },
      null,
    );
    await enviarTransferencia(operaciones, tr.id, null);

    const vista = await obtenerTransferencia(encargada, tr.id);
    expect(vista.puedeRecibir).toBe(true);
    expect(vista.lineas.map((l) => l.cantidadEnviada)).toEqual([null]);
    expect(vista.unidades).toBeNull();
    const paraOperaciones = await obtenerTransferencia(operaciones, tr.id);
    expect(paraOperaciones.lineas.map((l) => l.cantidadEnviada)).toEqual([3]);
    expect(paraOperaciones.puedeRecibir).toBe(false);

    await recibirTransferencia(
      encargada,
      { transferenciaId: tr.id, lecturas: [{ skuId: pelota, cantidad: 3 }] },
      null,
    );
    expect((await obtenerTransferencia(encargada, tr.id)).lineas[0]?.cantidadEnviada).toBe(3);
  });
});
