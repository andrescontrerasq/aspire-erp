// Derecho de cancelación de una clienta de la tienda web (docs/modulos/clientes.md, sección 14;
// migración 0063) contra el PostgreSQL local. El pedido se crea y se avisa su pago con el rol
// `aspire_api`; se procesa y se anonimiza con el de la app. Requiere `API_DATABASE_URL`.
import { solicitudPedido } from "@aspire/contratos";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { cliente, correo, pedidoWeb, sku } from "@aspire/db/schema";
import { crearSimulador } from "@aspire/pasarela/simulador";
import { and, eq } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { publicarEnWeb } from "../catalogo/publicacion-web";
import { actorDemo, cerrarEventosDePrueba, dniLibre } from "../pruebas/integracion";
import { prepararPos, skuConStock } from "../pruebas/pos";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { cancelarPedidoWebPagado, despacharPedidoWeb } from "../tienda/servicio-despacho-web";
import { procesarAvisoPago, registrarAvisoPasarela } from "../tienda/servicio-pago-web";
import { crearPedidoWeb } from "../tienda/servicio-pedido-web";
import { crearTokenServicio, desactivarTokenServicio } from "../tienda/servicio-tokens";
import { anonimizarCliente } from ".";

const urlApp = process.env.DATABASE_URL;
const db = () => obtenerDb();
const sim = crearSimulador();
const nombreToken = `cancelacion-web-${randomBytes(3).toString("hex")}`;
const OK = { confirmacion: "ANONIMIZAR", saldoInformado: true };
const PRECIO = "89.90";
const ENVIO = "10.00";
const TOTAL = "99.90";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let tokenId = "";
let skuId = "";
const conEventos: string[] = [];

async function conApi<T>(fn: () => Promise<T>): Promise<T> {
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
  try {
    return await fn();
  } finally {
    await cerrarDb();
    process.env.DATABASE_URL = urlApp;
  }
}

beforeAll(async () => {
  admin = (await prepararPos("it.canweb")).admin;
  operaciones = await actorDemo("demo.operaciones");
  tokenId = (await crearTokenServicio({ nombre: nombreToken })).id;
  skuId = await skuConStock({ precio: PRECIO, stock: 1, costo: "40.000000" });
  const [s] = await db()
    .select({ codigo: sku.codigoSku, productoId: sku.productoId })
    .from(sku)
    .where(eq(sku.id, skuId));
  conEventos.push(skuId, s!.productoId);
  await publicarEnWeb(admin, s!.productoId, true, null);
  await cargarStockDePrueba({
    codigoSku: s!.codigo,
    codigoLocal: "CEN",
    cantidad: 20,
    costo: "40.00",
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
});

afterAll(async () => {
  await cerrarEventosDePrueba(conEventos);
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
});

interface Clienta {
  dni: string;
  cuenta: string;
}

async function clienta(): Promise<Clienta> {
  const cuenta = randomUUID();
  conEventos.push(cuenta);
  return { dni: await dniLibre(), cuenta };
}

const correoAlAzar = () => `lucia.${randomBytes(4).toString("hex")}@example.com`;

/** Un pedido web sin pagar, a domicilio, creado como la API. */
async function pedir(c: Clienta, email = correoAlAzar()): Promise<{ id: string; numero: string }> {
  const s = solicitudPedido.parse({
    pedido_tienda_id: randomUUID(),
    lineas: [{ sku_id: skuId, cantidad: 1, precio_unitario_esperado: PRECIO }],
    cliente: {
      tipo_documento: "dni",
      numero_documento: c.dni,
      nombre: "Lucía Cancela",
      correo: email,
      telefono: "987654321",
      cliente_web_id: c.cuenta,
      consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
    },
    comprobante: { tipo: "boleta" },
    entrega: {
      tipo: "despacho",
      direccion: "Av. Larco 123",
      referencia: "Puerta verde",
      ubigeo: "150122",
    },
    costo_envio_esperado: ENVIO,
    total_esperado: TOTAL,
  });
  const r = await conApi(() => crearPedidoWeb(tokenId, randomUUID(), s, {}));
  if (r.estado !== 201) throw new Error(`No se creó el pedido: ${JSON.stringify(r)}`);
  const numero = r.cuerpo.pedido_id;
  const [p] = await db()
    .select({ id: pedidoWeb.id })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.numero, numero));
  return { id: p!.id, numero };
}

