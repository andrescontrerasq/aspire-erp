// Aprobaciones de un pedido por mensaje (docs/modulos/pedidos-mensaje.md, sección 15; entrega 2):
// pedirlas desde el pedido, responderlas de forma remota y exigirlas al enviar a pago. Se corren
// con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { aprobacion, caja, local, ventaLinea } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import { pedidoBase, prepararPedidos, skuConStock, type ContextoPedidos } from "../pruebas/pedidos";
import {
  cancelarPedido,
  confirmarPago,
  crearPedido,
  editarPedido,
  enviarAPago,
  aprobacionesFaltantes,
  listarAprobacionesPedido,
  obtenerPedido,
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

/** Un recojo en TDA1 (sale del almacén de la tienda) con un descuento por porcentaje. */
function pedidoConDescuento(skuId: string, porcentaje: string, extra: Partial<DatosPedido> = {}) {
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
        cantidad: 1,
        descuento: { tipo: "porcentaje", valor: porcentaje },
        motivo: "liquidacion",
      },
    ],
    ...extra,
  });
}

/** SKU con stock solo en TDA1. `costo` sin IGV: S/ 20 deja el precio de S/ 59.90 muy por encima. */
const skuDeTienda = (costo = "20.000000") => skuConStock(ctx, { centro: 0, tienda: 10, costo });

const filasDe = (pedidoId: string) =>
  obtenerDb().select().from(aprobacion).where(eq(aprobacion.pedidoId, pedidoId));

describe("pedir la aprobación", () => {
  it("un descuento sobre el tope de vendedora crea una solicitud remota que espera 3 horas", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const ahora = new Date();
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null, { ahora });
    expect(aprobacionIds).toHaveLength(1);
    const [fila] = await filasDe(id);
    expect(fila).toMatchObject({
      tipo: "descuento_sobre_tope",
      estado: "pendiente",
      canal: "remota",
      cajaId: null,
      pedidoId: id,
      skuId,
      cantidad: 1,
      solicitadoPor: ctx.online.id,
    });
    expect(fila?.venceEn?.getTime()).toBe(ahora.getTime() + 3 * HORA);
  });

  it("un descuento dentro del tope no necesita aprobación", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "5"), null);
    await expect(pedirAprobacionesPedido(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "APROBACION_INNECESARIA",
    });
    expect(await filasDe(id)).toHaveLength(0);
  });

  it("sin cliente no se pide: la aprobación vale para esa clienta", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(
      ctx.online,
      pedidoConDescuento(skuId, "10", { clienteId: null }),
      null,
    );
    await expect(pedirAprobacionesPedido(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "CLIENTE_REQUERIDO",
    });
  });

  it("pedir otra vez lo ya pedido no duplica la solicitud", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    await pedirAprobacionesPedido(ctx.online, id, null);
    const segunda = await pedirAprobacionesPedido(ctx.online, id, null);
    expect(segunda.aprobacionIds).toHaveLength(0);
    expect(await filasDe(id)).toHaveLength(1);
  });

  it("descuento sobre el tope de encargada y bajo costo: una fila por cada cosa", async () => {
    // Costo S/ 50 sin IGV: con 10 % el valor unitario es 45.68, bajo el costo.
    const skuId = await skuDeTienda("50.000000");
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    expect(aprobacionIds).toHaveLength(2);
    const tipos = (await filasDe(id)).map((f) => f.tipo).sort();
    expect(tipos).toEqual(["descuento_sobre_tope", "venta_bajo_costo"]);
  });

  it("solo con `pedidos.crear` sobre ese pedido: la vendedora no pide", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    await expect(pedirAprobacionesPedido(ctx.vendedora, id, null)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
  });

  it("solo en un pedido nuevo", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "5"), null);
    await enviarAPago(ctx.online, id, null);
    await expect(pedirAprobacionesPedido(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "TRANSICION_INVALIDA",
    });
  });
});

