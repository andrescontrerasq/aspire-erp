// Entrega B2c de docs/modulos/pedidos-mensaje.md (sección 8): despachar desde el central y
// entregar un recojo en la tienda. Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { movimientoKardex, pedidoMensaje, registroAuditoria } from "@aspire/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import {
  numeroOperacionNuevo,
  pedidoEsperandoPago,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { prepararPos, skuConStock as skuConStockTda2, type ContextoPos } from "../pruebas/pos";
import { confirmarPago, despacharPedido, entregarRecojo, obtenerPedido, type DatosPedido } from ".";

let ctx: ContextoPedidos;
let pos: ContextoPos;

beforeAll(async () => {
  ctx = await prepararPedidos();
  pos = await prepararPos("it.pedesp");
});

afterAll(async () => {
  await cerrarDb();
});

const db = () => obtenerDb();
const pedidoDe = async (id: string) =>
  (await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, id)))[0];

/** Lo que paga la cliente, confirmado por el gerente: deja el pedido `pagado`. */
async function pagar(pedidoId: string): Promise<void> {
  const { totales } = await obtenerPedido(ctx.admin, pedidoId);
  await confirmarPago(
    ctx.gerente,
    pedidoId,
    {
      medio: "yape",
      numeroOperacion: numeroOperacionNuevo(),
      monto: totales.total,
      pagadoEn: new Date(),
    },
    null,
  );
}

/** Un pedido de despacho desde el central, ya pagado. */
async function pedidoPagadoDeDespacho(): Promise<string> {
  const skuId = await skuConStock(ctx, { centro: 10 });
  const id = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
  await pagar(id);
  return id;
}

/** Un recojo en la tienda 2 (la de `prepararPos`), ya pagado. */
async function pedidoPagadoParaRecojoEnTda2(): Promise<string> {
  const skuId = await skuConStockTda2({ precio: "59.90", stock: 5, costo: "20" });
  const extra: Partial<DatosPedido> = {
    entrega: "recojo",
    localRecojoId: pos.tienda2,
    almacenOrigenId: pos.almacenTda2,
    direccion: null,
    distrito: null,
    costoEnvio: "0",
  };
  const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], extra);
  await pagar(id);
  return id;
}

