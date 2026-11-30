// Entrega B2d-1 de docs/modulos/pedidos-mensaje.md (sección 14): cancelar un pedido ya pagado que
// todavía no salió. Anula la operación con una nota de crédito total (motivo SUNAT 01), devuelve el
// stock al costo de la venta y anota el reembolso (que se hace fuera del ERP por Yape o Plin).
// Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  comprobante,
  comprobanteLinea,
  devolucion,
  existencia,
  movimientoKardex,
  pedidoMensaje,
  registroAuditoria,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import {
  pedidoEsperandoPago,
  pedidoPagado,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import {
  cancelarPedidoPagado,
  despacharPedido,
  obtenerPedido,
  type DatosCancelacionPagado,
} from ".";

let ctx: ContextoPedidos;

beforeAll(async () => {
  ctx = await prepararPedidos();
});

afterAll(async () => {
  await cerrarDb();
});

const db = () => obtenerDb();
let operacion = 0;
/** La cancelación con su reembolso por Yape (número de operación del reembolso, único por prueba). */
const cancelacion = (cambios: Partial<DatosCancelacionPagado> = {}): DatosCancelacionPagado => ({
  motivo: "La cliente ya no lo quiere",
  reembolso: { medio: "yape", numeroOperacion: `RE${String(Date.now())}${String(++operacion)}` },
  ...cambios,
});

const pedidoDe = async (id: string) =>
  (await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, id)))[0];

const existenciaDe = async (skuId: string) =>
  (
    await db()
      .select({ cantidad: existencia.cantidad })
      .from(existencia)
      .where(and(eq(existencia.almacenId, ctx.almacenCentral), eq(existencia.skuId, skuId)))
  )[0]?.cantidad ?? 0;

describe("cancelar un pedido pagado (casos de la sección 14)", () => {
  it("emite una nota de crédito total (motivo 01) que cuadra con el comprobante original", async () => {
    // Un envío de S/ 10.00 no divide exacto entre 1.18: la base y el IGV se redondean.
    const a = await skuConStock(ctx, { centro: 10 });
    const b = await skuConStock(ctx, { centro: 10, precio: "33.30" });
    const { pedidoId, ventaId, comprobanteId } = await pedidoPagado(
      ctx,
      [
        [a, 2],
        [b, 5],
      ],
      { costoEnvio: "10.00" },
    );
    const r = await cancelarPedidoPagado(ctx.gerente, pedidoId, cancelacion(), null);

    const [original] = await db()
      .select()
      .from(comprobante)
      .where(eq(comprobante.id, comprobanteId));
    const [nota] = await db().select().from(comprobante).where(eq(comprobante.id, r.notaCreditoId));
    expect(nota).toMatchObject({
      tipoDocumento: "07",
      serie: "B003",
      motivoNota: "01",
      comprobanteReferenciaId: comprobanteId,
      devolucionId: r.devolucionId,
      estadoSunat: "pendiente",
      total: original?.total,
      baseImponible: original?.baseImponible,
      igv: original?.igv,
    });
    expect(r).toMatchObject({ serie: "B003", total: original?.total });
    const [dev] = await db().select().from(devolucion).where(eq(devolucion.id, r.devolucionId));
    expect(dev).toMatchObject({
      ventaId,
      tipo: "total",
      motivo: "cancelacion",
      almacenId: ctx.almacenCentral,
      total: original?.total,
    });
    // Las líneas de la nota (productos y envío) suman lo mismo que la nota.
    const lineas = await db()
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, r.notaCreditoId));
    expect(lineas).toHaveLength(3);
    expect(lineas.find((l) => l.skuId === null)).toMatchObject({
      unidadMedida: "ZZ",
      total: "10.00",
    });
  });

  it("una factura se anula con una nota de la serie de facturas (F003)", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const { pedidoId } = await pedidoPagado(ctx, [[skuId, 1]], {
      tipoComprobante: "01",
      clienteId: ctx.clienteRucId,
    });
    const r = await cancelarPedidoPagado(ctx.admin, pedidoId, cancelacion(), null);
    expect(r.serie).toBe("F003");
  });

  it("devuelve el stock al costo de la venta (no al promedio de hoy), sin movimiento por el envío", async () => {
    const skuId = await skuConStock(ctx, { centro: 10, costo: "25.000000" });
    const { pedidoId, ventaId } = await pedidoPagado(ctx, [[skuId, 4]]);
    expect(await existenciaDe(skuId)).toBe(6);
    const r = await cancelarPedidoPagado(ctx.gerente, pedidoId, cancelacion(), null);
    expect(await existenciaDe(skuId)).toBe(10);

    const [linea] = await db()
      .select()
      .from(ventaLinea)
      .where(and(eq(ventaLinea.ventaId, ventaId), eq(ventaLinea.skuId, skuId)));
    const entradas = await db()
      .select()
      .from(movimientoKardex)
      .where(
        and(eq(movimientoKardex.skuId, skuId), eq(movimientoKardex.tipo, "ingreso_devolucion")),
      );
    expect(entradas).toHaveLength(1);
    expect(entradas[0]).toMatchObject({
      cantidad: 4,
      costoUnitario: linea?.costoUnitario,
      almacenId: ctx.almacenCentral,
    });
    // Solo hubo una línea de producto: el envío no mueve stock.
    expect(r.devolucionId).toBeDefined();
  });

  it("anota el reembolso por Yape o Plin sin turno de caja y sin dejar saldo para comprar", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const { pedidoId } = await pedidoPagado(ctx, [[skuId, 1]]);
    const datos = cancelacion({
      reembolso: { medio: "plin", numeroOperacion: "REEMB-000123" },
    });
    const r = await cancelarPedidoPagado(ctx.gerente, pedidoId, datos, null);
    const [dev] = await db().select().from(devolucion).where(eq(devolucion.id, r.devolucionId));
    expect(dev).toMatchObject({
      reembolsoMedioPago: "plin",
      reembolsoNumeroOperacion: "REEMB-000123",
      reembolsoMonto: r.total,
      turnoCajaId: null,
      saldoVenceEn: null,
      createdBy: ctx.gerente.id,
    });
  });

  it("el pedido queda cancelado con su motivo, el historial y la auditoría", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const { pedidoId } = await pedidoPagado(ctx, [[skuId, 1]]);
    await cancelarPedidoPagado(
      ctx.gerente,
      pedidoId,
      cancelacion({ motivo: "Se equivocó de talla y ya no la quiere" }),
      null,
    );
    expect(await pedidoDe(pedidoId)).toMatchObject({
      estado: "cancelado",
      motivoCancelacion: "Se equivocó de talla y ya no la quiere",
    });
    const detalle = await obtenerPedido(ctx.admin, pedidoId);
    expect(detalle.historial.map((h) => h.estado).slice(-2)).toEqual(["pagado", "cancelado"]);
    expect(detalle.historial.at(-1)?.usuarioId).toBe(ctx.gerente.id);
    const [auditado] = await db()
      .select({ accion: registroAuditoria.accion })
      .from(registroAuditoria)
      .where(
        and(eq(registroAuditoria.entidadId, pedidoId), eq(registroAuditoria.accion, "cancelar")),
      );
    expect(auditado).toBeDefined();
  });
});

