// Entrega B2b de docs/modulos/pedidos-mensaje.md (secciones 6, 7 y 9): confirmar el pago, que
// nazca la venta con su comprobante y la salida de kardex, y el pago tardío («Reabrir»). Se corren
// con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  comprobante,
  comprobanteLinea,
  existencia,
  movimientoKardex,
  pedidoMensaje,
  pedidoMensajePago,
  reservaStock,
  serie,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import { cajaLista, prepararPos, type ContextoPos } from "../pruebas/pos";
import {
  ingresarCompra,
  numeroOperacionNuevo,
  pedidoBase,
  pedidoEsperandoPago,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { listarVentasDelTurno } from "../ventas/servicio-ventas-turno";
import {
  cancelarPedido,
  crearPedido,
  enviarAPago,
  obtenerPedido,
  reabrirYConfirmar,
  vencerReservas,
  confirmarPago,
  type DatosPago,
} from ".";

const HORA = 3_600_000;
let ctx: ContextoPedidos;
let pos: ContextoPos;

beforeAll(async () => {
  ctx = await prepararPedidos();
  pos = await prepararPos("it.pedpago");
});

afterAll(async () => {
  await cerrarDb();
});

/** El pago de la cliente por el total del pedido (o por otro monto). */
async function pagoDe(pedidoId: string, cambios: Partial<DatosPago> = {}): Promise<DatosPago> {
  const { totales } = await obtenerPedido(ctx.admin, pedidoId);
  return {
    medio: "yape",
    numeroOperacion: numeroOperacionNuevo(),
    monto: totales.total,
    pagadoEn: new Date(),
    ...cambios,
  };
}

const db = () => obtenerDb();

const pedidoDe = async (id: string) =>
  (await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, id)))[0];

const reservasDe = (pedidoId: string) =>
  db()
    .select()
    .from(reservaStock)
    .where(and(eq(reservaStock.origen, "pedido_mensaje"), eq(reservaStock.origenId, pedidoId)));

const existenciaDe = async (almacenId: string, skuId: string) =>
  (
    await db()
      .select({ cantidad: existencia.cantidad })
      .from(existencia)
      .where(and(eq(existencia.almacenId, almacenId), eq(existencia.skuId, skuId)))
  )[0]?.cantidad ?? 0;

