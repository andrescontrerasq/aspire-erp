// Aviso de aprobaciones respondidas de un pedido por mensaje (entrega 2.3 del roadmap maestro):
// cada quien ve solo lo que pidió y se limpia cuando esa persona abre el pedido. Se corren con
// `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { aprobacion } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pedidoBase, prepararPedidos, skuConStock, type ContextoPedidos } from "../pruebas/pedidos";
import {
  avisoAprobacionesPedido,
  crearPedido,
  marcarAprobacionesPedidoVistas,
  pedirAprobacionesPedido,
  responderAprobacionPedido,
} from ".";

let ctx: ContextoPedidos;

beforeAll(async () => {
  ctx = await prepararPedidos();
});

afterAll(async () => {
  await cerrarDb();
});

/** Un pedido de TDA1 con 10 % de descuento (lo aprueba la encargada) y su solicitud pedida. */
async function pedidoConSolicitud() {
  const skuId = await skuConStock(ctx, { centro: 0, tienda: 10, costo: "20.000000" });
  const id = await crearPedido(
    ctx.online,
    pedidoBase(ctx, [], {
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
          descuento: { tipo: "porcentaje", valor: "10" },
          motivo: "liquidacion",
        },
      ],
    }),
    null,
  );
  const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
  return { id, aprobacionIds };
}

const avisoDe = (actor: Parameters<typeof avisoAprobacionesPedido>[0], pedidoId: string) =>
  avisoAprobacionesPedido(actor, { pedidos: [pedidoId] });

describe("avisoAprobacionesPedido", () => {
  it("una solicitud pendiente no avisa", async () => {
    const { id } = await pedidoConSolicitud();
    expect(await avisoDe(ctx.online, id)).toBeNull();
  });

  it("la aprobada se avisa solo a quien la pidió", async () => {
    const { id, aprobacionIds } = await pedidoConSolicitud();
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);

    const aviso = await avisoDe(ctx.online, id);
    expect(aviso?.totalPedidos).toBe(1);
    expect(aviso?.pedidos[0]).toMatchObject({ pedidoId: id, aprobadas: 1, rechazadas: 0 });
    expect(aviso?.pedidos[0]?.numero).toMatch(/^PM-/);
    // Ni quien aprobó ni otros usuarios con acceso al pedido lo ven.
    for (const otro of [ctx.encargada, ctx.admin, ctx.operaciones, ctx.gerente]) {
      expect(await avisoDe(otro, id)).toBeNull();
    }
  });

  it("la rechazada también se avisa", async () => {
    const { id, aprobacionIds } = await pedidoConSolicitud();
    await responderAprobacionPedido(
      ctx.admin,
      aprobacionIds,
      { aprobar: false, motivo: "Es mucho." },
      null,
    );
    expect((await avisoDe(ctx.online, id))?.pedidos[0]).toMatchObject({
      aprobadas: 0,
      rechazadas: 1,
    });
  });

  it("quien no ve pedidos no recibe aviso", async () => {
    expect(await avisoAprobacionesPedido(ctx.vendedora)).toBeNull();
  });
});

describe("marcarAprobacionesPedidoVistas", () => {
  it("si abre el pedido otra persona no se marca; si lo abre quien pidió, se limpia", async () => {
    const { id, aprobacionIds } = await pedidoConSolicitud();
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);

    expect(await marcarAprobacionesPedidoVistas(ctx.admin, id)).toBe(0);
    expect(await marcarAprobacionesPedidoVistas(ctx.encargada, id)).toBe(0);
    expect(await avisoDe(ctx.online, id)).not.toBeNull();

    expect(await marcarAprobacionesPedidoVistas(ctx.online, id)).toBe(1);
    expect(await avisoDe(ctx.online, id)).toBeNull();
    // Abrirlo de nuevo no cambia la fecha en que lo vio.
    const [antes] = await obtenerDb()
      .select({ vista: aprobacion.vistaPorSolicitanteEn })
      .from(aprobacion)
      .where(eq(aprobacion.pedidoId, id));
    expect(await marcarAprobacionesPedidoVistas(ctx.online, id)).toBe(0);
    const [despues] = await obtenerDb()
      .select({ vista: aprobacion.vistaPorSolicitanteEn })
      .from(aprobacion)
      .where(eq(aprobacion.pedidoId, id));
    expect(despues?.vista).toEqual(antes?.vista);
  });

  it("abrir el pedido mientras espera respuesta no la marca: la respuesta posterior avisa", async () => {
    const { id, aprobacionIds } = await pedidoConSolicitud();
    expect(await marcarAprobacionesPedidoVistas(ctx.online, id)).toBe(0);
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);
    expect(await avisoDe(ctx.online, id)).not.toBeNull();
  });

  it("quien no ve pedidos no marca nada", async () => {
    const { id, aprobacionIds } = await pedidoConSolicitud();
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);
    // La misma persona, pero sin el permiso (un rol sin pedidos.ver).
    expect(await marcarAprobacionesPedidoVistas({ ...ctx.online, rol: "vendedora" }, id)).toBe(0);
    expect(await avisoDe(ctx.online, id)).not.toBeNull();
  });

  it("rechaza un id que no es UUID", async () => {
    await expect(marcarAprobacionesPedidoVistas(ctx.online, "no-es-uuid")).rejects.toThrow();
  });
});
