// Un local desactivado no toma ventas nuevas por chat (pedidos-mensaje.md, sección 16, casos
// LD-01 a LD-09). Usa locales propios: TDA1 y el central los comparten las pruebas en paralelo.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { movimientoKardex, pedidoMensaje, reservaStock, sku, venta } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cambiarEstadoLocal } from "../maestros";
import { almacenDeLocal, codigoDe } from "../pruebas/integracion";
import {
  numeroOperacionNuevo,
  pedidoBase,
  pedidoEsperandoPago,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { crearTiendaDePrueba } from "../pruebas/tienda";
import {
  cancelarPedido,
  confirmarPago,
  crearPedido,
  despacharPedido,
  disponiblePorAlmacen,
  editarPedido,
  entregarRecojo,
  enviarAPago,
  obtenerPedido,
  reabrirYConfirmar,
  type DatosPago,
  type DatosPedido,
  vencerReservas,
} from ".";

const HORA = 3_600_000;
let ctx: ContextoPedidos;
const locales: string[] = [];

beforeAll(async () => {
  ctx = await prepararPedidos();
});

afterAll(async () => {
  for (const id of locales) await cambiarEstadoLocal(ctx.admin, id, false, null);
  await cerrarDb();
});

/** Una tienda propia con 5 unidades de un SKU nuevo. */
async function tiendaConStock() {
  const tienda = await crearTiendaDePrueba(ctx.admin, "tienda");
  locales.push(tienda.id);
  const skuId = await skuConStock(ctx, { centro: 10 });
  const [fila] = await obtenerDb()
    .select({ codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.id, skuId));
  await cargarStockDePrueba({
    codigoSku: fila?.codigo ?? "",
    codigoLocal: tienda.codigo,
    cantidad: 5,
    costo: "20.00",
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
  const almacenId = await almacenDeLocal(tienda.codigo);
  const despacho: Partial<DatosPedido> = { almacenOrigenId: almacenId };
  const recojo: Partial<DatosPedido> = {
    almacenOrigenId: almacenId,
    entrega: "recojo",
    localRecojoId: tienda.id,
    costoEnvio: "0",
  };
  const activar = (activo: boolean) => cambiarEstadoLocal(ctx.admin, tienda.id, activo, null);
  return { skuId, almacenId, despacho, recojo, activar };
}

async function pagoDe(pedidoId: string): Promise<DatosPago> {
  const { totales } = await obtenerPedido(ctx.admin, pedidoId);
  return {
    medio: "yape",
    numeroOperacion: numeroOperacionNuevo(),
    monto: totales.total,
    pagadoEn: new Date(),
  };
}

const estadoDe = async (id: string) =>
  (await obtenerDb().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, id)))[0];

const reservasDe = (pedidoId: string) =>
  obtenerDb()
    .select()
    .from(reservaStock)
    .where(and(eq(reservaStock.origen, "pedido_mensaje"), eq(reservaStock.origenId, pedidoId)));

describe("pedidos por mensaje con el local de origen desactivado", () => {
  it("LD-01: no se crea un despacho que sale de un local desactivado", async () => {
    const t = await tiendaConStock();
    await t.activar(false);
    const creando = crearPedido(ctx.admin, pedidoBase(ctx, [[t.skuId, 1]], t.despacho), null);
    expect(await codigoDe(creando)).toBe("LOCAL_DESACTIVADO");
  });

  it("LD-02: tampoco un recojo en ese local", async () => {
    const t = await tiendaConStock();
    await t.activar(false);
    const creando = crearPedido(ctx.admin, pedidoBase(ctx, [[t.skuId, 1]], t.recojo), null);
    expect(await codigoDe(creando)).toBe("LOCAL_DESACTIVADO");
  });

  it("LD-03: al editar hay que cambiar el origen", async () => {
    const t = await tiendaConStock();
    const id = await crearPedido(ctx.admin, pedidoBase(ctx, [[t.skuId, 1]], t.despacho), null);
    await t.activar(false);
    const igual = editarPedido(ctx.admin, id, pedidoBase(ctx, [[t.skuId, 1]], t.despacho), null);
    expect(await codigoDe(igual)).toBe("LOCAL_DESACTIVADO");
    await editarPedido(ctx.admin, id, pedidoBase(ctx, [[t.skuId, 1]]), null);
    expect((await estadoDe(id))?.almacenOrigenId).toBe(ctx.almacenCentral);
  });

  it("LD-04: un pedido nuevo no se envía a pago ni reserva", async () => {
    const t = await tiendaConStock();
    const id = await crearPedido(ctx.online, pedidoBase(ctx, [[t.skuId, 1]], t.despacho), null);
    await t.activar(false);
    expect(await codigoDe(enviarAPago(ctx.online, id, null))).toBe("LOCAL_DESACTIVADO");
    expect((await estadoDe(id))?.estado).toBe("nuevo");
    expect(await reservasDe(id)).toEqual([]);
  });

  it("LD-05: con la reserva vigente, el pago se confirma", async () => {
    const t = await tiendaConStock();
    const id = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], t.despacho);
    await t.activar(false);
    await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    expect((await estadoDe(id))?.estado).toBe("pagado");
  });

  it("LD-06: un pago tardío se cancela, sin venta ni kardex", async () => {
    const t = await tiendaConStock();
    const antes = new Date(Date.now() - 4 * HORA);
    const id = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], t.despacho, antes);
    await t.activar(false);
    const movimientos = () =>
      obtenerDb().select().from(movimientoKardex).where(eq(movimientoKardex.skuId, t.skuId));
    const previos = (await movimientos()).length;

    const r = await reabrirYConfirmar(ctx.gerente, id, await pagoDe(id), null);

    expect(r).toEqual({ resultado: "cancelado", motivo: "pago tardío en tienda desactivada" });
    const p = await estadoDe(id);
    expect(p).toMatchObject({
      estado: "cancelado",
      motivoCancelacion: "pago tardío en tienda desactivada",
      ventaId: null,
    });
    expect((await movimientos()).length).toBe(previos);
    expect(await obtenerDb().select().from(venta).where(eq(venta.almacenId, t.almacenId))).toEqual(
      [],
    );
    expect((await reservasDe(id)).filter((x) => x.estado === "activa")).toEqual([]);
  });

  it("LD-07: un pedido ya pagado se entrega igual", async () => {
    const t = await tiendaConStock();
    const id = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], t.recojo);
    await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    await t.activar(false);
    await entregarRecojo(ctx.admin, id, null);
    expect((await estadoDe(id))?.estado).toBe("despachado");
  });

  it("LD-06: también cuando la tarea ya lo había vencido", async () => {
    const t = await tiendaConStock();
    const antes = new Date(Date.now() - 4 * HORA);
    const id = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], t.despacho, antes);
    await vencerReservas({ soloPedidos: [id] });
    await t.activar(false);
    const r = await reabrirYConfirmar(ctx.gerente, id, await pagoDe(id), null);
    expect(r).toEqual({ resultado: "cancelado", motivo: "pago tardío en tienda desactivada" });
  });

  it("LD-07: un pedido ya pagado se despacha igual", async () => {
    const t = await tiendaConStock();
    const id = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], t.despacho);
    await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    await t.activar(false);
    await despacharPedido(ctx.operaciones, id, { courier: "Olva", guia: "IT-1" }, null);
    expect((await estadoDe(id))?.estado).toBe("despachado");
  });

  it("el disponible por almacén ya no muestra el de un local desactivado", async () => {
    const t = await tiendaConStock();
    const almacenes = async () =>
      (await disponiblePorAlmacen(ctx.admin, [t.skuId])).map((f) => f.almacenId);
    expect(await almacenes()).toContain(t.almacenId);
    await t.activar(false);
    expect(await almacenes()).not.toContain(t.almacenId);
  });

  it("LD-08: al reactivar el local vuelve a aceptar pedidos", async () => {
    const t = await tiendaConStock();
    await t.activar(false);
    await t.activar(true);
    const id = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], t.despacho);
    expect((await estadoDe(id))?.estado).toBe("esperando_pago");
  });

  it("LD-09: un pedido sin pagar se puede cancelar", async () => {
    const t = await tiendaConStock();
    const id = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], t.despacho);
    await t.activar(false);
    await cancelarPedido(ctx.admin, id, "La cliente desistió", null);
    expect((await estadoDe(id))?.estado).toBe("cancelado");
  });
});
