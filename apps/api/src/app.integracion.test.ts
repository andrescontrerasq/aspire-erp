// La API de punta a punta contra PostgreSQL, con el rol aspire_api y un token real
// (docs/modulos/tienda.md, secciones 5, 7 y 11). Requiere `API_DATABASE_URL` en el .env.
// Se corren con `pnpm test:integracion`.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { crearTokenServicio, desactivarTokenServicio } from "@aspire/core";
import { sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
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
