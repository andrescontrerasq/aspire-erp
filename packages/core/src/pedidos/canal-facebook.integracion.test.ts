// Facebook como canal de un pedido por mensaje (docs/modulos/pedidos-mensaje.md, 17.3).
import { cerrarDb, obtenerDb } from "@aspire/db";
import { pedidoMensaje, venta } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  pagarPedido,
  pedidoEsperandoPago,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { listarBandeja } from "../tienda";
import { obtenerPedido } from ".";

let ctx: ContextoPedidos;

beforeAll(async () => {
  ctx = await prepararPedidos();
});

afterAll(async () => {
  await cerrarDb();
});

describe("pedidos por Facebook", () => {
  it("FB-01 y FB-02: la venta queda con su canal y serie, y la bandeja los filtra", async () => {
    const skuId = await skuConStock(ctx, { centro: 3 });
    const deInstagram = await pedidoEsperandoPago(ctx, [[skuId, 1]], { canal: "instagram" });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], { canal: "facebook" });
    await pagarPedido(ctx, id);

    expect((await obtenerPedido(ctx.gerente, id)).comprobante?.numero).toMatch(/^B003-/);
    const [v] = await obtenerDb()
      .select({ canal: venta.canal })
      .from(pedidoMensaje)
      .innerJoin(venta, eq(venta.id, pedidoMensaje.ventaId))
      .where(eq(pedidoMensaje.id, id));
    expect(v?.canal).toBe("facebook");

    const vistos = await listarBandeja(ctx.online, { canal: "facebook" });
    expect(vistos.every((p) => p.canal === "facebook")).toBe(true);
    expect(vistos.map((p) => p.id)).toContain(id);
    expect(vistos.map((p) => p.id)).not.toContain(deInstagram);
  });
});
