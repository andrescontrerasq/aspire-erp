// El pago del pedido web por HTTP contra PostgreSQL, con el rol aspire_api y un token real
// (docs/modulos/pago-web.md, casos (API) de la sección 5.1: PG-02, PG-04, PG-05, PG-14 y PG-15).
// El pedido se crea por `POST /v1/pedidos`; los avisos los firma el simulador de la pasarela y el
// worker (rol de la app) los procesa con `procesarAvisoPago`. El flujo completo del pago (venta,
// kardex, ficha, correo) se prueba en core (`pago-web.integracion.test.ts`).
// PG-01 contra la base queda pendiente: `aspire_api` no lee `pedido_web.total` ni `correo`
// (sección 11, 2026-12-12); la regla está probada en `app.test.ts` y `pago-api.test.ts`.
// Se corren con `pnpm test:integracion`.
import {
  cargarStockDePrueba,
  crearProducto,
  crearTokenServicio,
  desactivarTokenServicio,
  listarCategorias,
  listarColores,
  listarGruposTalla,
  obtenerActor,
  prepararUsuarioDePrueba,
  procesarAvisoPago,
  publicarEnWeb,
} from "@aspire/core";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { local, pagoPasarela, pedidoWeb, sku } from "@aspire/db/schema";
import { crearSimulador } from "@aspire/pasarela/simulador";
import { eq } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearApp, dependenciasReales } from "./app";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const urlApp = process.env.DATABASE_URL;
const nombreToken = `tienda-pago-${randomBytes(4).toString("hex")}`;
const sim = crearSimulador();
const registros: string[] = [];
const app = crearApp({ ...dependenciasReales, registrar: (l) => registros.push(l) });
let token = "";
let skuId = "";
let tda1 = "";

const PRECIO = "99.90";
const CENTIMOS = 9990;

async function comoApp(): Promise<void> {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
}
async function comoApi(): Promise<void> {
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
}

beforeAll(async () => {
  const id = await prepararUsuarioDePrueba({
    nombre: "IT pago API admin",
    usuario: "it.pago_api.admin",
    rol: "admin",
    locales: [],
    localesPorCodigo: [],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const admin = await obtenerActor(id);
  if (!admin) throw new Error("No se creó el admin de prueba.");
  const grupo = (await listarGruposTalla(admin)).find((g) => g.tallas.some((t) => t.activo));
  const color = (await listarColores(admin)).find((c) => c.activo);
  const hoja = (await listarCategorias(admin))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]))[0];
  if (!grupo || !color || !hoja) throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
  const codigo = `PA${randomBytes(5).toString("hex").toUpperCase()}`;
  const talla = grupo.tallas.find((t) => t.activo);
  const productoId = await crearProducto(
    admin,
    {
      codigo,
      nombre: `Producto pago API ${codigo}`,
      descripcion: null,
      categoriaId: hoja.id,
      marcaId: null,
      grupoTallaId: grupo.id,
      tallaIds: talla ? [talla.id] : [],
      colorIds: [color.id],
      generarCodigos: true,
      precioBase: PRECIO,
    },
    null,
  );
  await publicarEnWeb(admin, productoId, true, null);
  const [fila] = await obtenerDb()
    .select({ id: sku.id, codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.productoId, productoId));
  if (!fila) throw new Error("Falta el SKU.");
  skuId = fila.id;
  await cargarStockDePrueba({
    codigoSku: fila.codigo,
    codigoLocal: "TDA1",
    cantidad: 10,
    costo: "40.00",
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
  const [tienda] = await obtenerDb()
    .select({ id: local.id })
    .from(local)
    .where(eq(local.codigo, "TDA1"));
  if (!tienda) throw new Error("Falta TDA1: corre pnpm db:seed:demo.");
  tda1 = tienda.id;
  token = (await crearTokenServicio({ nombre: nombreToken })).token;
  await comoApi();
});

afterAll(async () => {
  await comoApp();
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
});

/** Un pedido de 1 unidad con recojo en TDA1 (envío 0.00, total 99.90), creado por la API. */
async function crearPedido(): Promise<string> {
  const r = await app.request("/v1/pedidos", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "idempotency-key": randomUUID(),
    },
    body: JSON.stringify({
      pedido_tienda_id: randomUUID(),
      lineas: [{ sku_id: skuId, cantidad: 1, precio_unitario_esperado: PRECIO }],
      cliente: {
        tipo_documento: "dni",
        numero_documento: String(10_000_000 + Math.floor(Math.random() * 89_999_999)),
        nombre: "Lucía Prueba",
        correo: "lucia@example.com",
        telefono: "987654321",
        cliente_web_id: randomUUID(),
        consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
      },
      comprobante: { tipo: "boleta" },
      entrega: { tipo: "recojo", local_id: tda1 },
      costo_envio_esperado: "0.00",
      total_esperado: PRECIO,
    }),
  });
  const cuerpo = (await r.json()) as { pedido_id?: string };
  if (r.status !== 201 || !cuerpo.pedido_id) {
    throw new Error(`No se creó el pedido: ${String(r.status)} ${JSON.stringify(cuerpo)}`);
  }
  return cuerpo.pedido_id;
}

