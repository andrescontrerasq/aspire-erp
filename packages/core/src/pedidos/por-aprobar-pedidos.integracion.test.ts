// «Por aprobar» de los pedidos por mensaje (docs/modulos/pedidos-mensaje.md, sección 15; entrega
// 3): qué ve cada rol. Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { local } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import { pedidoBase, prepararPedidos, skuConStock, type ContextoPedidos } from "../pruebas/pedidos";
import {
  crearPedido,
  editarPedido,
  listarPorAprobarPedidos,
  pedirAprobacionesPedido,
  responderAprobacionPedido,
  type DatosPedido,
} from ".";

const HORA = 3_600_000;
let ctx: ContextoPedidos;
let tda2: string;

beforeAll(async () => {
  ctx = await prepararPedidos();
  const [t] = await obtenerDb()
    .select({ id: local.id })
    .from(local)
    .where(eq(local.codigo, "TDA2"));
  if (!t) throw new Error("Falta TDA2: corre pnpm db:seed:demo.");
  tda2 = t.id;
});

afterAll(async () => {
  await cerrarDb();
});

function pedidoTda1(skuId: string, porcentaje: string, extra: Partial<DatosPedido> = {}) {
  return pedidoBase(ctx, [], {
    entrega: "recojo",
    localRecojoId: ctx.tda1,
    almacenOrigenId: ctx.almacenTda1,
    direccion: null,
    distrito: null,
    costoEnvio: "0",
    lineas: [
      {
        skuId,
        cantidad: 2,
        descuento: { tipo: "porcentaje", valor: porcentaje },
        motivo: "liquidacion",
      },
    ],
    ...extra,
  });
}

const skuDeTienda = (costo = "20.000000") => skuConStock(ctx, { centro: 0, tienda: 10, costo });

async function pedidoPedido(porcentaje: string, costo?: string) {
  const skuId = await skuDeTienda(costo);
  const datos = pedidoTda1(skuId, porcentaje);
  const id = await crearPedido(ctx.online, datos, null);
  const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
  return { id, skuId, datos, aprobacionIds };
}

const de = async (actor: Parameters<typeof listarPorAprobarPedidos>[0], pedidoId: string) =>
  (await listarPorAprobarPedidos(actor)).find((s) => s.pedidoId === pedidoId);