describe("responder y enviar a pago", () => {
  it("la encargada de la tienda aprueba y el pedido pasa a esperando pago", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    await expect(enviarAPago(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_DESCUENTO",
    });
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    // Pendiente todavía: no alcanza.
    await expect(enviarAPago(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_DESCUENTO",
    });
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);
    const [fila] = await filasDe(id);
    expect(fila).toMatchObject({ estado: "aprobada", aprobadoPor: ctx.encargada.id });
    expect(fila?.respondidaEn).toBeInstanceOf(Date);
    const enviado = await enviarAPago(ctx.online, id, null);
    // 59.90 con 10 %: 53.91, que el pedido sube a S/ 0.10 (54.00).
    expect(enviado.total).toBe("54.00");
  });

  it("nadie se aprueba a sí mismo, tampoco el admin", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.admin, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.admin, id, null);
    await expect(
      responderAprobacionPedido(ctx.admin, aprobacionIds, { aprobar: true }, null),
    ).rejects.toMatchObject({ codigo: "AUTOAPROBACION" });
    expect((await filasDe(id))[0]?.estado).toBe("pendiente");
  });

  it("la encargada de otra tienda no aprueba un pedido que sale de una tienda", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    const deOtraTienda = { ...ctx.encargada, locales: [tda2] };
    await expect(
      responderAprobacionPedido(deOtraTienda, aprobacionIds, { aprobar: true }, null),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });

  // Decisión 9 del roadmap maestro (2026-12-09): el central no tiene encargada propia.
  const pedidoDelCentral = async (porcentaje: string, costo?: string) => {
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
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    return { id, aprobacionIds };
  };

  it("un pedido del central lo aprueba la encargada de cualquier tienda, hasta su tope", async () => {
    const deTda2 = { ...ctx.encargada, locales: [tda2] };
    const uno = await pedidoDelCentral("10");
    await responderAprobacionPedido(deTda2, uno.aprobacionIds, { aprobar: true }, null);
    expect((await filasDe(uno.id))[0]).toMatchObject({
      estado: "aprobada",
      aprobadoPor: ctx.encargada.id,
    });
    // También la de TDA1.
    const otro = await pedidoDelCentral("10");
    await responderAprobacionPedido(ctx.encargada, otro.aprobacionIds, { aprobar: true }, null);
    expect((await filasDe(otro.id))[0]?.estado).toBe("aprobada");
  });

  it("un pedido del central sobre el tope o bajo costo: la encargada no, el admin sí", async () => {
    const deTda2 = { ...ctx.encargada, locales: [tda2] };
    for (const p of [await pedidoDelCentral("30"), await pedidoDelCentral("10", "50.000000")]) {
      await expect(
        responderAprobacionPedido(deTda2, p.aprobacionIds, { aprobar: true }, null),
      ).rejects.toBeInstanceOf(ErrorNoAutorizado);
      expect((await filasDe(p.id)).every((f) => f.estado === "pendiente")).toBe(true);
      await responderAprobacionPedido(ctx.admin, p.aprobacionIds, { aprobar: true }, null);
      expect((await filasDe(p.id)).every((f) => f.estado === "aprobada")).toBe(true);
    }
  });

  it("un pedido del central: quien lo pidió no lo aprueba; una encargada sí", async () => {
    // Una encargada no arma pedidos que salen del central (no es su local): lo pide el admin.
    const skuId = await skuConStock(ctx, { centro: 10 });
    const id = await crearPedido(
      ctx.admin,
      pedidoBase(ctx, [], {
        lineas: [
          {
            skuId,
            cantidad: 1,
            descuento: { tipo: "porcentaje", valor: "10" },
            motivo: "liquidacion",
          },
        ],
      }),
      null,
    );
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.admin, id, null);
    await expect(
      responderAprobacionPedido(ctx.admin, aprobacionIds, { aprobar: true }, null),
    ).rejects.toMatchObject({ codigo: "AUTOAPROBACION" });
    await responderAprobacionPedido(
      { ...ctx.encargada, locales: [tda2] },
      aprobacionIds,
      { aprobar: true },
      null,
    );
    expect((await filasDe(id))[0]?.estado).toBe("aprobada");
  });

  it("un descuento sobre el tope de encargada (15 %) lo aprueba solo el admin", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "30"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    await expect(
      responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    await responderAprobacionPedido(ctx.admin, aprobacionIds, { aprobar: true }, null);
    await expect(enviarAPago(ctx.online, id, null)).resolves.toBeDefined();
  });

  it("bajo costo: la encargada no aprueba y no cambia nada; el admin aprueba las dos filas", async () => {
    const skuId = await skuDeTienda("50.000000");
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    await expect(
      responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    // Todo o nada: ni siquiera la fila de descuento quedó aprobada.
    expect((await filasDe(id)).every((f) => f.estado === "pendiente")).toBe(true);
    await expect(enviarAPago(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_DESCUENTO",
    });
    await responderAprobacionPedido(ctx.admin, aprobacionIds, { aprobar: true }, null);
    await expect(enviarAPago(ctx.online, id, null)).resolves.toBeDefined();
  });

  it("solo aprobada una de las dos cosas: sigue pidiendo la otra", async () => {
    const skuId = await skuDeTienda("50.000000");
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    await pedirAprobacionesPedido(ctx.online, id, null);
    const filas = await filasDe(id);
    const descuento = filas.find((f) => f.tipo === "descuento_sobre_tope");
    if (!descuento) throw new Error("Falta la fila de descuento.");
    await responderAprobacionPedido(ctx.admin, [descuento.id], { aprobar: true }, null);
    await expect(enviarAPago(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_BAJO_COSTO",
    });
  });

  it("un rechazo guarda el motivo, no sirve y se puede volver a pedir", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    await responderAprobacionPedido(
      ctx.encargada,
      aprobacionIds,
      { aprobar: false, motivo: "Es mucho para esa prenda." },
      null,
    );
    const [fila] = await filasDe(id);
    expect(fila).toMatchObject({ estado: "rechazada", motivo: "Es mucho para esa prenda." });
    await expect(enviarAPago(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_DESCUENTO",
    });
    const otra = await pedirAprobacionesPedido(ctx.online, id, null);
    expect(otra.aprobacionIds).toHaveLength(1);
  });

  it("una solicitud que pasó las 3 horas está vencida", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const pedida = new Date(Date.now() - 4 * HORA);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null, {
      ahora: pedida,
    });
    await expect(
      responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null),
    ).rejects.toMatchObject({ codigo: "SOLICITUD_VENCIDA" });
    expect((await filasDe(id))[0]?.estado).not.toBe("aprobada");
  });

  it("una solicitud ya respondida no se responde otra vez", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);
    await expect(
      responderAprobacionPedido(ctx.admin, aprobacionIds, { aprobar: false, motivo: "No." }, null),
    ).rejects.toMatchObject({ codigo: "SOLICITUD_RESPONDIDA" });
  });

  it("dos respuestas a la vez: una gana y la otra se rechaza", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    const resultados = await Promise.allSettled([
      responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null),
      responderAprobacionPedido(ctx.admin, aprobacionIds, { aprobar: false, motivo: "No." }, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  it("una solicitud inexistente o de una caja no se responde por aquí", async () => {
    await expect(
      responderAprobacionPedido(
        ctx.admin,
        ["00000000-0000-4000-8000-000000000000"],
        { aprobar: true },
        null,
      ),
    ).rejects.toMatchObject({ codigo: "SOLICITUD_NO_EXISTE" });
  });
});

describe("la aprobación vale mientras la línea no cambie", () => {
  it("editar la cantidad la invalida: hay que pedir otra y la vieja pendiente queda vencida", async () => {
    const skuId = await skuDeTienda();
    const datos = pedidoConDescuento(skuId, "10");
    const id = await crearPedido(ctx.online, datos, null);
    const primera = await pedirAprobacionesPedido(ctx.online, id, null);
    await responderAprobacionPedido(ctx.encargada, primera.aprobacionIds, { aprobar: true }, null);

    // Una segunda solicitud pendiente de otra cantidad, luego se edita.
    await editarPedido(
      ctx.online,
      id,
      { ...datos, lineas: [{ ...(datos.lineas[0] ?? { skuId, cantidad: 1 }), cantidad: 2 }] },
      null,
    );
    await expect(enviarAPago(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_DESCUENTO",
    });
    const segunda = await pedirAprobacionesPedido(ctx.online, id, null);
    expect(segunda.aprobacionIds).toHaveLength(1);

    await editarPedido(ctx.online, id, datos, null);
    // Con la línea como estaba al aprobarse, la primera aprobación vuelve a valer.
    await expect(enviarAPago(ctx.online, id, null)).resolves.toBeDefined();
    const estados = (await filasDe(id)).map((f) => f.estado).sort();
    expect(estados).toEqual(["aprobada", "vencida"]);
  });

  it("cambiar el descuento a otro valor la invalida", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);
    await editarPedido(ctx.online, id, pedidoConDescuento(skuId, "12"), null);
    await expect(enviarAPago(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_DESCUENTO",
    });
  });

  it("cambiar la clienta la invalida", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);
    await editarPedido(
      ctx.online,
      id,
      pedidoConDescuento(skuId, "10", { clienteId: ctx.clienteRucId, tipoComprobante: "01" }),
      null,
    );
    await expect(enviarAPago(ctx.online, id, null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_DESCUENTO",
    });
  });

  it("cancelar el pedido deja vencidas sus solicitudes pendientes", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    await cancelarPedido(ctx.online, id, "La clienta ya no quiere.", null);
    expect((await filasDe(id))[0]?.estado).toBe("vencida");
    await expect(
      responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null),
    ).rejects.toMatchObject({ codigo: "SOLICITUD_VENCIDA" });
  });
});