const conToken = () => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

const pedirPago = (numero: string, a = app) =>
  a.request(`/v1/pedidos/${numero}/pago`, { method: "POST", headers: conToken() });

const ipn = (campos: Record<string, string>) =>
  app.request("/v1/pasarela/aviso", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(campos).toString(),
  });

async function cobrosDe(numero: string) {
  await comoApp();
  const filas = await obtenerDb()
    .select({
      id: pagoPasarela.id,
      transaccionId: pagoPasarela.transaccionId,
      estado: pagoPasarela.estado,
      monto: pagoPasarela.monto,
      marca: pagoPasarela.marcaTarjeta,
      digitos: pagoPasarela.ultimosDigitos,
      ultimoError: pagoPasarela.ultimoError,
    })
    .from(pagoPasarela)
    .innerJoin(pedidoWeb, eq(pedidoWeb.id, pagoPasarela.pedidoWebId))
    .where(eq(pedidoWeb.numero, numero));
  await comoApi();
  return filas;
}

describe("PG-02: el formulario de un pedido que ya no espera el pago es 409", () => {
  it("vencido: la reserva llegó a su hora aunque la tarea aún no lo marcó", async () => {
    const numero = await crearPedido();
    const despues = crearApp({ ...dependenciasReales, ahoraMs: () => Date.now() + 31 * 60_000 });
    const r = await pedirPago(numero, despues);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: "pedido_vencido" });
  });

  it("cancelado por la tienda", async () => {
    const numero = await crearPedido();
    const c = await app.request(`/v1/pedidos/${numero}/cancelar`, {
      method: "POST",
      headers: conToken(),
      body: JSON.stringify({ motivo: "abandono" }),
    });
    expect(c.status).toBe(200);
    const r = await pedirPago(numero);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: "pedido_cancelado" });
  });

  it("un pedido que no existe es 404", async () => {
    expect((await pedirPago("PW-999999")).status).toBe(404);
  });
});

