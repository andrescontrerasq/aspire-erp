// El informe de la reconciliación visto desde la API: `apps/api` corre con el rol `aspire_api`
// (docs/modulos/tienda.md, sección 8.1 y ADR 0017). Con ese rol alcanza para guardar el informe y
// reconocer un reintento, pero no para marcarlo como visto ni para leer quién lo vio.
// Requiere `API_DATABASE_URL` en el .env. Se corren con `pnpm test:integracion`.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { reconciliacionWeb } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { registrarReconciliacion } from "./servicio-reconciliacion";
import { crearTokenServicio, desactivarTokenServicio } from "./servicio-tokens";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const nombre = `reconc-api-${randomBytes(4).toString("hex")}`;
let tokenId = "";
const urlApp = process.env.DATABASE_URL;

beforeAll(async () => {
  tokenId = (await crearTokenServicio({ nombre })).id;
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
});

afterAll(async () => {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
  await desactivarTokenServicio(nombre);
  await cerrarDb();
});

it("con aspire_api guarda el informe, reconoce el reintento y no puede marcarlo visto", async () => {
  const [quien] = await obtenerDb().execute<{ usuario: string }>(
    sql`select current_user as usuario`,
  );
  expect(quien?.usuario).toBe("aspire_api");

  const informe = {
    fecha: "2026-12-05",
    corrioEn: new Date(Date.parse("2026-12-05T08:00:00Z") + randomInt(0, 3_600_000)),
    diferencias: { producto: 0, precio: 1, disponibilidad: 0, tarifa_envio: 0 },
  };
  const ahora = new Date("2026-12-05T10:00:00Z");
  const primero = await registrarReconciliacion(tokenId, informe, ahora);
  expect(primero.estado).toBe("registrado");
  expect(await registrarReconciliacion(tokenId, informe, ahora)).toEqual({
    id: primero.id,
    estado: "ya_registrado",
  });

  await expect(
    obtenerDb()
      .update(reconciliacionWeb)
      .set({ vistoEn: new Date() })
      .where(eq(reconciliacionWeb.id, primero.id)),
  ).rejects.toThrow();
  await expect(
    obtenerDb().execute(sql`select visto_por from erp.reconciliacion_web limit 1`),
  ).rejects.toThrow();
});