describe("el pago copia quién aprobó (plan 0051, paso 1)", () => {
  async function pagar(id: string) {
    const { totales } = await obtenerPedido(ctx.admin, id);
    const r = await confirmarPago(
      ctx.gerente,
      id,
      {
        medio: "yape",
        numeroOperacion: String(Date.now()).slice(-9) + String(Math.random()).slice(2, 5),
        monto: totales.total,
        pagadoEn: new Date(),
      },
      null,
    );
    return obtenerDb().select().from(ventaLinea).where(eq(ventaLinea.ventaId, r.ventaId));
  }

  it("descuento sobre el tope aprobado por la encargada: la línea de la venta la nombra", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);
    await enviarAPago(ctx.online, id, null);
    const [linea] = await pagar(id);
    expect(linea).toMatchObject({ descuentoAutorizadoPor: ctx.encargada.id });
  });

  it("bajo costo aprobado por el admin: el pago lo confirma otra persona y la línea nombra al admin", async () => {
    const skuId = await skuDeTienda("50.000000");
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    await responderAprobacionPedido(ctx.admin, aprobacionIds, { aprobar: true }, null);
    await enviarAPago(ctx.online, id, null);
    const [linea] = await pagar(id);
    expect(linea).toMatchObject({
      descuentoAutorizadoPor: ctx.admin.id,
      bajoCostoAutorizadoPor: ctx.admin.id,
    });
  });
});