describe("confirmar el pago: venta, comprobante y kardex (sección 9)", () => {
  it("crea la venta por chat sin turno ni caja, con los montos del pedido", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 3]]);
    const pago = await pagoDe(id);
    const r = await confirmarPago(ctx.gerente, id, pago, null);

    const [v] = await db().select().from(venta).where(eq(venta.id, r.ventaId));
    // 3 × S/ 59.90 más S/ 11.80 de envío, todo con IGV.
    expect(v).toMatchObject({
      canal: "whatsapp",
      turnoCajaId: null,
      cajaId: null,
      tipoComprobante: "03",
      almacenId: ctx.almacenCentral,
      clienteId: ctx.clienteId,
      vendedoraId: ctx.online.id,
      createdBy: ctx.gerente.id,
      total: "191.50",
      baseImponible: "162.29",
      igv: "29.21",
    });
    const p = await pedidoDe(id);
    expect(p).toMatchObject({ estado: "pagado", ventaId: r.ventaId });
  });

  it("el total del pedido, de la venta, de sus líneas y del comprobante coinciden", async () => {
    // Un envío de S/ 10.00 no divide exacto entre 1.18: la base y el IGV se redondean.
    const a = await skuConStock(ctx, { centro: 10 });
    const b = await skuConStock(ctx, { centro: 10, precio: "33.30" });
    const id = await pedidoEsperandoPago(
      ctx,
      [
        [a, 2],
        [b, 5],
      ],
      { costoEnvio: "10.00" },
    );
    const { totales } = await obtenerPedido(ctx.admin, id);
    const r = await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    expect(r.total).toBe(totales.total);

    const [lineas] = await db()
      .select({
        total: sql<string>`sum(total)::text`,
        base: sql<string>`sum(base_imponible)::text`,
        igv: sql<string>`sum(igv)::text`,
      })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, r.ventaId));
    expect(lineas).toEqual({ total: totales.total, base: totales.baseImponible, igv: totales.igv });
    const [v] = await db().select().from(venta).where(eq(venta.id, r.ventaId));
    expect(v).toMatchObject({ total: totales.total, baseImponible: totales.baseImponible });
    const [c] = await db().select().from(comprobante).where(eq(comprobante.id, r.comprobanteId));
    expect(c).toMatchObject({
      ventaId: r.ventaId,
      total: totales.total,
      baseImponible: totales.baseImponible,
      igv: totales.igv,
      estadoSunat: "pendiente",
    });
    const [lc] = await db()
      .select({
        total: sql<string>`sum(total)::text`,
        base: sql<string>`sum(base_imponible)::text`,
        igv: sql<string>`sum(igv)::text`,
      })
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, r.comprobanteId));
    expect(lc).toEqual({ total: totales.total, base: totales.baseImponible, igv: totales.igv });
  });

  it("el envío va como línea de servicio gravada, sin SKU, sin costo y en unidad ZZ", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], { costoEnvio: "11.80" });
    const r = await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    const lineas = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, r.ventaId));
    expect(lineas).toHaveLength(2);
    const envio = lineas.find((l) => l.tipo === "servicio");
    expect(envio).toMatchObject({
      skuId: null,
      cantidad: 1,
      total: "11.80",
      baseImponible: "10.00",
      igv: "1.80",
      afectacionIgv: "10",
      costoUnitario: "0.000000",
      costoTotal: "0.00",
    });
    const copia = await db()
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, r.comprobanteId));
    expect(copia.find((l) => l.skuId === null)).toMatchObject({
      unidadMedida: "ZZ",
      total: "11.80",
    });
  });

  it("un recojo no lleva línea de envío", async () => {
    const skuId = await skuConStock(ctx, { centro: 0, tienda: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], {
      entrega: "recojo",
      localRecojoId: ctx.tda1,
      almacenOrigenId: ctx.almacenTda1,
      direccion: null,
      distrito: null,
      costoEnvio: "0",
    });
    const r = await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    const lineas = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, r.ventaId));
    expect(lineas.map((l) => l.tipo)).toEqual(["producto"]);
  });

  it("cada línea de producto guarda el costo promedio del momento", async () => {
    const skuId = await skuConStock(ctx, { centro: 10, costo: "25.000000" });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 4]]);
    const r = await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    const [linea] = await db()
      .select()
      .from(ventaLinea)
      .where(and(eq(ventaLinea.ventaId, r.ventaId), eq(ventaLinea.skuId, skuId)));
    expect(linea).toMatchObject({ costoUnitario: "25.000000", costoTotal: "100.00" });
  });

  it("una salida de kardex por línea de producto, ninguna por el envío; la reserva se consume", async () => {
    const a = await skuConStock(ctx, { centro: 10 });
    const b = await skuConStock(ctx, { centro: 10 });
    const id = await pedidoEsperandoPago(ctx, [
      [a, 3],
      [b, 1],
    ]);
    const r = await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    const lineas = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, r.ventaId));
    const salidas = await db()
      .select()
      .from(movimientoKardex)
      .where(
        sql`${movimientoKardex.ventaLineaId} in (${sql.join(
          lineas.map((l) => sql`${l.id}`),
          sql`, `,
        )})`,
      );
    expect(salidas).toHaveLength(2);
    expect(salidas.every((s) => s.tipo === "salida_venta" && s.cantidad < 0)).toBe(true);
    expect(salidas.map((s) => s.cantidad).sort((x, y) => x - y)).toEqual([-3, -1]);
    expect(await existenciaDe(ctx.almacenCentral, a)).toBe(7);
    expect(await existenciaDe(ctx.almacenCentral, b)).toBe(9);
    expect((await reservasDe(id)).map((x) => x.estado)).toEqual(["consumida", "consumida"]);
  });

  it("el pago queda como Yape o Plin con su número de operación, y el historial lo cuenta", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    const pago = await pagoDe(id, { medio: "plin" });
    const r = await confirmarPago(ctx.gerente, id, pago, null);
    const [vp] = await db().select().from(ventaPago).where(eq(ventaPago.ventaId, r.ventaId));
    expect(vp).toMatchObject({
      medioPago: "plin",
      numeroOperacion: pago.numeroOperacion,
      monto: pago.monto,
    });
    const [pp] = await db()
      .select()
      .from(pedidoMensajePago)
      .where(eq(pedidoMensajePago.pedidoId, id));
    expect(pp).toMatchObject({
      medio: "plin",
      confirmacion: "manual",
      confirmadoPor: ctx.gerente.id,
    });
    const detalle = await obtenerPedido(ctx.admin, id);
    expect(detalle.historial.map((h) => h.estado)).toEqual(["nuevo", "esperando_pago", "pagado"]);
  });

  it("toma el correlativo de la serie del chat (B003 para boleta, F003 para factura), de uno en uno", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const a = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    const b = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    const ra = await confirmarPago(ctx.gerente, a, await pagoDe(a), null);
    const rb = await confirmarPago(ctx.gerente, b, await pagoDe(b), null);
    expect(ra.serie).toBe("B003");
    expect(rb.serie).toBe("B003");
    expect(rb.correlativo).toBe(ra.correlativo + 1);
    const [s] = await db()
      .select()
      .from(serie)
      .where(and(eq(serie.serie, "B003"), eq(serie.tipoDocumento, "03")));
    expect(s?.ultimoCorrelativo).toBeGreaterThanOrEqual(rb.correlativo);

    const f = await pedidoEsperandoPago(ctx, [[skuId, 1]], {
      tipoComprobante: "01",
      clienteId: ctx.clienteRucId,
    });
    const rf = await confirmarPago(ctx.gerente, f, await pagoDe(f), null);
    expect(rf).toMatchObject({ serie: "F003", tipoComprobante: "01" });
  });

  it("la venta por chat no entra a las ventas ni al arqueo de un turno de caja", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    const turno = await listarVentasDelTurno(pos.encargada1, token);
    expect(turno.ventas).toHaveLength(0);
  });
});