describe("listarPorAprobarPedidos", () => {
  it("el admin ve la solicitud con costo y margen", async () => {
    const { id, skuId, aprobacionIds } = await pedidoPedido("10");
    const s = await de(ctx.admin, id);
    expect(s).toMatchObject({ pedidoId: id, canal: "whatsapp", solicitante: ctx.online.nombre });
    expect(s?.local).toBeTruthy();
    expect(s?.ids).toEqual(aprobacionIds);
    const [l] = s?.lineas ?? [];
    expect(l).toMatchObject({
      skuId,
      cantidad: 2,
      tipos: ["descuento_sobre_tope"],
      // Descuento real tras subir el total a S/ 0.10: 11.90 de 119.80.
      porcentajeDescuento: "9.93",
      costoUnitario: "20.000000",
    });
    expect(l?.margen).not.toBeNull();
    // 2 × 59.90 con 10 %: 107.82, que el pedido sube a S/ 0.10.
    expect(s?.total).toBe("107.90");
    expect(s?.venceEn.getTime()).toBeGreaterThan(Date.now() + 2 * HORA);
  });

  it("la encargada de la tienda ve lo que puede aprobar, sin costos ni teléfono", async () => {
    const { id } = await pedidoPedido("10");
    const s = await de(ctx.encargada, id);
    expect(s?.lineas[0]).toMatchObject({ costoUnitario: null, margen: null });
    expect(s?.clienta).toBe("Rosa Quispe");
    expect(JSON.stringify(s)).not.toContain("999111222");
  });

  it("la encargada no ve lo que pide al admin (descuento alto o bajo costo)", async () => {
    const alto = await pedidoPedido("30");
    const bajoCosto = await pedidoPedido("10", "50.000000");
    expect(await de(ctx.encargada, alto.id)).toBeUndefined();
    expect(await de(ctx.encargada, bajoCosto.id)).toBeUndefined();
    // El admin sí, con las dos cosas en una sola línea.
    expect((await de(ctx.admin, bajoCosto.id))?.lineas[0]?.tipos.sort()).toEqual([
      "descuento_sobre_tope",
      "venta_bajo_costo",
    ]);
    expect(await de(ctx.admin, alto.id)).toBeDefined();
  });

  it("la encargada de otra tienda no ve los pedidos de TDA1", async () => {
    const { id } = await pedidoPedido("10");
    expect(await de({ ...ctx.encargada, locales: [tda2] }, id)).toBeUndefined();
  });

  // Decisión 9 del roadmap maestro (2026-12-09): el central no tiene encargada propia.
  async function pedidoDelCentral(porcentaje: string, costo?: string) {
    const skuId = await skuConStock(ctx, { centro: 10, ...(costo ? { costo } : {}) });
    const id = await crearPedido(
      ctx.online,
      pedidoBase(ctx, [], {
        lineas: [
          {
            skuId,
            cantidad: 1,
            descuento: { tipo: "porcentaje", valor: porcentaje },
            motivo: "liquidacion",
          },
        ],
      }),
      null,
    );
    await pedirAprobacionesPedido(ctx.online, id, null);
    return id;
  }

  it("una encargada de cualquier tienda ve los pedidos del central que puede aprobar, sin costos", async () => {
    const id = await pedidoDelCentral("10");
    for (const encargada of [ctx.encargada, { ...ctx.encargada, locales: [tda2] }]) {
      const s = await de(encargada, id);
      expect(s).toBeDefined();
      expect(s?.lineas[0]).toMatchObject({ costoUnitario: null, margen: null });
      expect(JSON.stringify(s)).not.toContain("999111222");
      expect(JSON.stringify(s)).not.toContain("Arequipa");
    }
  });

  it("del central, la encargada no ve lo que pide al admin (sobre el tope o bajo costo)", async () => {
    const deTda2 = { ...ctx.encargada, locales: [tda2] };
    const alto = await pedidoDelCentral("30");
    const bajoCosto = await pedidoDelCentral("10", "50.000000");
    expect(await de(deTda2, alto)).toBeUndefined();
    expect(await de(deTda2, bajoCosto)).toBeUndefined();
    expect(await de(ctx.admin, alto)).toBeDefined();
    expect(await de(ctx.admin, bajoCosto)).toBeDefined();
  });

  it("nadie ve lo que pidió él mismo", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.admin, pedidoTda1(skuId, "10"), null);
    await pedirAprobacionesPedido(ctx.admin, id, null);
    expect(await de(ctx.admin, id)).toBeUndefined();
    expect(await de(ctx.encargada, id)).toBeDefined();
  });

  it("no aparece lo vencido, lo respondido ni lo que el pedido ya no tiene", async () => {
    const respondida = await pedidoPedido("10");
    await responderAprobacionPedido(
      ctx.encargada,
      respondida.aprobacionIds,
      { aprobar: true },
      null,
    );
    expect(await de(ctx.admin, respondida.id)).toBeUndefined();

    const skuId = await skuDeTienda();
    const vencido = await crearPedido(ctx.online, pedidoTda1(skuId, "10"), null);
    await pedirAprobacionesPedido(ctx.online, vencido, null, {
      ahora: new Date(Date.now() - 4 * HORA),
    });
    expect(await de(ctx.admin, vencido)).toBeUndefined();

    const editada = await pedidoPedido("10");
    await editarPedido(ctx.online, editada.id, pedidoTda1(editada.skuId, "12"), null);
    expect(await de(ctx.admin, editada.id)).toBeUndefined();
  });

  it("quien no aprueba nada (vendedora, ventas_online) no entra", async () => {
    await expect(listarPorAprobarPedidos(ctx.vendedora)).rejects.toBeInstanceOf(ErrorNoAutorizado);
    await expect(listarPorAprobarPedidos(ctx.online)).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });
});