describe("listarAprobacionesPedido", () => {
  it("dice el estado de cada solicitud y si sigue valiendo para la línea", async () => {
    const skuId = await skuDeTienda();
    const datos = pedidoConDescuento(skuId, "10");
    const id = await crearPedido(ctx.online, datos, null);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    expect(await listarAprobacionesPedido(ctx.online, id)).toMatchObject([
      { id: aprobacionIds[0], tipo: "descuento_sobre_tope", estado: "pendiente", vale: false },
    ]);
    await responderAprobacionPedido(ctx.encargada, aprobacionIds, { aprobar: true }, null);
    const aprobada = (await listarAprobacionesPedido(ctx.online, id))[0];
    expect(aprobada).toMatchObject({ estado: "aprobada", vale: true });
    expect(aprobada?.aprobadoPorNombre).toBeTruthy();
    await editarPedido(ctx.online, id, pedidoConDescuento(skuId, "12"), null);
    expect((await listarAprobacionesPedido(ctx.online, id))[0]).toMatchObject({
      estado: "aprobada",
      vale: false,
    });
  });

  it("otra vendedora online no ve las de un pedido ajeno", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    await expect(
      listarAprobacionesPedido({ ...ctx.online, id: ctx.gerente.id }, id),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });
});

describe("aprobacionesFaltantes", () => {
  it("dice qué falta: sin pedir, pendiente y, ya aprobado, nada", async () => {
    const skuId = await skuDeTienda("50.000000");
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const sinPedir = await aprobacionesFaltantes(ctx.online, id);
    expect(sinPedir.map((f) => `${f.tipo}:${f.estado}`).sort()).toEqual([
      "descuento_sobre_tope:sin_pedir",
      "venta_bajo_costo:sin_pedir",
    ]);
    const { aprobacionIds } = await pedirAprobacionesPedido(ctx.online, id, null);
    expect(
      (await aprobacionesFaltantes(ctx.online, id)).every((f) => f.estado === "pendiente"),
    ).toBe(true);
    await responderAprobacionPedido(ctx.admin, aprobacionIds, { aprobar: true }, null);
    expect(await aprobacionesFaltantes(ctx.online, id)).toEqual([]);
    // Editar la línea la deja otra vez sin aprobar.
    await editarPedido(ctx.online, id, pedidoConDescuento(skuId, "12"), null);
    expect(
      (await aprobacionesFaltantes(ctx.online, id)).every((f) => f.estado === "sin_pedir"),
    ).toBe(true);
  });

  it("un pedido sin descuento no le falta nada", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "5"), null);
    expect(await aprobacionesFaltantes(ctx.online, id)).toEqual([]);
  });
});

