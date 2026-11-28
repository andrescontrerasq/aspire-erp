// La cola de emisión contra el PostgreSQL local (`pnpm test:integracion`; entrega D3). Comprueba
// lo que el diseño da por hecho: con la política `stately` y el id del comprobante como clave,
// la revisión de cada minuto no duplica un trabajo que ya espera (ni uno programado con espera
// creciente), y el trabajo activo sí puede programar su siguiente paso.
// Usa una cola propia con nombre al azar: no choca con un worker encendido con `pnpm dev`.
import { leerUrlBaseDatos } from "@aspire/db";
import { PgBoss } from "pg-boss";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COLAS_FACTURACION } from "./facturacion";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const cola = `prueba_emitir_${randomBytes(4).toString("hex")}`;
let boss: PgBoss;

beforeAll(async () => {
  boss = new PgBoss({
    connectionString: leerUrlBaseDatos(),
    schema: "pgboss",
    createSchema: false,
    supervise: false,
    schedule: false,
  });
  await boss.start();
  await boss.createQueue(cola, COLAS_FACTURACION.emitir.options);
});

afterAll(async () => {
  await boss.deleteQueue(cola);
  await boss.stop({ graceful: false });
});

const enviar = (id: string, startAfter?: number) =>
  boss.send(
    cola,
    { comprobanteId: id },
    { singletonKey: id, ...(startAfter ? { startAfter } : {}) },
  );

describe("cola emitir_comprobante (stately por comprobante)", () => {
  it("un segundo envío del mismo comprobante en cola no crea otro trabajo", async () => {
    const id = randomUUID();
    expect(await enviar(id)).not.toBeNull();
    expect(await enviar(id)).toBeNull();
  });

  it("tampoco si el que espera está programado para más tarde", async () => {
    const id = randomUUID();
    expect(await enviar(id, 1800)).not.toBeNull();
    expect(await enviar(id)).toBeNull();
  });

  it("comprobantes distintos no se estorban", async () => {
    expect(await enviar(randomUUID())).not.toBeNull();
    expect(await enviar(randomUUID())).not.toBeNull();
  });

  it("el trabajo activo puede programar su siguiente paso", async () => {
    const id = randomUUID();
    await enviar(id);
    // Toma los trabajos hasta encontrar el de este comprobante (las pruebas anteriores dejaron otros).
    let activo = null;
    for (let i = 0; i < 10 && !activo; i++) {
      const tomados = await boss.fetch<{ comprobanteId: string }>(cola, { batchSize: 10 });
      activo = tomados.find((j) => j.data.comprobanteId === id) ?? null;
      if (tomados.length === 0) break;
    }
    expect(activo).not.toBeNull();
    expect(await enviar(id, 30)).not.toBeNull();
    // Y con ese paso ya en cola, la revisión periódica no agrega otro.
    expect(await enviar(id)).toBeNull();
  });
});