describe("aviso de pago, respaldo del navegador y estado (PG-04, PG-05, PG-14, PG-15)", () => {
  let numero = "";
  const transaccionId = randomUUID().replaceAll("-", "");

  beforeAll(async () => {
    numero = await crearPedido();
  });

  it("PG-05: la IPN con un byte cambiado o firmada con la clave del navegador es 401 y no guarda nada", async () => {
    const bueno = sim.avisoDe(numero, { origen: "ipn", montoCentimos: CENTIMOS, transaccionId });
    const navegador = sim.avisoDe(numero, {
      origen: "navegador",
      montoCentimos: CENTIMOS,
      transaccionId,
    });
    const antes = registros.length;
    for (const campos of [
      { ...bueno, "kr-answer": bueno["kr-answer"].replace(String(CENTIMOS), "9991") },
      { ...navegador, "kr-hash-key": "password" },
    ]) {
      const r = await ipn(campos);
      expect(r.status).toBe(401);
      expect(await r.json()).toMatchObject({ error: "firma_invalida" });
    }
    expect(await cobrosDe(numero)).toEqual([]);
    const nuevos = registros.slice(antes).join("\n");
    expect(nuevos).toContain('"estado":401');
    expect(nuevos).not.toContain("kr-answer");
    expect(nuevos).not.toContain("orderStatus");
  });

  it("PG-04 y PG-14: la IPN dos veces y el respaldo del navegador guardan un solo cobro, sin datos personales", async () => {
    const antes = registros.length;
    const campos = sim.avisoDe(numero, { origen: "ipn", montoCentimos: CENTIMOS, transaccionId });
    expect((await ipn(campos)).status).toBe(200);
    expect((await ipn(campos)).status).toBe(200);
    const navegador = sim.avisoDe(numero, {
      origen: "navegador",
      montoCentimos: CENTIMOS,
      transaccionId,
    });
    const r = await app.request(`/v1/pedidos/${numero}/pago/confirmar`, {
      method: "POST",
      headers: conToken(),
      body: JSON.stringify(navegador),
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ estado: "procesando" });

    const cobros = await cobrosDe(numero);
    expect(cobros).toHaveLength(1);
    // De la tarjeta, solo la marca y los 4 últimos dígitos (P8); el resto no tiene columna.
    expect(cobros[0]).toMatchObject({
      transaccionId,
      estado: "aprobado",
      monto: "99.90",
      marca: "VISA",
      digitos: "0055",
    });
    const log = registros.slice(antes).join("\n");
    for (const dato of [
      "clienta@ejemplo.pe",
      "lucia@example.com",
      "Titular",
      "TITULAR",
      "497010",
      "orderStatus",
      "kr-answer",
    ]) {
      expect(log).not.toContain(dato);
    }
  });

  it("PG-15: tras el worker, el estado trae el comprobante y nada del cliente, montos ni almacén", async () => {
    const [cobro] = await cobrosDe(numero);
    await comoApp();
    const resultado = await procesarAvisoPago(cobro?.id ?? "");
    await comoApi();
    expect(resultado).toBe("pagado");

    const r = await app.request(`/v1/pedidos/${numero}`, { headers: conToken() });
    expect(r.status).toBe(200);
    const cuerpo = (await r.json()) as Record<string, unknown>;
    expect(Object.keys(cuerpo).sort()).toEqual(["comprobante", "estado", "numero"]);
    expect(cuerpo).toMatchObject({ numero, estado: "pagado" });
    expect(cuerpo.comprobante).toMatch(/^B004-\d{8}$/);
  });

  it("PG-02: el formulario de un pedido pagado es 409 pedido_pagado", async () => {
    const r = await pedirPago(numero);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: "pedido_pagado" });
  });

  it("PG-04: un aviso repetido después de pagar responde 200 y el respaldo dice pagado", async () => {
    const campos = sim.avisoDe(numero, { origen: "ipn", montoCentimos: CENTIMOS, transaccionId });
    expect((await ipn(campos)).status).toBe(200);
    const navegador = sim.avisoDe(numero, {
      origen: "navegador",
      montoCentimos: CENTIMOS,
      transaccionId,
    });
    const r = await app.request(`/v1/pedidos/${numero}/pago/confirmar`, {
      method: "POST",
      headers: conToken(),
      body: JSON.stringify(navegador),
    });
    expect(await r.json()).toEqual({ estado: "pagado" });
    expect(await cobrosDe(numero)).toHaveLength(1);
  });

  it("un pedido que espera el pago aún no trae comprobante", async () => {
    const otro = await crearPedido();
    const r = await app.request(`/v1/pedidos/${otro}`, { headers: conToken() });
    expect(await r.json()).toEqual({ numero: otro, estado: "esperando_pago" });
  });
});