describe("validaciones del pago (sección 6)", () => {
  it("un monto distinto al total, de menos o de más, no se confirma", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]]); // total 71.70
    await expect(
      confirmarPago(ctx.gerente, id, await pagoDe(id, { monto: "71.69" }), null),
    ).rejects.toMatchObject({ codigo: "MONTO_NO_COINCIDE" });
    await expect(
      confirmarPago(ctx.gerente, id, await pagoDe(id, { monto: "71.71" }), null),
    ).rejects.toMatchObject({ codigo: "MONTO_NO_COINCIDE" });
    expect((await pedidoDe(id))?.estado).toBe("esperando_pago");
    expect((await reservasDe(id)).map((r) => r.estado)).toEqual(["activa"]);
  });

  it("solo Yape o Plin; la operación no puede ir vacía", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    await expect(
      confirmarPago(
        ctx.gerente,
        id,
        // @ts-expect-error el medio efectivo no existe en un pedido por chat
        await pagoDe(id, { medio: "efectivo" }),
        null,
      ),
    ).rejects.toMatchObject({ codigo: "MEDIO_INVALIDO" });
    await expect(
      confirmarPago(ctx.gerente, id, await pagoDe(id, { numeroOperacion: "   " }), null),
    ).rejects.toMatchObject({ codigo: "OPERACION_INVALIDA" });
  });

  it("el mismo número de operación no confirma dos pedidos", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const a = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    const b = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    const numeroOperacion = numeroOperacionNuevo();
    await confirmarPago(ctx.gerente, a, await pagoDe(a, { numeroOperacion }), null);
    await expect(
      confirmarPago(ctx.gerente, b, await pagoDe(b, { numeroOperacion }), null),
    ).rejects.toMatchObject({ codigo: "OPERACION_REPETIDA" });
    // Nada del segundo quedó a medias.
    expect((await pedidoDe(b))?.estado).toBe("esperando_pago");
    expect((await pedidoDe(b))?.ventaId).toBeNull();
    expect((await reservasDe(b)).map((r) => r.estado)).toEqual(["activa"]);
  });

  it("la fecha del pago no puede ser futura ni anterior a la creación del pedido", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    await expect(
      confirmarPago(
        ctx.gerente,
        id,
        await pagoDe(id, { pagadoEn: new Date(Date.now() + HORA) }),
        null,
      ),
    ).rejects.toMatchObject({ codigo: "FECHA_PAGO_INVALIDA" });
    await expect(
      confirmarPago(
        ctx.gerente,
        id,
        await pagoDe(id, { pagadoEn: new Date(Date.now() - 24 * HORA) }),
        null,
      ),
    ).rejects.toMatchObject({ codigo: "FECHA_PAGO_INVALIDA" });
  });

  it("un pedido ya pagado, cancelado o nuevo no se confirma", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const pagado = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    await confirmarPago(ctx.gerente, pagado, await pagoDe(pagado), null);
    await expect(
      confirmarPago(ctx.gerente, pagado, await pagoDe(pagado), null),
    ).rejects.toMatchObject({ codigo: "TRANSICION_INVALIDA" });

    const cancelado = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    await cancelarPedido(ctx.online, cancelado, "Ya no lo quiere", null);
    await expect(
      confirmarPago(ctx.gerente, cancelado, await pagoDe(cancelado), null),
    ).rejects.toMatchObject({ codigo: "TRANSICION_INVALIDA" });

    const nuevo = await crearPedido(ctx.online, pedidoBase(ctx, [[skuId, 1]]), null);
    await expect(
      confirmarPago(ctx.gerente, nuevo, await pagoDe(nuevo), null),
    ).rejects.toMatchObject({ codigo: "TRANSICION_INVALIDA" });
  });

  it("dos confirmaciones simultáneas del mismo pedido: vale una, con una sola venta y una salida", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 2]]);
    const resultados = await Promise.allSettled([
      confirmarPago(ctx.gerente, id, await pagoDe(id), null),
      confirmarPago(ctx.admin, id, await pagoDe(id), null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.find((r) => r.status === "rejected")).toMatchObject({
      reason: { codigo: "TRANSICION_INVALIDA" },
    });
    expect(await existenciaDe(ctx.almacenCentral, skuId)).toBe(3);
    const ventas = await db()
      .select()
      .from(venta)
      .where(eq(venta.id, (await pedidoDe(id))?.ventaId ?? ""));
    expect(ventas).toHaveLength(1);
  });

  it("boleta de S/ 700 o más sin documento y factura sin RUC se rechazan, sin gastar correlativo", async () => {
    const caro = await skuConStock(ctx, { centro: 5, precio: "400.00" });
    const [antes] = await db()
      .select()
      .from(serie)
      .where(and(eq(serie.serie, "B003"), eq(serie.tipoDocumento, "03")));
    const boleta = await pedidoEsperandoPago(ctx, [[caro, 2]], {
      clienteId: ctx.clienteVariosId,
    }); // 800 + envío
    await expect(
      confirmarPago(ctx.gerente, boleta, await pagoDe(boleta), null),
    ).rejects.toMatchObject({ codigo: "CLIENTE_REQUERIDO" });

    const barato = await skuConStock(ctx, { centro: 5 });
    const factura = await pedidoEsperandoPago(ctx, [[barato, 1]], { tipoComprobante: "01" });
    await expect(
      confirmarPago(ctx.gerente, factura, await pagoDe(factura), null),
    ).rejects.toMatchObject({ codigo: "RUC_REQUERIDO" });

    const [despues] = await db()
      .select()
      .from(serie)
      .where(and(eq(serie.serie, "B003"), eq(serie.tipoDocumento, "03")));
    expect(despues?.ultimoCorrelativo).toBe(antes?.ultimoCorrelativo);
    for (const id of [boleta, factura]) {
      const p = await pedidoDe(id);
      expect(p).toMatchObject({ estado: "esperando_pago", ventaId: null });
      const estados = (await reservasDe(id)).map((r) => r.estado);
      expect(estados.length).toBeGreaterThan(0);
      expect(estados.every((e) => e === "activa")).toBe(true);
    }
  });
});

