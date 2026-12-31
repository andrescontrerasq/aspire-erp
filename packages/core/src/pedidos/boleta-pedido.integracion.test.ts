// La boleta de un pedido por chat se abre y se imprime (docs/modulos/pedidos-mensaje.md, 17.2).
import { cerrarDb, obtenerDb } from "@aspire/db";
import { pedidoMensaje } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import {
  pagarPedido,
  pedidoEsperandoPago,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import * as pos from "../pruebas/pos";
import { leerTicket, registrarVenta } from "../ventas";

let ctx: ContextoPedidos;
let contador: ActorConDatos;
let ventaId: string;

beforeAll(async () => {
  ctx = await prepararPedidos();
  contador = await actorDemo("demo.contador");
  const skuId = await skuConStock(ctx, { centro: 5 });
  const pedidoId = await pedidoEsperandoPago(ctx, [[skuId, 2]], { costoEnvio: "10.00" });
  await pagarPedido(ctx, pedidoId);
  const [p] = await obtenerDb()
    .select({ ventaId: pedidoMensaje.ventaId })
    .from(pedidoMensaje)
    .where(eq(pedidoMensaje.id, pedidoId));
  ventaId = p?.ventaId ?? "";
});

afterAll(async () => {
  await cerrarDb();
});

describe("boleta de un pedido por chat", () => {
  it("BC-01: operaciones la ve con su envío, su pago y el total, sin caja", async () => {
    const t = await leerTicket(ctx.operaciones, ventaId);
    expect(t.cajaNombre).toBeNull();
    expect(t.comprobante).toMatchObject({ tipo: "03", serie: "B003" });
    // 2 × 59.90 + 10.00 de envío.
    expect(t.total).toBe("129.80");
    expect(t.lineas.map((l) => l.total).sort()).toEqual(["10.00", "119.80"]);
    expect(t.pagos).toEqual([expect.objectContaining({ medio: "yape", monto: "129.80" })]);
    expect(t.atendio).toBe(ctx.online.nombre);
    // Las reglas de cambio de un pedido por chat (sección 14, puntos 23 y 24).
    expect(t.politica[0]).toBe(
      "Hasta 15 días desde el despacho, en cualquiera de nuestras tiendas, con este comprobante.",
    );
  });

  it("BC-02: la vendedora online ve la de su pedido; el gerente también", async () => {
    expect((await leerTicket(ctx.online, ventaId)).total).toBe("129.80");
    expect((await leerTicket(ctx.gerente, ventaId)).total).toBe("129.80");
  });

  it("BC-03: quien no ve el pedido no ve su boleta", async () => {
    const otra = { ...ctx.online, id: ctx.gerente.id };
    expect(await codigoDe(leerTicket(otra, ventaId))).toBe("VENTA_NO_EXISTE");
    // Sale del central y se despacha: no es de ninguna tienda.
    expect(await codigoDe(leerTicket(ctx.encargada, ventaId))).toBe("VENTA_NO_EXISTE");
    expect(await codigoDe(leerTicket(ctx.vendedora, ventaId))).toBe("VENTA_NO_EXISTE");
  });

  it("BC-04: un ticket de caja sigue cerrado para ellos", async () => {
    const { vendedora } = await pos.prepararPos("it.bolped");
    const { token } = await pos.cajaLista();
    const skuId = await pos.skuConStock({ precio: "10.00", stock: 1, costo: "5" });
    const venta = await registrarVenta(vendedora, token, pos.ventaSimple(skuId, 1, "10"), null);
    for (const actor of [ctx.gerente, ctx.operaciones, ctx.online]) {
      expect(await codigoDe(leerTicket(actor, venta.ventaId))).toBe("NO_AUTORIZADO");
    }
    // BC-06: el de caja no cambia.
    const t = await leerTicket(vendedora, venta.ventaId);
    expect(t.cajaNombre).not.toBeNull();
    expect(t.politica[0]).toBe("Hasta 15 días desde la compra, con este comprobante.");
  });

  it("BC-05: el admin y el contador la ven", async () => {
    expect((await leerTicket(ctx.admin, ventaId)).total).toBe("129.80");
    expect((await leerTicket(contador, ventaId)).total).toBe("129.80");
  });
});
