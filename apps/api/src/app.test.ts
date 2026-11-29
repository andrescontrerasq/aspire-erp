import { esquemaEvento } from "@aspire/contratos";
import { ErrorDeNegocio } from "@aspire/core";
import { describe, expect, it, vi } from "vitest";
import { crearApp, LIMITES, type Dependencias } from "./app";

const TOKEN = "asp_token_de_prueba";
const SKU = "00000000-0000-4000-8000-0000000000a1";

function dependencias(extra: Partial<Dependencias> = {}) {
  const registros: string[] = [];
  const dep: Dependencias = {
    autenticar: vi.fn((t: string) =>
      Promise.resolve(t === TOKEN ? { id: "tok-1", nombre: "tienda" } : null),
    ),
    consultarDisponibilidad: vi.fn(() =>
      Promise.resolve({
        lineas: [{ skuId: SKU, precio: "59.90", nivel: "disponible" as const }],
        cabeEnUnAlmacen: true,
      }),
    ),
    paginaInstantanea: vi.fn(() => Promise.resolve({ items: [], siguiente: null })),
    ping: () => Promise.resolve(),
    ahoraMs: () => 1_000,
    registrar: (l) => registros.push(l),
    ...extra,
  };
  return { app: crearApp(dep), dep, registros };
}

const cabeceras = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
const cuerpoValido = JSON.stringify({ lineas: [{ sku_id: SKU, cantidad: 2 }] });

function disponibilidad(app: ReturnType<typeof dependencias>["app"], cuerpo = cuerpoValido) {
  return app.request("/v1/disponibilidad", { method: "POST", headers: cabeceras, body: cuerpo });
}

describe("autenticación", () => {
  it("sin token, con token falso o con otro esquema responde 401 sin llamar al servicio", async () => {
    const { app, dep } = dependencias();
    for (const authorization of [undefined, "Bearer otro", "Basic abc", "Bearer"]) {
      const r = await app.request("/v1/disponibilidad", {
        method: "POST",
        headers: authorization ? { authorization } : {},
        body: cuerpoValido,
      });
      expect(r.status).toBe(401);
      expect(await r.json()).toMatchObject({ error: "no_autorizado" });
    }
    expect(dep.consultarDisponibilidad).not.toHaveBeenCalled();
  });

  it("la instantánea también exige token", async () => {
    const { app } = dependencias();
    expect((await app.request("/v1/catalogo/instantanea")).status).toBe(401);
  });

  it("/salud no pide token y dice si la base responde", async () => {
    expect((await dependencias().app.request("/salud")).status).toBe(200);
    const caida = dependencias({ ping: () => Promise.reject(new Error("x")) });
    expect((await caida.app.request("/salud")).status).toBe(503);
  });
});