describe("permisos y separación de funciones (sección 10)", () => {
  it("solo el gerente y el admin confirman un pago", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    for (const actor of [ctx.online, ctx.operaciones, ctx.encargada, ctx.vendedora]) {
      await expect(confirmarPago(actor, id, await pagoDe(id), null)).rejects.toBeInstanceOf(
        ErrorNoAutorizado,
      );
    }
    await expect(confirmarPago(ctx.gerente, id, await pagoDe(id), null)).resolves.toBeDefined();
  });

  it("quien creó el pedido no confirma su pago, aunque sea admin", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const id = await crearPedido(ctx.admin, pedidoBase(ctx, [[skuId, 1]]), null);
    await enviarAPago(ctx.admin, id, null);
    await expect(confirmarPago(ctx.admin, id, await pagoDe(id), null)).rejects.toMatchObject({
      codigo: "CONFIRMA_QUIEN_CREO",
    });
    await expect(confirmarPago(ctx.gerente, id, await pagoDe(id), null)).resolves.toBeDefined();
  });
});

describe("venta bajo costo al confirmar (el costo pudo cambiar tras la reserva)", () => {
  it("si el costo subió y la línea quedó bajo costo, solo el admin confirma", async () => {
    const skuId = await skuConStock(ctx, { centro: 10, costo: "20.000000" });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 2]]);
    // Un ingreso caro sube el costo promedio de 20 a 80: el valor de venta (50.76) queda bajo costo.
    await ingresarCompra(ctx, skuId, 5, "200.00");
    await expect(confirmarPago(ctx.gerente, id, await pagoDe(id), null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_BAJO_COSTO",
    });
    expect((await pedidoDe(id))?.estado).toBe("esperando_pago");
    expect((await reservasDe(id)).map((r) => r.estado)).toEqual(["activa"]);

    const r = await confirmarPago(ctx.admin, id, await pagoDe(id), null);
    const [linea] = await db()
      .select()
      .from(ventaLinea)
      .where(and(eq(ventaLinea.ventaId, r.ventaId), eq(ventaLinea.skuId, skuId)));
    expect(linea?.bajoCostoAutorizadoPor).toBe(ctx.admin.id);
  });
});