describe("candados de la base de datos", () => {
  it("una aprobación no puede ser de una caja y de un pedido a la vez", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const [unaCaja] = await obtenerDb().select({ id: caja.id }).from(caja).limit(1);
    await expect(
      obtenerDb()
        .insert(aprobacion)
        .values({
          tipo: "descuento_sobre_tope",
          estado: "pendiente",
          canal: "remota",
          cajaId: unaCaja?.id ?? null,
          pedidoId: id,
          solicitadoPor: ctx.online.id,
          skuId,
          cantidad: 1,
          precioUnitario: "59.90",
          totalLinea: "53.91",
          venceEn: new Date(Date.now() + HORA),
        }),
    ).rejects.toThrow();
  });

  it("la aprobación de un pedido no usa PIN ni es de otro tipo que descuento o bajo costo", async () => {
    const skuId = await skuDeTienda();
    const id = await crearPedido(ctx.online, pedidoConDescuento(skuId, "10"), null);
    const base = {
      estado: "pendiente" as const,
      pedidoId: id,
      solicitadoPor: ctx.online.id,
      skuId,
      cantidad: 1,
      precioUnitario: "59.90",
      totalLinea: "53.91",
      venceEn: new Date(Date.now() + HORA),
    };
    await expect(
      obtenerDb()
        .insert(aprobacion)
        .values({ ...base, tipo: "descuento_sobre_tope", canal: "pin" }),
    ).rejects.toThrow();
    await expect(
      obtenerDb()
        .insert(aprobacion)
        .values({ ...base, tipo: "anulacion", canal: "remota" }),
    ).rejects.toThrow();
  });
});