async function pedirYPagar(c: Clienta, email = correoAlAzar()): Promise<string> {
  const { id, numero } = await pedir(c, email);
  const verificado = sim.pasarela.verificarAviso(
    sim.avisoDe(numero, {
      origen: "ipn",
      montoCentimos: 9990,
      transaccionId: randomUUID().replaceAll("-", ""),
    }),
    "ipn",
  );
  if (verificado.tipo !== "verificado") throw new Error("Firma inválida en el simulador.");
  const aviso = await conApi(() => registrarAvisoPasarela("simulador", verificado, {}));
  if (aviso.tipo !== "registrado") throw new Error("El aviso no se guardó.");
  expect(await procesarAvisoPago(aviso.id, {})).toBe("pagado");
  return id;
}

const despachar = (id: string) =>
  despacharPedidoWeb(operaciones, id, { courier: "Olva", guia: "OLV-1" }, null);

async function leer(id: string) {
  const [p] = await db().select().from(pedidoWeb).where(eq(pedidoWeb.id, id));
  return p!;
}

async function fichaDe(id: string): Promise<string> {
  const { clienteId } = await leer(id);
  if (!clienteId) throw new Error("El pedido no tiene ficha.");
  return clienteId;
}

const correosDe = (pedidoId: string) =>
  db()
    .select({ para: correo.para, estado: correo.estado })
    .from(correo)
    .where(and(eq(correo.entidad, "pedido_web"), eq(correo.entidadId, pedidoId)));

describe("anonimizar a una clienta de la web", () => {
  it("CA-15: con un pedido web despachado queda sin datos; montos, estado y venta no cambian", async () => {
    const c = await clienta();
    const id = await pedirYPagar(c);
    await despachar(id);
    const antes = await leer(id);
    await anonimizarCliente(admin, { clienteId: await fichaDe(id), ...OK });
    const despues = await leer(id);
    expect(despues).toMatchObject({
      nombre: "Cliente anonimizado",
      correo: "—",
      telefono: "—",
      numeroDocumento: "00000000",
      direccion: "—",
      referencia: null,
      estado: "despachado",
      total: antes.total,
      ventaId: antes.ventaId,
      clienteId: antes.clienteId,
    });
    expect(JSON.stringify(despues)).not.toContain(c.cuenta);
    const [f] = await db().select().from(cliente).where(eq(cliente.id, antes.clienteId!));
    expect(f?.anonimizadaEn).not.toBeNull();
  });

  it("CA-16: con un pedido web pagado y cancelado también se anonimiza", async () => {
    const c = await clienta();
    const id = await pedirYPagar(c);
    await cancelarPedidoWebPagado(admin, id, { motivo: "Prueba CA-16" }, null);
    await anonimizarCliente(admin, { clienteId: await fichaDe(id), ...OK });
    const despues = await leer(id);
    expect(despues).toMatchObject({
      estado: "cancelado",
      correo: "—",
      numeroDocumento: "00000000",
    });
    expect(JSON.stringify(despues)).not.toContain(c.cuenta);
  });

  it("CA-17: los correos de sus pedidos quedan sin destinatario aunque la ficha tenga otro correo", async () => {
    const c = await clienta();
    // El segundo pedido cambia el correo de la ficha (CW-07): el del primero ya no está en ella.
    const primero = await pedirYPagar(c);
    await despachar(primero);
    const segundo = await pedirYPagar(c);
    await despachar(segundo);
    await anonimizarCliente(admin, { clienteId: await fichaDe(segundo), ...OK });
    const correos = [...(await correosDe(primero)), ...(await correosDe(segundo))];
    expect(correos.length).toBeGreaterThanOrEqual(4);
    for (const x of correos) expect(x).toEqual({ para: null, estado: "fallido" });
  });

  it("CA-18: la app no vacía la cuenta web de un pedido sin anonimizar", async () => {
    const { id } = await pedir(await clienta());
    await expect(
      db().update(pedidoWeb).set({ clienteWebId: null }).where(eq(pedidoWeb.id, id)),
    ).rejects.toMatchObject({
      cause: { constraint_name: "pedido_web_cuenta_salvo_anonimizado" },
    });
  });
});
