// Entrega B2c de docs/modulos/pedidos-mensaje.md (sección 5): una reserva activa no se puede
// vender en caja ni sacar en una transferencia. Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { existencia } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearTransferencia, enviarTransferencia } from "../inventario";
import {
  numeroOperacionNuevo,
  pedidoBase,
  pedidoEsperandoPago,
  prepararPedidos,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import {
  cajaLista,
  prepararPos,
  skuConStock,
  stockDe,
  ventaSimple,
  type ContextoPos,
} from "../pruebas/pos";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  cancelarPedido,
  confirmarPago,
  crearPedido,
  enviarAPago,
  obtenerPedido,
  type DatosPedido,
} from ".";

const HORA = 3_600_000;
let ctx: ContextoPedidos;
let pos: ContextoPos;

beforeAll(async () => {
  ctx = await prepararPedidos();
  pos = await prepararPos("it.pedres");
});

afterAll(async () => {
  await cerrarDb();
});

/** Un recojo en la tienda 2: reserva stock del almacén de esa tienda, el mismo que vende su caja. */
const recojoEnTda2 = (): Partial<DatosPedido> => ({
  entrega: "recojo",
  localRecojoId: pos.tienda2,
  almacenOrigenId: pos.almacenTda2,
  direccion: null,
  distrito: null,
  costoEnvio: "0",
});

/** SKU con `stock` en TDA2 y `reservadas` apartadas por un pedido esperando pago. */
async function skuConReserva(stock: number, reservadas: number, ahora?: Date) {
  const skuId = await skuConStock({ precio: "59.90", stock, costo: "20" });
  const pedidoId = await pedidoEsperandoPago(ctx, [[skuId, reservadas]], recojoEnTda2(), ahora);
  return { skuId, pedidoId };
}

describe("el POS respeta las reservas", () => {
  it("existencia 5 con 4 reservadas: vende 1 y rechaza 2 diciendo cuánto hay disponible", async () => {
    const { token } = await cajaLista();
    const { skuId } = await skuConReserva(5, 4);
    await expect(
      registrarVenta(pos.vendedora, token, ventaSimple(skuId, 2, "120.00"), null),
    ).rejects.toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
      faltantes: [{ skuId, disponible: 1, solicitado: 2 }],
    });
    expect(await stockDe(skuId)).toBe(5);
    await registrarVenta(pos.vendedora, token, ventaSimple(skuId, 1, "60.00"), null);
    expect(await stockDe(skuId)).toBe(4);
  });

  it("una reserva vencida o cancelada ya no aparta nada", async () => {
    const { token } = await cajaLista();
    const vencida = await skuConReserva(5, 4, new Date(Date.now() - 4 * HORA));
    await registrarVenta(pos.vendedora, token, ventaSimple(vencida.skuId, 5, "300.00"), null);
    expect(await stockDe(vencida.skuId)).toBe(0);

    const cancelada = await skuConReserva(5, 4);
    await cancelarPedido(ctx.online, cancelada.pedidoId, "Ya no lo quiere", null);
    await registrarVenta(pos.vendedora, token, ventaSimple(cancelada.skuId, 5, "300.00"), null);
    expect(await stockDe(cancelada.skuId)).toBe(0);
  });

  it("una reserva consumida por el pago no se cuenta dos veces", async () => {
    const { token } = await cajaLista();
    const { skuId, pedidoId } = await skuConReserva(5, 2);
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
    // El pago sacó 2 del kardex: quedan 3 y ninguna reserva activa.
    expect(await stockDe(skuId)).toBe(3);
    await registrarVenta(pos.vendedora, token, ventaSimple(skuId, 3, "180.00"), null);
    expect(await stockDe(skuId)).toBe(0);
  });

  it("sin reservas la venta de caja se comporta como siempre", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 3, costo: "20" });
    await registrarVenta(pos.vendedora, token, ventaSimple(skuId, 3, "180.00"), null);
    expect(await stockDe(skuId)).toBe(0);
    await expect(
      registrarVenta(pos.vendedora, token, ventaSimple(skuId, 1, "60.00"), null),
    ).rejects.toMatchObject({ codigo: "STOCK_INSUFICIENTE" });
  });

  it("la última unidad entre una venta de caja y un pedido: gana una", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 1, costo: "20" });
    const pedidoId = await crearPedido(ctx.online, pedidoBaseEnTda2(skuId), null);
    const resultados = await Promise.allSettled([
      registrarVenta(pos.vendedora, token, ventaSimple(skuId, 1, "60.00"), null),
      enviarAPago(ctx.online, pedidoId, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.find((r) => r.status === "rejected")).toMatchObject({
      reason: { codigo: "STOCK_INSUFICIENTE" },
    });
  });
});

describe("las transferencias respetan las reservas", () => {
  it("un envío que pasa de lo no reservado se rechaza; uno dentro de lo disponible sale", async () => {
    const { skuId } = await skuConReserva(5, 4);
    const nueva = (cantidad: number) =>
      crearTransferencia(
        ctx.operaciones,
        {
          almacenOrigenId: pos.almacenTda2,
          almacenDestinoId: ctx.almacenCentral,
          observacion: "",
          lineas: [{ skuId, cantidad }],
        },
        null,
      );
    const dos = await nueva(2);
    await expect(enviarTransferencia(ctx.operaciones, dos.id, null)).rejects.toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
    });
    expect(await existenciaEnTda2(skuId)).toBe(5);

    const una = await nueva(1);
    await enviarTransferencia(ctx.operaciones, una.id, null);
    expect(await existenciaEnTda2(skuId)).toBe(4);
  });
});

function pedidoBaseEnTda2(skuId: string): DatosPedido {
  return pedidoBase(ctx, [[skuId, 1]], recojoEnTda2());
}

async function existenciaEnTda2(skuId: string): Promise<number> {
  const [fila] = await obtenerDb()
    .select({ cantidad: existencia.cantidad })
    .from(existencia)
    .where(and(eq(existencia.almacenId, pos.almacenTda2), eq(existencia.skuId, skuId)));
  return fila?.cantidad ?? 0;
}