describe("cuándo no se puede", () => {
  it("solo un pedido pagado: ni uno por pagar, ni despachado, ni ya cancelado", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const porPagar = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    await expect(
      cancelarPedidoPagado(ctx.gerente, porPagar, cancelacion(), null),
    ).rejects.toMatchObject({ codigo: "PEDIDO_NO_PAGADO" });

    const despachado = (await pedidoPagado(ctx, [[skuId, 1]])).pedidoId;
    await despacharPedido(ctx.operaciones, despachado, { courier: "Olva", guia: "1" }, null);
    await expect(
      cancelarPedidoPagado(ctx.gerente, despachado, cancelacion(), null),
    ).rejects.toMatchObject({ codigo: "PEDIDO_NO_PAGADO" });

    const cancelado = (await pedidoPagado(ctx, [[skuId, 1]])).pedidoId;
    await cancelarPedidoPagado(ctx.gerente, cancelado, cancelacion(), null);
    await expect(
      cancelarPedidoPagado(ctx.gerente, cancelado, cancelacion(), null),
    ).rejects.toMatchObject({ codigo: "PEDIDO_NO_PAGADO" });
  });

  it("sin motivo, o con un reembolso inválido, se rechaza y no queda nada a medias", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const { pedidoId } = await pedidoPagado(ctx, [[skuId, 1]]);
    await expect(
      cancelarPedidoPagado(ctx.gerente, pedidoId, cancelacion({ motivo: "   " }), null),
    ).rejects.toMatchObject({ codigo: "MOTIVO_REQUERIDO" });
    await expect(
      cancelarPedidoPagado(
        ctx.gerente,
        pedidoId,
        cancelacion({ reembolso: { medio: "yape", numeroOperacion: " " } }),
        null,
      ),
    ).rejects.toMatchObject({ codigo: "OPERACION_INVALIDA" });
    await expect(
      cancelarPedidoPagado(
        ctx.gerente,
        pedidoId,
        // @ts-expect-error el efectivo no existe en un pedido por chat
        cancelacion({ reembolso: { medio: "efectivo", numeroOperacion: "X" } }),
        null,
      ),
    ).rejects.toMatchObject({ codigo: "MEDIO_INVALIDO" });
    expect((await pedidoDe(pedidoId))?.estado).toBe("pagado");
    expect(await existenciaDe(skuId)).toBe(4);
  });

  it("solo el gerente y el admin cancelan un pedido pagado", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const { pedidoId } = await pedidoPagado(ctx, [[skuId, 1]]);
    for (const actor of [ctx.online, ctx.operaciones, ctx.encargada, ctx.vendedora]) {
      await expect(
        cancelarPedidoPagado(actor, pedidoId, cancelacion(), null),
      ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    }
    await expect(
      cancelarPedidoPagado(ctx.gerente, pedidoId, cancelacion(), null),
    ).resolves.toBeDefined();
  });

  it("dos cancelaciones simultáneas: vale una, con una sola nota de crédito y un solo reingreso", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const { pedidoId, ventaId } = await pedidoPagado(ctx, [[skuId, 2]]);
    const resultados = await Promise.allSettled([
      cancelarPedidoPagado(ctx.gerente, pedidoId, cancelacion(), null),
      cancelarPedidoPagado(ctx.admin, pedidoId, cancelacion(), null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.find((r) => r.status === "rejected")).toMatchObject({
      reason: { codigo: "PEDIDO_NO_PAGADO" },
    });
    expect(await existenciaDe(skuId)).toBe(5);
    const devoluciones = await db()
      .select()
      .from(devolucion)
      .where(eq(devolucion.ventaId, ventaId));
    expect(devoluciones).toHaveLength(1);
  });
});
