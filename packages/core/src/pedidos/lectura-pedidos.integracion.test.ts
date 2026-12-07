// Lo que leen las pantallas de los pedidos por mensaje (entrega C1a): el detalle con nombres y el
// mensaje de pago para volver a copiarlo. Se corren con `pnpm test:integracion`.
import { cerrarDb } from "@aspire/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import {
  pedidoBase,
  pedidoPagado,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { crearPedido, enviarAPago, obtenerPedido, textoDePagoDelPedido } from ".";

const HORA = 3_600_000;
let ctx: ContextoPedidos;

beforeAll(async () => {
  ctx = await prepararPedidos();
});

afterAll(async () => {
  await cerrarDb();
});

describe("detalle del pedido", () => {
  it("trae los nombres de quien atendió, del almacén, del producto y del historial", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await crearPedido(ctx.online, pedidoBase(ctx, [[skuId, 2]]), null);
    await enviarAPago(ctx.online, id, null);
    const d = await obtenerPedido(ctx.gerente, id);
    expect(d.atendidoPorNombre).toBe(ctx.online.nombre);
    expect(d.almacenOrigenNombre).not.toBe("");
    expect(d.localRecojoNombre).toBeNull();
    expect(d.lineas[0]?.descripcion).not.toBe(skuId);
    expect(d.historial.map((h) => h.usuarioNombre)).toEqual([ctx.online.nombre, ctx.online.nombre]);
  });

  it("un recojo trae el nombre de la tienda", async () => {
    const skuId = await skuConStock(ctx, { centro: 0, tienda: 5 });
    const id = await crearPedido(
      ctx.online,
      pedidoBase(ctx, [[skuId, 1]], {
        entrega: "recojo",
        localRecojoId: ctx.tda1,
        almacenOrigenId: ctx.almacenTda1,
        direccion: null,
        distrito: null,
        costoEnvio: "0",
      }),
      null,
    );
    expect((await obtenerPedido(ctx.online, id)).localRecojoNombre).not.toBeNull();
  });
});

describe("mensaje de pago de un pedido", () => {
  it("es el mismo que devolvió enviarAPago y lo ve quien puede ver el pedido", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await crearPedido(ctx.online, pedidoBase(ctx, [[skuId, 1]]), null);
    const enviado = await enviarAPago(ctx.online, id, null);
    expect(await textoDePagoDelPedido(ctx.online, id)).toBe(enviado.texto);
    expect(await textoDePagoDelPedido(ctx.gerente, id)).toBe(enviado.texto);
    await expect(textoDePagoDelPedido(ctx.vendedora, id)).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });

  it("no hay mensaje si el pedido es nuevo, ya está pagado o la reserva venció", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const nuevo = await crearPedido(ctx.online, pedidoBase(ctx, [[skuId, 1]]), null);
    expect(await textoDePagoDelPedido(ctx.online, nuevo)).toBeNull();

    const pagado = await pedidoPagado(ctx, [[skuId, 1]]);
    expect(await textoDePagoDelPedido(ctx.online, pagado.pedidoId)).toBeNull();

    const vigente = await crearPedido(ctx.online, pedidoBase(ctx, [[skuId, 1]]), null);
    const { venceEn } = await enviarAPago(ctx.online, vigente, null);
    expect(
      await textoDePagoDelPedido(ctx.online, vigente, {
        ahora: new Date(venceEn.getTime() - 1000),
      }),
    ).not.toBeNull();
    expect(
      await textoDePagoDelPedido(ctx.online, vigente, {
        ahora: new Date(venceEn.getTime() + HORA),
      }),
    ).toBeNull();
  });
});
