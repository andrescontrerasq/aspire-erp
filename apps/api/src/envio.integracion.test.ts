// POST /v1/envio/cotizacion de punta a punta contra PostgreSQL, con el rol aspire_api y un token
// real (docs/modulos/envios.md, sección 7). La zona se crea antes, con el rol de la app.
// Se corren con `pnpm test:integracion`.
import {
  agregarDestinosEnvio,
  crearTokenServicio,
  crearZonaEnvio,
  desactivarTokenServicio,
  obtenerActor,
  prepararUsuarioDePrueba,
  quitarDestinoEnvio,
} from "@aspire/core";
import { cerrarDb, leerUrlApi } from "@aspire/db";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearApp } from "./app";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

// Destinos que el tarifario de demo no usa: Punta Hermosa entra en la zona de la prueba; Ucayali
// se suelta para que quede sin cobertura.
const PUNTA_HERMOSA = "150126";
const UCAYALI = "25";
const nombreToken = `tienda-envio-${randomBytes(4).toString("hex")}`;
const urlApp = process.env.DATABASE_URL;
let token = "";

beforeAll(async () => {
  const id = await prepararUsuarioDePrueba({
    nombre: "IT envío API admin",
    usuario: "it.envio_api.admin",
    rol: "admin",
    locales: [],
    localesPorCodigo: [],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const admin = await obtenerActor(id);
  if (!admin) throw new Error("No se creó el admin de prueba.");
  for (const codigo of [PUNTA_HERMOSA, UCAYALI]) await quitarDestinoEnvio(admin, codigo);
  const zona = await crearZonaEnvio(admin, {
    nombre: `IT API ${randomBytes(3).toString("hex")}`,
    tipo: "lima_callao",
    tarifa: "14.90",
    envioGratisDesde: "250.00",
    diasMin: 2,
    diasMax: 2,
  });
  await agregarDestinosEnvio(admin, zona.id, [PUNTA_HERMOSA]);
  token = (await crearTokenServicio({ nombre: nombreToken })).token;
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
});

afterAll(async () => {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
});

const app = crearApp();

function cotizar(cuerpo: unknown) {
  return app.request("/v1/envio/cotizacion", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(cuerpo),
  });
}

describe("con el rol aspire_api y un token real", () => {
  it("cotiza con la tarifa de la zona y la da gratis desde el monto", async () => {
    const r = await cotizar({
      entrega: "despacho",
      ubigeo: PUNTA_HERMOSA,
      total_productos: "80.00",
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      envio: "14.90",
      motivo: "tarifa",
      plazo: { dias_min: 2, dias_max: 2, texto: "2 días hábiles" },
    });
    const gratis = await cotizar({
      entrega: "despacho",
      ubigeo: PUNTA_HERMOSA,
      total_productos: "250.00",
    });
    expect(await gratis.json()).toMatchObject({ envio: "0.00", motivo: "monto" });
  });

  it("un departamento sin zona es 422 envio_sin_cobertura", async () => {
    const r = await cotizar({ entrega: "despacho", ubigeo: "250101", total_productos: "80.00" });
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({
      error: "envio_sin_cobertura",
      mensaje: "Por ahora no hacemos envíos a Ucayali",
    });
  });

  it("el recojo no cuesta ni tiene plazo", async () => {
    const r = await cotizar({ entrega: "recojo", total_productos: "80.00" });
    expect(await r.json()).toEqual({ envio: "0.00", motivo: "recojo", plazo: null });
  });
});
