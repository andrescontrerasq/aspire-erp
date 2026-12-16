// Puntos por HTTP contra PostgreSQL, con el rol aspire_api y un token real (docs/modulos/puntos.md,
// sección 10: PT-42, PT-43 y PT-44). La ficha y el vínculo de «Mis compras» se preparan con el rol
// de la app y el dueño de la base; el canje y el pago con el canje se prueban en core
// (`puntos-web.integracion.test.ts`). Se corren con `pnpm test:integracion`.
import {
  crearTokenServicio,
  desactivarTokenServicio,
  prepararUsuarioDePrueba,
  TERMINOS_PUNTOS,
} from "@aspire/core";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { cliente, puntosCuenta } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearApp, dependenciasReales } from "./app";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const urlApp = process.env.DATABASE_URL;
const nombreToken = `tienda-puntos-${randomBytes(4).toString("hex")}`;
const registros: string[] = [];
const app = crearApp({ ...dependenciasReales, registrar: (l) => registros.push(l) });
let token = "";
let adminId = "";

async function como(url: string | undefined): Promise<void> {
  await cerrarDb();
  process.env.DATABASE_URL = url;
}

/** Una ficha con DNI y correo, vinculada a una cuenta web nueva (con el dueño de la base). */
async function fichaVinculada(): Promise<{ id: string; cuentaWeb: string }> {
  await como(urlApp);
  const dni = String(randomInt(10_000_000, 99_999_999));
  const [fila] = await obtenerDb()
    .insert(cliente)
    .values({
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: `IT Puntos API ${dni}`,
      email: `api${dni}@example.com`,
      canalOrigen: "erp",
      createdBy: adminId,
    })
    .returning({ id: cliente.id });
  if (!fila) throw new Error("No se creó la ficha.");
  const cuentaWeb = randomUUID();
  await como(process.env.MIGRATION_DATABASE_URL);
  await obtenerDb().execute(sql`insert into erp.cliente_vinculo_web (cliente_id, cliente_web_id)
    values (${fila.id}::uuid, ${cuentaWeb}::uuid)`);
  await como(leerUrlApi());
  return { id: fila.id, cuentaWeb };
}

const cabeceras = () => ({
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
});

beforeAll(async () => {
  adminId = await prepararUsuarioDePrueba({
    nombre: "IT puntos API admin",
    usuario: "it.puntos_api.admin",
    rol: "admin",
    locales: [],
    localesPorCodigo: [],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  token = (await crearTokenServicio({ nombre: nombreToken })).token;
  await como(leerUrlApi());
});

afterAll(async () => {
  await como(urlApp);
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
});

describe("puntos por HTTP con el rol aspire_api", () => {
  it("PT-42: una cuenta sin vínculo responde 404", async () => {
    const r = await app.request(`/v1/clientes/${randomUUID()}/puntos`, { headers: cabeceras() });
    expect(r.status).toBe(404);
  });

  it("PT-44: la cuenta vinculada se inscribe por la web y ve su saldo", async () => {
    const f = await fichaVinculada();
    const antes = await app.request(`/v1/clientes/${f.cuentaWeb}/puntos`, {
      headers: cabeceras(),
    });
    expect(antes.status).toBe(200);
    expect(await antes.json()).toMatchObject({ inscrito: "no", disponible: 0 });

    const sin = await app.request(`/v1/clientes/${f.cuentaWeb}/puntos/inscripcion`, {
      method: "POST",
      headers: cabeceras(),
      body: JSON.stringify({ acepta_terminos: false, terminos_version: TERMINOS_PUNTOS.version }),
    });
    expect(sin.status).toBe(422);
    expect(((await sin.json()) as { error: string }).error).toBe("puntos_terminos");

    const con = await app.request(`/v1/clientes/${f.cuentaWeb}/puntos/inscripcion`, {
      method: "POST",
      headers: cabeceras(),
      body: JSON.stringify({ acepta_terminos: true, terminos_version: TERMINOS_PUNTOS.version }),
    });
    expect(con.status).toBe(200);
    expect(await con.json()).toEqual({ inscrito: true });

    const despues = await app.request(`/v1/clientes/${f.cuentaWeb}/puntos`, {
      headers: cabeceras(),
    });
    expect(await despues.json()).toMatchObject({
      inscrito: "si",
      disponible: 0,
      por_liberar: 0,
      valor_disponible: "0.00",
      terminos: { version: TERMINOS_PUNTOS.version },
    });

    await como(urlApp);
    const [cuenta] = await obtenerDb()
      .select({ canal: puntosCuenta.canal })
      .from(puntosCuenta)
      .where(eq(puntosCuenta.clienteId, f.id));
    expect(cuenta?.canal).toBe("web");
    await como(leerUrlApi());
  });

  it("un pedido que no existe o es de otra cuenta responde 404 al pedir el canje", async () => {
    const f = await fichaVinculada();
    const r = await app.request("/v1/pedidos/PW-999999/puntos", {
      method: "POST",
      headers: cabeceras(),
      body: JSON.stringify({ cliente_web_id: f.cuentaWeb, puntos: 250 }),
    });
    expect(r.status).toBe(404);
  });
});