describe("despachar desde el central", () => {
  it("pasa a despachado con courier, guía, quién y cuándo, sin mover el kardex otra vez", async () => {
    const id = await pedidoPagadoDeDespacho();
    // Solo los movimientos de este SKU: otras pruebas escriben kardex al mismo tiempo.
    const skuDelPedido = (await obtenerPedido(ctx.admin, id)).lineas[0]?.skuId ?? "";
    const movimientos = async () =>
      (
        await db()
          .select({ n: sql<number>`count(*)::int` })
          .from(movimientoKardex)
          .where(eq(movimientoKardex.skuId, skuDelPedido))
      )[0]?.n;
    const salidasAntes = await movimientos();
    await despacharPedido(
      ctx.operaciones,
      id,
      { courier: "Olva Courier", guia: "OLV-123456" },
      null,
    );
    const p = await pedidoDe(id);
    expect(p).toMatchObject({
      estado: "despachado",
      courier: "Olva Courier",
      guiaCourier: "OLV-123456",
      despachadoPor: ctx.operaciones.id,
    });
    expect(p?.despachadoEn).toBeInstanceOf(Date);
    const detalle = await obtenerPedido(ctx.admin, id);
    expect(detalle.historial.map((h) => h.estado).slice(-2)).toEqual(["pagado", "despachado"]);
    const [auditado] = await db()
      .select({ accion: registroAuditoria.accion })
      .from(registroAuditoria)
      .where(and(eq(registroAuditoria.entidadId, id), eq(registroAuditoria.accion, "despachar")));
    expect(auditado).toBeDefined();
    // La salida de stock ya ocurrió al pagar: despachar no registra otra.
    expect(await movimientos()).toBe(salidasAntes);
  });

  it("sin courier o sin número de guía no se despacha", async () => {
    const id = await pedidoPagadoDeDespacho();
    await expect(
      despacharPedido(ctx.operaciones, id, { courier: "  ", guia: "OLV-1" }, null),
    ).rejects.toMatchObject({ codigo: "COURIER_REQUERIDO" });
    await expect(
      despacharPedido(ctx.operaciones, id, { courier: "Olva", guia: "" }, null),
    ).rejects.toMatchObject({ codigo: "GUIA_REQUERIDA" });
    expect((await pedidoDe(id))?.estado).toBe("pagado");
  });

  it("solo un pedido pagado de despacho: no uno por pagar, ya despachado ni de recojo", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const porPagar = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    await expect(
      despacharPedido(ctx.operaciones, porPagar, { courier: "Olva", guia: "1" }, null),
    ).rejects.toMatchObject({ codigo: "TRANSICION_INVALIDA" });

    const id = await pedidoPagadoDeDespacho();
    await despacharPedido(ctx.operaciones, id, { courier: "Olva", guia: "1" }, null);
    await expect(
      despacharPedido(ctx.operaciones, id, { courier: "Olva", guia: "2" }, null),
    ).rejects.toMatchObject({ codigo: "TRANSICION_INVALIDA" });

    const recojo = await pedidoPagadoParaRecojoEnTda2();
    await expect(
      despacharPedido(ctx.operaciones, recojo, { courier: "Olva", guia: "3" }, null),
    ).rejects.toMatchObject({ codigo: "ENTREGA_NO_ES_DESPACHO" });
  });

  it("solo operaciones y admin despachan", async () => {
    const id = await pedidoPagadoDeDespacho();
    for (const actor of [ctx.encargada, ctx.vendedora, ctx.online, ctx.gerente, pos.encargada1]) {
      await expect(
        despacharPedido(actor, id, { courier: "Olva", guia: "1" }, null),
      ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    }
    await expect(
      despacharPedido(ctx.admin, id, { courier: "Olva", guia: "1" }, null),
    ).resolves.toBeUndefined();
  });

  it("dos despachos simultáneos del mismo pedido: vale uno", async () => {
    const id = await pedidoPagadoDeDespacho();
    const resultados = await Promise.allSettled([
      despacharPedido(ctx.operaciones, id, { courier: "Olva", guia: "A" }, null),
      despacharPedido(ctx.admin, id, { courier: "Shalom", guia: "B" }, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.find((r) => r.status === "rejected")).toMatchObject({
      reason: { codigo: "TRANSICION_INVALIDA" },
    });
  });
});

describe("entregar un recojo en la tienda", () => {
  it("la encargada de esa tienda lo entrega, sin courier ni guía", async () => {
    const id = await pedidoPagadoParaRecojoEnTda2();
    await entregarRecojo(pos.encargada1, id, null);
    expect(await pedidoDe(id)).toMatchObject({
      estado: "despachado",
      courier: null,
      guiaCourier: null,
      despachadoPor: pos.encargada1.id,
    });
    const detalle = await obtenerPedido(ctx.admin, id);
    expect(detalle.historial.map((h) => h.estado).slice(-2)).toEqual(["pagado", "despachado"]);
  });

  it("la vendedora de esa tienda y el admin también; otra tienda, operaciones y el resto no", async () => {
    const aLaVendedora = await pedidoPagadoParaRecojoEnTda2();
    await expect(entregarRecojo(pos.vendedora, aLaVendedora, null)).resolves.toBeUndefined();

    const alAdmin = await pedidoPagadoParaRecojoEnTda2();
    await expect(entregarRecojo(ctx.admin, alAdmin, null)).resolves.toBeUndefined();

    const id = await pedidoPagadoParaRecojoEnTda2();
    // La encargada y la vendedora demo trabajan en TDA1, no en la tienda del recojo.
    for (const actor of [ctx.encargada, ctx.vendedora, ctx.operaciones, ctx.online, ctx.gerente]) {
      await expect(entregarRecojo(actor, id, null)).rejects.toBeInstanceOf(ErrorNoAutorizado);
    }
    expect((await pedidoDe(id))?.estado).toBe("pagado");
  });

  it("un recojo en TDA1 lo entrega la encargada de TDA1", async () => {
    const skuId = await skuConStock(ctx, { centro: 0, tienda: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], pedidoRecojoTda1(ctx));
    await pagar(id);
    await expect(entregarRecojo(ctx.encargada, id, null)).resolves.toBeUndefined();
  });

  it("un pedido de despacho no se entrega como recojo, ni uno sin pagar", async () => {
    const despacho = await pedidoPagadoDeDespacho();
    await expect(entregarRecojo(ctx.admin, despacho, null)).rejects.toMatchObject({
      codigo: "ENTREGA_NO_ES_RECOJO",
    });
    const skuId = await skuConStockTda2({ precio: "59.90", stock: 5, costo: "20" });
    const porPagar = await pedidoEsperandoPago(ctx, [[skuId, 1]], {
      entrega: "recojo",
      localRecojoId: pos.tienda2,
      almacenOrigenId: pos.almacenTda2,
      direccion: null,
      distrito: null,
      costoEnvio: "0",
    });
    await expect(entregarRecojo(pos.encargada1, porPagar, null)).rejects.toMatchObject({
      codigo: "TRANSICION_INVALIDA",
    });
  });
});

function pedidoRecojoTda1(c: ContextoPedidos): Partial<DatosPedido> {
  return {
    entrega: "recojo",
    localRecojoId: c.tda1,
    almacenOrigenId: c.almacenTda1,
    direccion: null,
    distrito: null,
    costoEnvio: "0",
  };
}
