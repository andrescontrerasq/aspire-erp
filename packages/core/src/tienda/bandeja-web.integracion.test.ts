// Los pedidos web en la bandeja (docs/modulos/pedido-web.md, sección 8; entrega 4.2): quién los ve
// y con qué canal. Los pedidos se insertan directo (crearlos por la API se prueba aparte, en
// pedido-web.integracion.test.ts). Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { pedidoWeb } from "@aspire/db/schema";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo } from "../pruebas/integracion";
import { prepararPedidos, type ContextoPedidos } from "../pruebas/pedidos";
import { listarBandeja, obtenerPedidoWeb } from "./servicio-bandeja-web";
import { crearTokenServicio, desactivarTokenServicio } from "./servicio-tokens";

let ctx: ContextoPedidos;
let contador: ActorConDatos;
const nombreToken = `bandeja-web-${randomBytes(4).toString("hex")}`;
let tokenId = "";
const ids = { tda1: "", recojoTda1: "", central: "" };

async function pedido(datos: { almacenOrigenId: string; recojoEn?: string }): Promise<string> {
  const ahora = new Date();
  const recojo = datos.recojoEn !== undefined;
  const [fila] = await obtenerDb()
    .insert(pedidoWeb)
    .values({
      pedidoTiendaId: randomUUID(),
      tokenId,
      tipoDocumento: "1",
      numeroDocumento: "45678912",
      nombre: "Lucía Prueba",
      correo: "lucia@example.com",
      telefono: "987654321",
      clienteWebId: randomUUID(),
      consentimientoEn: ahora,
      tipoComprobante: "03",
      entrega: recojo ? "recojo" : "despacho",
      localRecojoId: datos.recojoEn ?? null,
      direccion: recojo ? null : "Av. Larco 123",
      ubigeo: recojo ? null : "150122",
      almacenOrigenId: datos.almacenOrigenId,
      costoEnvio: recojo ? "0.00" : "10.00",
      descuentoEnvio: "0.00",
      motivoEnvio: recojo ? "recojo" : "tarifa",
      total: "99.90",
      venceEn: new Date(ahora.getTime() + 30 * 60_000),
    })
    .returning({ id: pedidoWeb.id });
  if (!fila) throw new Error("No se insertó el pedido web.");
  return fila.id;
}

beforeAll(async () => {
  ctx = await prepararPedidos();
  contador = await actorDemo("demo.contador");
  tokenId = (await crearTokenServicio({ nombre: nombreToken })).id;
  ids.tda1 = await pedido({ almacenOrigenId: ctx.almacenTda1 });
  ids.recojoTda1 = await pedido({ almacenOrigenId: ctx.almacenTda1, recojoEn: ctx.tda1 });
  ids.central = await pedido({ almacenOrigenId: ctx.almacenCentral });
});

afterAll(async () => {
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
});

describe("la bandeja con los pedidos web", () => {
  it("PW-50: un pedido web sale con canal «web» y al filtrar por ese canal", async () => {
    const todos = await listarBandeja(ctx.gerente);
    const web = todos.find((p) => p.id === ids.central);
    expect(web).toMatchObject({ origen: "web", canal: "web", estado: "esperando_pago" });
    expect(web?.venceEn).not.toBeNull();
    const soloWeb = await listarBandeja(ctx.gerente, { canal: "web" });
    expect(soloWeb.every((p) => p.canal === "web")).toBe(true);
    expect(soloWeb.map((p) => p.id)).toContain(ids.central);
    // Otro canal, o «atendido por», dejan fuera a los de la web.
    expect(
      (await listarBandeja(ctx.gerente, { canal: "whatsapp" })).some((p) => p.canal === "web"),
    ).toBe(false);
    expect(
      (await listarBandeja(ctx.gerente, { atendidoPor: ctx.online.id })).some(
        (p) => p.canal === "web",
      ),
    ).toBe(false);
  });

  it("PW-51: la encargada de TDA1 ve el que sale de TDA1 y el que se recoge ahí, no el del central", async () => {
    const vistos = (await listarBandeja(ctx.encargada, { canal: "web" })).map((p) => p.id);
    expect(vistos).toEqual(expect.arrayContaining([ids.tda1, ids.recojoTda1]));
    expect(vistos).not.toContain(ids.central);
    expect(
      (await obtenerPedidoWeb(ctx.encargada, ids.recojoTda1)).localRecojoNombre,
    ).not.toBeNull();
    await expect(obtenerPedidoWeb(ctx.encargada, ids.central)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
  });

  it("PW-52: la vendedora de TDA1 igual (PW10)", async () => {
    const vistos = (await listarBandeja(ctx.vendedora, { canal: "web" })).map((p) => p.id);
    expect(vistos).toEqual(expect.arrayContaining([ids.tda1, ids.recojoTda1]));
    expect(vistos).not.toContain(ids.central);
    expect((await obtenerPedidoWeb(ctx.vendedora, ids.tda1)).numero).toMatch(/^PW-\d{6}$/);
    await expect(obtenerPedidoWeb(ctx.vendedora, ids.central)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
  });

  it("ventas_online ve todos los pedidos web, sin ser quien los atendió", async () => {
    const vistos = (await listarBandeja(ctx.online, { canal: "web" })).map((p) => p.id);
    expect(vistos).toEqual(expect.arrayContaining([ids.tda1, ids.recojoTda1, ids.central]));
    expect((await obtenerPedidoWeb(ctx.online, ids.central)).cliente.numeroDocumento).toBe(
      "45678912",
    );
  });

  it("PW-53: el contador recibe «no autorizado» en la lista y en el detalle", async () => {
    await expect(listarBandeja(contador)).rejects.toBeInstanceOf(ErrorNoAutorizado);
    await expect(obtenerPedidoWeb(contador, ids.central)).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });

  it("el detalle trae el almacén de salida, el envío, el total y cuándo vence", async () => {
    const d = await obtenerPedidoWeb(ctx.admin, ids.tda1);
    expect(d).toMatchObject({
      entrega: "despacho",
      direccion: "Av. Larco 123",
      ubigeo: "150122",
      costoEnvio: "10.00",
      motivoEnvio: "tarifa",
      total: "99.90",
      cupon: null,
    });
    expect(d.almacenOrigenNombre).not.toBe("");
    expect(d.lineas).toEqual([]);
  });
});