describe("POST /v1/disponibilidad", () => {
  it("responde con el formato del contrato y las cabeceras seguras", async () => {
    const { app, dep } = dependencias();
    const r = await disponibilidad(app);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      lineas: [{ sku_id: SKU, precio: "59.90", nivel: "disponible" }],
      cabe_en_un_almacen: true,
    });
    expect(dep.consultarDisponibilidad).toHaveBeenCalledWith([{ skuId: SKU, cantidad: 2 }]);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("x-request-id")).toBeTruthy();
  });

  it("rechaza JSON roto, campos de más, cantidad 0 y más de 50 líneas con 422", async () => {
    const { app } = dependencias();
    const lineas51 = Array.from({ length: 51 }, () => ({ sku_id: SKU, cantidad: 1 }));
    for (const cuerpo of [
      "{no es json",
      JSON.stringify({ lineas: [{ sku_id: SKU, cantidad: 2 }], extra: 1 }),
      JSON.stringify({ lineas: [{ sku_id: SKU, cantidad: 0 }] }),
      JSON.stringify({ lineas: lineas51 }),
      JSON.stringify({ lineas: [] }),
    ]) {
      const r = await disponibilidad(app, cuerpo);
      expect(r.status).toBe(422);
      expect(await r.json()).toMatchObject({ error: "solicitud_invalida" });
    }
  });

  it("un SKU que no se vende por la web es 422 sku_no_disponible", async () => {
    const { app } = dependencias({
      consultarDisponibilidad: () =>
        Promise.reject(
          new ErrorDeNegocio("SKU_NO_DISPONIBLE", "Este producto no se vende por la web."),
        ),
    });
    const r = await disponibilidad(app);
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({
      error: "sku_no_disponible",
      mensaje: "Este producto no se vende por la web.",
    });
  });

  it("un cuerpo de más de 16 KB es 413", async () => {
    const { app, dep } = dependencias();
    const grande = JSON.stringify({ relleno: "x".repeat(LIMITES.cuerpoMaximoBytes) });
    const r = await app.request("/v1/disponibilidad", {
      method: "POST",
      headers: { ...cabeceras, "content-length": String(grande.length) },
      body: grande,
    });
    expect(r.status).toBe(413);
    expect(await r.json()).toMatchObject({ error: "cuerpo_muy_grande" });
    expect(dep.consultarDisponibilidad).not.toHaveBeenCalled();
  });

  it("la solicitud 61 del minuto es 429 con Retry-After, y no cuenta de otra ruta", async () => {
    const { app } = dependencias();
    for (let i = 0; i < LIMITES.porMinuto.disponibilidad; i++) {
      expect((await disponibilidad(app)).status).toBe(200);
    }
    const r = await disponibilidad(app);
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBeTruthy();
    expect(await r.json()).toMatchObject({ error: "limite_excedido" });
    const otra = await app.request("/v1/catalogo/instantanea", { headers: cabeceras });
    expect(otra.status).toBe(200);
  });

  it("un error inesperado es 500 sin detalle y no escribe el mensaje en el registro", async () => {
    const { app, registros } = dependencias({
      consultarDisponibilidad: () => Promise.reject(new Error("clave secreta 12345678")),
    });
    const r = await disponibilidad(app);
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({
      error: "error_interno",
      mensaje: "No se pudo procesar la solicitud.",
    });
    expect(registros.join("\n")).not.toContain("12345678");
  });
});

describe("GET /v1/catalogo/instantanea", () => {
  it("pasa el cursor y el límite, y responde con el contrato", async () => {
    const evento = esquemaEvento.parse({
      id: "00000000-0000-4000-8000-0000000000e1",
      tipo: "precio",
      entidad_id: SKU,
      version: "10",
      ocurrido_en: "2026-11-29T15:00:00.000Z",
      esquema: 1,
      datos: { precio: "59.90", precio_anterior: null },
    });
    const { app, dep } = dependencias({
      paginaInstantanea: vi.fn(() => Promise.resolve({ items: [evento], siguiente: "10" })),
    });
    const r = await app.request("/v1/catalogo/instantanea?cursor=5&limite=50", {
      headers: cabeceras,
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ items: [evento], siguiente: "10" });
    expect(dep.paginaInstantanea).toHaveBeenCalledWith({ cursor: "5", limite: 50 });
  });

  it("rechaza un cursor que no es un entero, un límite fuera de rango y parámetros de más", async () => {
    const { app } = dependencias();
    for (const q of ["cursor=abc", "cursor=1;drop", "limite=0", "limite=501", "otro=1"]) {
      const r = await app.request(`/v1/catalogo/instantanea?${q}`, { headers: cabeceras });
      expect(r.status).toBe(422);
    }
  });
});

describe("registro y rutas", () => {
  it("el registro lleva método, ruta, estado e id del token, nunca el token ni el cuerpo", async () => {
    const { app, registros } = dependencias();
    await disponibilidad(app);
    const texto = registros.join("\n");
    expect(texto).toContain("/v1/disponibilidad");
    expect(texto).toContain("tok-1");
    expect(texto).not.toContain(TOKEN);
    expect(texto).not.toContain(SKU);
  });

  it("una ruta que no existe es 404 con el formato de error", async () => {
    const r = await dependencias().app.request("/nada");
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({ error: "no_encontrado" });
  });
});
