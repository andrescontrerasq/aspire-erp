// Los tokens de servicio vistos desde la API: el proceso de `apps/api` corre con el rol
// `aspire_api` (solo lectura; docs/modulos/tienda.md, sección 11 y ADR 0017). Aquí se comprueba que
// con ESE rol alcanza para autenticar un token, y que no alcanza para crear ni desactivar uno.
// Requiere `API_DATABASE_URL` en el .env. Se corren con `pnpm test:integracion`.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { tokenServicio } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  autenticarTokenServicio,
  crearTokenServicio,
  desactivarTokenServicio,
} from "./servicio-tokens";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const nombre = `tienda-api-${randomBytes(4).toString("hex")}`;
let token = "";
let tokenId = "";
const urlApp = process.env.DATABASE_URL;

beforeAll(async () => {
  // Primero, como la app, se crea el token (la API no puede crearlos).
  const creado = await crearTokenServicio({ nombre });
  token = creado.token;
  tokenId = creado.id;
  // Desde aquí, todo el proceso usa el rol de la API.
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
});

afterAll(async () => {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
  await desactivarTokenServicio(nombre);
  await cerrarDb();
});

describe("con el rol aspire_api", () => {
  it("la conexión es de aspire_api", async () => {
    const [fila] = await obtenerDb().execute<{ usuario: string }>(
      sql`select current_user as usuario`,
    );
    expect(fila?.usuario).toBe("aspire_api");
  });

  it("autentica un token activo y anota su último uso", async () => {
    const ahora = new Date("2030-02-01T10:00:00.000Z");
    expect(await autenticarTokenServicio(token, { ahora })).toEqual({ id: tokenId, nombre });
    const [fila] = await obtenerDb()
      .select({ ultimoUsoEn: tokenServicio.ultimoUsoEn })
      .from(tokenServicio)
      .where(eq(tokenServicio.id, tokenId));
    expect(fila?.ultimoUsoEn?.getTime()).toBe(ahora.getTime());
  });

  it("no autentica un token que no existe", async () => {
    expect(await autenticarTokenServicio("asp_" + "a".repeat(43))).toBeNull();
  });

  it("no puede crear un token", async () => {
    await expect(crearTokenServicio({ nombre: nombre + "-otro" })).rejects.toThrow();
  });

  it("no puede desactivar un token", async () => {
    await expect(desactivarTokenServicio(nombre)).rejects.toThrow();
    expect(await autenticarTokenServicio(token)).not.toBeNull();
  });
});
