import { esquemaEvento } from "@aspire/contratos";
import { ErrorDeNegocio } from "@aspire/core";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it, vi } from "vitest";
import { crearApp, LIMITES, type Dependencias } from "./app";

const TOKEN = "asp_token_de_prueba";
const SKU = "00000000-0000-4000-8000-0000000000a1";
const FOTO = "00000000-0000-4000-8000-0000000000f1";
const HASH = "c".repeat(64);
const RECONC = "00000000-0000-4000-8000-0000000000c1";
const BYTES_FOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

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
    cotizarEnvio: vi.fn(() =>
      Promise.resolve({
        bruto: "10.00",
        descuento: "0.00",
        costo: "10.00",
        motivo: "tarifa" as const,
        zona: { id: "z-1", nombre: "Lima centro" },
        plazo: { diasMin: 1, diasMax: 2, texto: "1 a 2 días hábiles" },
        cuponAplicado: false,
      }),
    ),
    paginaInstantanea: vi.fn(() => Promise.resolve({ items: [], siguiente: null })),
    fotoParaTienda: vi.fn((id: string) =>
      Promise.resolve(id === FOTO ? { bytes: BYTES_FOTO, hash: HASH } : null),
    ),
    registrarReconciliacion: vi.fn(() =>
      Promise.resolve({ id: RECONC, estado: "registrado" as const }),
    ),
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

  it("PW-45: un error de la base se registra con su código y tabla, sin el DNI ni el teléfono", async () => {
    const causa = Object.assign(new Error("duplicate key value violates unique constraint"), {
      severity: "ERROR",
      code: "23505",
      table_name: "pedido_web",
      detail: "Key (numero_documento)=(45678912) already exists.",
    });
    const { app, registros } = dependencias({
      consultarDisponibilidad: () =>
        Promise.reject(
          new DrizzleQueryError(
            "insert into erp.pedido_web values ($1, $2)",
            ["45678912", "987654321"],
            causa,
          ),
        ),
    });
    expect((await disponibilidad(app)).status).toBe(500);
    const texto = registros.join("\n");
    expect(texto).toContain("23505");
    expect(texto).toContain("pedido_web");
    expect(texto).not.toContain("45678912");
    expect(texto).not.toContain("987654321");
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

describe("GET /v1/fotos/{id} (catalogo.md 13.7; caso 28)", () => {
  const conToken = { authorization: `Bearer ${TOKEN}` };

  it("sin token es 401 y no llama al servicio", async () => {
    const { app, dep } = dependencias();
    expect((await app.request(`/v1/fotos/${FOTO}`)).status).toBe(401);
    expect(dep.fotoParaTienda).not.toHaveBeenCalled();
  });

  it("un id que no es UUID es 400 solicitud_invalida", async () => {
    const { app, dep } = dependencias();
    for (const id of ["abc", "1;drop", "..%2F..%2Fetc"]) {
      const r = await app.request(`/v1/fotos/${id}`, { headers: conToken });
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({ error: "solicitud_invalida" });
    }
    expect(dep.fotoParaTienda).not.toHaveBeenCalled();
  });

  it("una foto servible responde los bytes como image/jpeg, con ETag y caché inmutable", async () => {
    const { app } = dependencias();
    const r = await app.request(`/v1/fotos/${FOTO}`, { headers: conToken });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/jpeg");
    expect(r.headers.get("etag")).toBe(`"${HASH}"`);
    expect(r.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(BYTES_FOTO);
  });

  it("con el mismo ETag responde 304 sin cuerpo", async () => {
    const { app } = dependencias();
    const r = await app.request(`/v1/fotos/${FOTO}`, {
      headers: { ...conToken, "if-none-match": `"${HASH}"` },
    });
    expect(r.status).toBe(304);
    expect(await r.text()).toBe("");
  });

  it("lo que el servicio no sirve es 404 no_encontrado, sin caché", async () => {
    const { app } = dependencias();
    const r = await app.request("/v1/fotos/00000000-0000-4000-8000-000000000000", {
      headers: conToken,
    });
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({ error: "no_encontrado" });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("la descarga 121 del minuto es 429, y no gasta el límite de otra ruta", async () => {
    const { app } = dependencias();
    expect(LIMITES.porMinuto.fotos).toBe(120);
    for (let i = 0; i < 120; i++) {
      expect((await app.request(`/v1/fotos/${FOTO}`, { headers: conToken })).status).toBe(200);
    }
    const r = await app.request(`/v1/fotos/${FOTO}`, { headers: conToken });
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBeTruthy();
    expect((await disponibilidad(app)).status).toBe(200);
  });
});

describe("POST /v1/reconciliacion (sección 8.1)", () => {
  const informe = {
    fecha: "2026-12-09",
    corrio_en: "2026-12-09T08:00:00.000Z",
    diferencias: { producto: 1, precio: 2, disponibilidad: 0, tarifa_envio: 0 },
  };
  const enviar = (app: ReturnType<typeof dependencias>["app"], cuerpo: unknown, extra = {}) =>
    app.request("/v1/reconciliacion", {
      method: "POST",
      headers: { ...cabeceras, ...extra },
      body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
    });

  it("guarda el informe con el token que lo mandó y responde 201", async () => {
    const { app, dep } = dependencias();
    const r = await enviar(app, informe);
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ id: RECONC, estado: "registrado" });
    expect(dep.registrarReconciliacion).toHaveBeenCalledWith("tok-1", {
      fecha: "2026-12-09",
      corrioEn: new Date("2026-12-09T08:00:00.000Z"),
      diferencias: informe.diferencias,
    });
  });

  it("un reintento de la misma corrida responde 200 ya_registrado", async () => {
    const { app } = dependencias({
      registrarReconciliacion: vi.fn(() =>
        Promise.resolve({ id: RECONC, estado: "ya_registrado" as const }),
      ),
    });
    const r = await enviar(app, informe);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: RECONC, estado: "ya_registrado" });
  });

  it("caso 6: sin token o con token falso, 401 y no se guarda nada", async () => {
    const { app, dep } = dependencias();
    expect((await enviar(app, informe, { authorization: "Bearer otro" })).status).toBe(401);
    const sinToken = await app.request("/v1/reconciliacion", {
      method: "POST",
      body: JSON.stringify(informe),
    });
    expect(sinToken.status).toBe(401);
    expect(dep.registrarReconciliacion).not.toHaveBeenCalled();
  });

  it("un cuerpo fuera del contrato (campo de más, conteo negativo, no JSON) es 422", async () => {
    const { app, dep } = dependencias();
    for (const cuerpo of [
      { ...informe, correo: "a@b.com" },
      { ...informe, diferencias: { ...informe.diferencias, precio: -1 } },
      "{no es json",
    ]) {
      const r = await enviar(app, cuerpo);
      expect(r.status).toBe(422);
      expect(await r.json()).toMatchObject({ error: "solicitud_invalida" });
    }
    expect(dep.registrarReconciliacion).not.toHaveBeenCalled();
  });

  it("la fecha futura (regla de core) es 422 y la misma corrida con otros conteos, 409", async () => {
    const futura = dependencias({
      registrarReconciliacion: vi.fn(() =>
        Promise.reject(new ErrorDeNegocio("RECONCILIACION_INVALIDA", "Fecha futura.")),
      ),
    });
    const r1 = await enviar(futura.app, informe);
    expect(r1.status).toBe(422);
    expect(await r1.json()).toEqual({ error: "solicitud_invalida", mensaje: "Fecha futura." });

    const otra = dependencias({
      registrarReconciliacion: vi.fn(() =>
        Promise.reject(new ErrorDeNegocio("CLAVE_REUTILIZADA", "Otros conteos.")),
      ),
    });
    const r2 = await enviar(otra.app, informe);
    expect(r2.status).toBe(409);
    expect(await r2.json()).toMatchObject({ error: "clave_reutilizada" });
  });

  it("limita a 10 por minuto por token", async () => {
    const { app } = dependencias();
    for (let i = 0; i < LIMITES.porMinuto.reconciliacion; i++) {
      expect((await enviar(app, informe)).status).toBe(201);
    }
    expect((await enviar(app, informe)).status).toBe(429);
  });
});

describe("POST /v1/envio/cotizacion", () => {
  function cotizar(app: ReturnType<typeof dependencias>["app"], cuerpo: unknown) {
    return app.request("/v1/envio/cotizacion", {
      method: "POST",
      headers: cabeceras,
      body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
    });
  }
  const despacho = { entrega: "despacho", ubigeo: "150122", total_productos: "120.00" };

  it("responde envío, motivo y plazo, sin la zona ni la tarifa sin descuento", async () => {
    const { app, dep } = dependencias();
    const r = await cotizar(app, despacho);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      envio: "10.00",
      motivo: "tarifa",
      plazo: { dias_min: 1, dias_max: 2, texto: "1 a 2 días hábiles" },
    });
    expect(dep.cotizarEnvio).toHaveBeenCalledWith({
      entrega: "despacho",
      ubigeo: "150122",
      totalProductos: "120.00",
    });
  });

  it("un cuerpo fuera del contrato es 422 sin llamar a core", async () => {
    const { app, dep } = dependencias();
    for (const cuerpo of [
      "{no es json",
      { ...despacho, ubigeo: "1501" },
      { ...despacho, total_productos: "120" },
      { ...despacho, cupon: "GRATIS" },
    ]) {
      const r = await cotizar(app, cuerpo);
      expect(r.status).toBe(422);
      expect(await r.json()).toMatchObject({ error: "solicitud_invalida" });
    }
    expect(dep.cotizarEnvio).not.toHaveBeenCalled();
  });

  it("sin cobertura es 422 envio_sin_cobertura; un ubigeo que no existe, solicitud_invalida", async () => {
    const sinCobertura = dependencias({
      cotizarEnvio: () =>
        Promise.reject(
          new ErrorDeNegocio("ENVIO_SIN_COBERTURA", "Por ahora no hacemos envíos a Loreto"),
        ),
    });
    const r = await cotizar(sinCobertura.app, despacho);
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({
      error: "envio_sin_cobertura",
      mensaje: "Por ahora no hacemos envíos a Loreto",
    });
    const invalido = dependencias({
      cotizarEnvio: () =>
        Promise.reject(new ErrorDeNegocio("ENVIO_DESTINO_INVALIDO", "Revisa el distrito")),
    });
    expect((await cotizar(invalido.app, despacho)).status).toBe(422);
  });

  it("tiene su propio límite por minuto", async () => {
    const { app } = dependencias();
    for (let i = 0; i < LIMITES.porMinuto.envio; i++) {
      expect((await cotizar(app, despacho)).status).toBe(200);
    }
    expect((await cotizar(app, despacho)).status).toBe(429);
  });
});