describe("pago tardío: «Reabrir» (sección 7)", () => {
  const hacia = (ms: number) => new Date(Date.now() + ms);

  it("pasadas las 3 h no se confirma como si nada, ni antes ni después de que corra la tarea", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], {}, hacia(-4 * HORA));
    await expect(confirmarPago(ctx.gerente, id, await pagoDe(id), null)).rejects.toMatchObject({
      codigo: "PEDIDO_VENCIDO",
    });
    await vencerReservas({ ahora: new Date() });
    expect((await pedidoDe(id))?.estado).toBe("vencido");
    await expect(confirmarPago(ctx.gerente, id, await pagoDe(id), null)).rejects.toMatchObject({
      codigo: "PEDIDO_VENCIDO",
    });
  });

  it("con stock: reserva de nuevo, confirma de inmediato y deja venta y comprobante", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 2]], {}, hacia(-4 * HORA));
    await vencerReservas({ ahora: new Date() });
    const r = await reabrirYConfirmar(ctx.gerente, id, await pagoDe(id), null);
    expect(r.resultado).toBe("pagado");
    expect(r.resultado === "pagado" && r.total).toBe("131.60"); // 2 × 59.90 + 11.80
    expect((await pedidoDe(id))?.estado).toBe("pagado");
    expect((await reservasDe(id)).map((x) => x.estado).sort()).toEqual(["consumida", "vencida"]);
    expect(await existenciaDe(ctx.almacenCentral, skuId)).toBe(3);
    const detalle = await obtenerPedido(ctx.admin, id);
    expect(detalle.historial.map((h) => h.estado)).toEqual([
      "nuevo",
      "esperando_pago",
      "vencido",
      "esperando_pago",
      "pagado",
    ]);
  });

  it("también reabre un pedido esperando_pago cuya hora ya pasó aunque la tarea no haya corrido", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], {}, hacia(-4 * HORA));
    const r = await reabrirYConfirmar(ctx.gerente, id, await pagoDe(id), null);
    expect(r.resultado).toBe("pagado");
  });

  it("sin stock (otro lo compró): no confirma, cancela con «pago tardío sin stock» y no queda venta", async () => {
    const skuId = await skuConStock(ctx, { centro: 1 });
    const tardio = await pedidoEsperandoPago(ctx, [[skuId, 1]], {}, hacia(-4 * HORA));
    await vencerReservas({ ahora: new Date() });
    const otro = await pedidoEsperandoPago(ctx, [[skuId, 1]]); // toma la última unidad
    const r = await reabrirYConfirmar(ctx.gerente, tardio, await pagoDe(tardio), null);
    expect(r).toMatchObject({ resultado: "cancelado", motivo: "pago tardío sin stock" });
    expect(await pedidoDe(tardio)).toMatchObject({
      estado: "cancelado",
      motivoCancelacion: "pago tardío sin stock",
      ventaId: null,
    });
    expect(
      await db().select().from(pedidoMensajePago).where(eq(pedidoMensajePago.pedidoId, tardio)),
    ).toHaveLength(0);
    // La reserva del otro pedido sigue intacta.
    expect((await reservasDe(otro)).map((x) => x.estado)).toEqual(["activa"]);
    expect(await existenciaDe(ctx.almacenCentral, skuId)).toBe(1);
  });

  it("exige confirmar_pago, y un pedido que no venció o ya está cancelado no se reabre", async () => {
    const skuId = await skuConStock(ctx, { centro: 10 });
    const vencido = await pedidoEsperandoPago(ctx, [[skuId, 1]], {}, hacia(-4 * HORA));
    await expect(
      reabrirYConfirmar(ctx.online, vencido, await pagoDe(vencido), null),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);

    const vigente = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    await expect(
      reabrirYConfirmar(ctx.gerente, vigente, await pagoDe(vigente), null),
    ).rejects.toMatchObject({ codigo: "PEDIDO_NO_VENCIDO" });

    const cancelado = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    await cancelarPedido(ctx.online, cancelado, "Ya no lo quiere", null);
    await expect(
      reabrirYConfirmar(ctx.gerente, cancelado, await pagoDe(cancelado), null),
    ).rejects.toMatchObject({ codigo: "TRANSICION_INVALIDA" });
  });

  it("revisa el monto y la operación igual que una confirmación normal", async () => {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], {}, hacia(-4 * HORA));
    await vencerReservas({ ahora: new Date() });
    await expect(
      reabrirYConfirmar(ctx.gerente, id, await pagoDe(id, { monto: "1.00" }), null),
    ).rejects.toMatchObject({ codigo: "MONTO_NO_COINCIDE" });
    // Lo rechazado no deja nada a medias: sigue vencido y sin reservas nuevas.
    expect((await pedidoDe(id))?.estado).toBe("vencido");
    expect((await reservasDe(id)).map((x) => x.estado)).toEqual(["vencida"]);
  });
});

