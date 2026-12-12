// La API de punta a punta contra PostgreSQL, con el rol aspire_api y un token real
// (docs/modulos/tienda.md, secciones 5, 7 y 11). Requiere `API_DATABASE_URL` en el .env.
// Se corren con `pnpm test:integracion`.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { crearTokenServicio, desactivarTokenServicio } from "@aspire/core";
import { sql } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearApp } from "./app";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const nombre = `tienda-api-http-${randomBytes(4).toString("hex")}`;
const urlApp = process.env.DATABASE_URL;
let token = "";

beforeAll(async () => {
  token = (await crearTokenServicio({ nombre })).token;
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
});

afterAll(async () => {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
  await desactivarTokenServicio(nombre);
  await cerrarDb();
});

const app = crearApp();
const conToken = { authorization: "Bearer " };

describe("con el rol aspire_api y un token real", () => {
  it("la conexión es de aspire_api y /salud responde", async () => {
    const [fila] = await obtenerDb().execute<{ usuario: string }>(
      sql`select current_user as usuario`,
    );
    expect(fila?.usuario).toBe("aspire_api");
    expect((await app.request("/salud")).status).toBe(200);
  });

  it("un token que no existe es 401", async () => {
    const r = await app.request("/v1/catalogo/instantanea", {
      headers: { ...conToken, authorization: `Bearer asp_${"0".repeat(48)}` },
    });
    expect(r.status).toBe(401);
  });

  it("un SKU que no existe es 422 sku_no_disponible", async () => {
    const r = await app.request("/v1/disponibilidad", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        lineas: [{ sku_id: "00000000-0000-4000-8000-000000000000", cantidad: 1 }],
      }),
    });
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ error: "sku_no_disponible" });
  });

  it("la instantánea responde 200 y ninguna clave habla de costos, márgenes ni proveedores", async () => {
    const r = await app.request("/v1/catalogo/instantanea?limite=500", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(r.status).toBe(200);
    const cuerpo = (await r.json()) as { items: unknown[]; siguiente: string | null };
    expect(Array.isArray(cuerpo.items)).toBe(true);
    const claves: string[] = [];
    const recorrer = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(recorrer);
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) {
          claves.push(k);
          recorrer(x);
        }
      }
    };
    recorrer(cuerpo);
    for (const k of claves) expect(k).not.toMatch(/costo|margen|valor_unitario|proveedor/);
  });
});

describe("pedido web por HTTP (pedido-web.md; el flujo completo se prueba en core)", () => {
  const pedido = (pedidoTiendaId: string) => ({
    pedido_tienda_id: pedidoTiendaId,
    lineas: [
      {
        sku_id: "00000000-0000-4000-8000-000000000000",
        cantidad: 1,
        precio_unitario_esperado: "10.00",
      },
    ],
    cliente: {
      tipo_documento: "dni",
      numero_documento: "45678912",
      nombre: "Lucía Prueba",
      correo: "lucia@example.com",
      telefono: "987654321",
      cliente_web_id: randomUUID(),
      consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
    },
    comprobante: { tipo: "boleta" },
    entrega: { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
    costo_envio_esperado: "10.00",
    total_esperado: "20.00",
  });

  it("un SKU que no existe es 422 sku_no_disponible, y el reintento con la misma clave igual", async () => {
    const clave = randomUUID();
    const cuerpo = JSON.stringify(pedido(randomUUID()));
    const pedir = () =>
      app.request("/v1/pedidos", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": clave,
        },
        body: cuerpo,
      });
    const primera = await pedir();
    expect(primera.status).toBe(422);
    const json = await primera.json();
    expect(json).toMatchObject({ error: "sku_no_disponible" });
    const segunda = await pedir();
    expect(segunda.status).toBe(422);
    expect(await segunda.json()).toEqual(json);
  });

  it("cancelar un pedido que no existe es 404", async () => {
    const r = await app.request("/v1/pedidos/PW-999999/cancelar", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ motivo: "abandono" }),
    });
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({ error: "no_encontrado" });
  });
});