describe("pago tardío con un número de operación ya usado (sección 7, OP-01 y OP-02)", () => {
  /** Un pago ya confirmado: su número de operación queda usado. */
  async function numeroYaUsado() {
    const skuId = await skuConStock(ctx, { centro: 5 });
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]]);
    const pago = await pagoDe(id);
    await confirmarPago(ctx.gerente, id, pago, null);
    return pago.numeroOperacion;
  }

  it("OP-01: sin stock, se rechaza el número y el pedido no se cancela", async () => {
    const usado = await numeroYaUsado();
    const skuId = await skuConStock(ctx, { centro: 1 });
    const antes = new Date(Date.now() - 4 * HORA);
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], {}, antes);
    await pedidoEsperandoPago(ctx, [[skuId, 1]]);

    const pago = await pagoDe(id, { numeroOperacion: ` ${usado} ` });
    await expect(reabrirYConfirmar(ctx.gerente, id, pago, null)).rejects.toMatchObject({
      codigo: "OPERACION_REPETIDA",
    });
    expect((await pedidoDe(id))?.estado).not.toBe("cancelado");

    // Con el número correcto, el pedido sigue su camino (aquí, cancelado por falta de stock).
    const r = await reabrirYConfirmar(ctx.gerente, id, await pagoDe(id), null);
    expect(r.resultado).toBe("cancelado");
  });

  it("OP-02: con stock, también se rechaza y no queda venta ni reserva activa", async () => {
    const usado = await numeroYaUsado();
    const skuId = await skuConStock(ctx, { centro: 3 });
    const antes = new Date(Date.now() - 4 * HORA);
    const id = await pedidoEsperandoPago(ctx, [[skuId, 1]], {}, antes);

    const pago = await pagoDe(id, { numeroOperacion: usado });
    await expect(reabrirYConfirmar(ctx.gerente, id, pago, null)).rejects.toMatchObject({
      codigo: "OPERACION_REPETIDA",
    });
    expect((await pedidoDe(id))?.ventaId).toBeNull();
    const vivas = (await reservasDe(id)).filter(
      (r) => r.estado === "activa" && r.venceEn.getTime() > Date.now(),
    );
    expect(vivas).toEqual([]);
  });
});
