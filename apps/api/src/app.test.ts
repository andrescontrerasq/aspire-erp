import { esquemaEvento } from "@aspire/contratos";
import { ErrorDeNegocio } from "@aspire/core";
import { crearSimulador, LLAVES_SIMULADOR } from "@aspire/pasarela/simulador";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { crearApp, LIMITES, type Dependencias } from "./app";

const TOKEN = "asp_token_de_prueba";
const SKU = "00000000-0000-4000-8000-0000000000a1";
const LOCAL = "00000000-0000-4000-8000-0000000000a9";
const TIENDA = {
  id: LOCAL,
  nombre: "Tienda 1",
  direccion: "Av. Prueba 123",
  ubigeo: "150122",
  horario: "Lun a sáb de 10:00 a 20:00",
};
const FOTO = "00000000-0000-4000-8000-0000000000f1";
const HASH = "c".repeat(64);
const RECONC = "00000000-0000-4000-8000-0000000000c1";
const BYTES_FOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

const CLAVE = "00000000-0000-4000-8000-0000000000b1";
const CREADO = {
  estado: 201 as const,
  cuerpo: {
    pedido_id: "PW-000001",
    vence_en: "2026-12-12T15:30:00.000Z",
    lineas: [
      {
        sku_id: SKU,
        cantidad: 1,
        precio_unitario: "89.90",
        descuento: "0.00",
        total: "89.90",
        participa_cupon: false,
      },
    ],
    descuento: "0.00",
    envio: "10.00",
    motivo_envio: "tarifa" as const,
    cupon_aplicado: false,
    total: "99.90",
  },
};
const PEDIDO = {
  pedido_tienda_id: "00000000-0000-4000-8000-0000000000d1",
  lineas: [{ sku_id: SKU, cantidad: 1, precio_unitario_esperado: "89.90" }],
  cliente: {
    tipo_documento: "dni",
    numero_documento: "45678912",
    nombre: "Lucía Prueba",
    correo: "lucia@example.com",
    telefono: "987654321",
    cliente_web_id: "00000000-0000-4000-8000-0000000000e9",
    consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
  },
  comprobante: { tipo: "boleta" },
  entrega: { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
  costo_envio_esperado: "10.00",
  total_esperado: "99.90",
};

function dependencias(extra: Partial<Dependencias> = {}) {
  const registros: string[] = [];
  const sim = crearSimulador();
  const dep: Dependencias = {
    autenticar: vi.fn((t: string) =>
      Promise.resolve(t === TOKEN ? { id: "tok-1", nombre: "tienda" } : null),
    ),
    consultarDisponibilidad: vi.fn(() =>
      Promise.resolve({
        lineas: [{ skuId: SKU, precio: "59.90", nivel: "disponible" as const }],
        cabeEnUnAlmacen: true,
        recojo: [{ localId: LOCAL, disponible: true }],
      }),
    ),
    localesDeRecojo: vi.fn(() => Promise.resolve([TIENDA])),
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
    crearPedido: vi.fn(() => Promise.resolve(CREADO)),
    cancelarPedido: vi.fn((numero: string) =>
      Promise.resolve({ pedidoId: numero, estado: "cancelado" as const }),
    ),
    pasarela: () => sim.pasarela,
    pedidoParaPago: vi.fn((numero: string) =>
      Promise.resolve({
        tipo: "pedir" as const,
        numero,
        total: "289.80",
        correo: "lucia@example.com",
      }),
    ),
    registrarAviso: vi.fn(() => Promise.resolve({ tipo: "registrado" as const, id: "cobro-1" })),
    estadoPedido: vi.fn((numero: string) =>
      Promise.resolve({
        numero,
        estado: "esperando_pago" as const,
        comprobante: null,
        despacho: null,
        pago: null,
      }),
    ),
    pedirCodigo: vi.fn(() => Promise.resolve({ tipo: "enviado" as const, correo: "a**@x.pe" })),
    confirmarCodigo: vi.fn(() => Promise.resolve("vinculado" as const)),
    compras: vi.fn(() => Promise.resolve({ compras: [], siguiente: null })),
    desvincular: vi.fn(() => Promise.resolve(true)),
    puntos: vi.fn(() =>
      Promise.resolve({
        inscrito: "si" as const,
        disponible: 300,
        porLiberar: 95,
        valorDisponible: "6.00",
        minimo: 100,
        multiplo: 5,
        valorPunto: "0.02",
        topePorcentaje: 30,
        terminos: { version: "borrador-2026-12-15", parrafos: ["Ganas 1 punto por sol."] },
      }),
    ),
    inscribirPuntos: vi.fn(() => Promise.resolve({ inscrito: true as const })),
    pedirCanje: vi.fn(() => Promise.resolve({ correo: "a**@x.pe", puntos: 250, monto: "5.00" })),
    confirmarCanje: vi.fn(() =>
      Promise.resolve({ puntos: 250, monto: "5.00", totalAPagar: "105.00" }),
    ),
    quitarCanje: vi.fn(() => Promise.resolve({ quitado: true as const })),
    ping: () => Promise.resolve(),
    ahoraMs: () => 1_000,
    registrar: (l) => registros.push(l),
    ...extra,
  };
  return { app: crearApp(dep), dep, registros, sim };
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
      recojo: [{ local_id: LOCAL, disponible: true }],
    });
    expect(dep.consultarDisponibilidad).toHaveBeenCalledWith([{ skuId: SKU, cantidad: 2 }], {});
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

describe("GET /v1/locales (recojo-tienda.md)", () => {
  const pedir = (app: ReturnType<typeof dependencias>["app"], token = TOKEN) =>
    app.request("/v1/locales", { headers: { authorization: `Bearer ${token}` } });

  it("responde con el contrato y sin caché", async () => {
    const r = await pedir(dependencias().app);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ locales: [TIENDA] });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("RC-03: sin tiendas activas es 200 con la lista vacía", async () => {
    const r = await pedir(dependencias({ localesDeRecojo: () => Promise.resolve([]) }).app);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ locales: [] });
  });

  it("RC-06: sin token válido es 401 y no lee nada", async () => {
    const { app, dep } = dependencias();
    expect((await app.request("/v1/locales")).status).toBe(401);
    expect((await pedir(app, "asp_otro")).status).toBe(401);
    expect(dep.localesDeRecojo).not.toHaveBeenCalled();
  });

  it("RC-07: la undécima consulta del minuto es 429", async () => {
    const { app } = dependencias();
    for (let i = 0; i < 10; i++) expect((await pedir(app)).status).toBe(200);
    expect((await pedir(app)).status).toBe(429);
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

describe("POST /v1/pedidos (pedido-web.md, reglas 1 y 8)", () => {
  const pedir = (
    app: ReturnType<typeof dependencias>["app"],
    clave: string | null = CLAVE,
    cuerpo: unknown = PEDIDO,
  ) =>
    app.request("/v1/pedidos", {
      method: "POST",
      headers: clave ? { ...cabeceras, "idempotency-key": clave } : cabeceras,
      body: JSON.stringify(cuerpo),
    });

  it("201 con el contrato; pasa el token, la clave y el cuerpo a core", async () => {
    const { app, dep } = dependencias();
    const r = await pedir(app);
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual(CREADO.cuerpo);
    expect(dep.crearPedido).toHaveBeenCalledWith(
      "tok-1",
      CLAVE,
      expect.objectContaining({ pedido_tienda_id: PEDIDO.pedido_tienda_id }),
    );
  });

  it("sin Idempotency-Key o con una que no es UUID: 422 y no llama a core", async () => {
    const { app, dep } = dependencias();
    for (const clave of [null, "no-es-uuid"]) {
      const r = await pedir(app, clave);
      expect(r.status).toBe(422);
      expect(await r.json()).toMatchObject({ error: "solicitud_invalida" });
    }
    expect(dep.crearPedido).not.toHaveBeenCalled();
  });

  it("cuerpo inválido (11 unidades de un SKU): 422 y no llama a core", async () => {
    const { app, dep } = dependencias();
    const r = await pedir(app, CLAVE, {
      ...PEDIDO,
      lineas: [{ sku_id: SKU, cantidad: 11, precio_unitario_esperado: "89.90" }],
    });
    expect(r.status).toBe(422);
    expect(dep.crearPedido).not.toHaveBeenCalled();
  });

  it("las respuestas de negocio de core salen con su estado y por el contrato", async () => {
    const { app } = dependencias({
      crearPedido: () =>
        Promise.resolve({
          estado: 409 as const,
          cuerpo: {
            error: "pedido_ya_existe" as const,
            mensaje: "Ese pedido ya existe.",
            detalle: { pedido_id: "PW-000001" },
          },
        }),
    });
    const r = await pedir(app);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({
      error: "pedido_ya_existe",
      mensaje: "Ese pedido ya existe.",
      detalle: { pedido_id: "PW-000001" },
    });
  });

  it("PW7: 20 pedidos por minuto por token; el 21 es 429", async () => {
    const { app } = dependencias();
    for (let i = 0; i < 20; i++) expect((await pedir(app)).status).toBe(201);
    const r = await pedir(app);
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBeTruthy();
  });

  it("PW-45: el registro no trae el DNI, el nombre ni el teléfono del cuerpo", async () => {
    const { app, registros } = dependencias();
    await pedir(app);
    const texto = registros.join("\n");
    expect(texto).not.toContain("45678912");
    expect(texto).not.toContain("987654321");
    expect(texto).not.toContain("Lucía");
  });
});

describe("POST /v1/pedidos/{id}/cancelar (regla 12)", () => {
  const cancelar = (app: ReturnType<typeof dependencias>["app"], id: string, cuerpo: unknown) =>
    app.request(`/v1/pedidos/${id}/cancelar`, {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify(cuerpo),
    });

  it("PW-40: 200 con el estado que devuelve core", async () => {
    const { app, dep } = dependencias();
    const r = await cancelar(app, "PW-000001", { motivo: "abandono" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ pedido_id: "PW-000001", estado: "cancelado" });
    expect(dep.cancelarPedido).toHaveBeenCalledWith("PW-000001", "abandono");
  });

  it("PW-42: un vencido responde vencido", async () => {
    const { app } = dependencias({
      cancelarPedido: () => Promise.resolve({ pedidoId: "PW-000002", estado: "vencido" as const }),
    });
    expect(await (await cancelar(app, "PW-000002", { motivo: "abandono" })).json()).toEqual({
      pedido_id: "PW-000002",
      estado: "vencido",
    });
  });

  it("PW-43: un pagado es 409 pedido_pagado", async () => {
    const { app } = dependencias({
      cancelarPedido: () =>
        Promise.reject(new ErrorDeNegocio("PEDIDO_PAGADO", "Este pedido ya se pagó.")),
    });
    const r = await cancelar(app, "PW-000003", { motivo: "pago_rechazado" });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: "pedido_pagado" });
  });

  it("PW-44: uno que no existe, o un id con otro formato, es 404", async () => {
    const { app, dep } = dependencias({
      cancelarPedido: vi.fn(() =>
        Promise.reject(new ErrorDeNegocio("PEDIDO_NO_EXISTE", "No existe.")),
      ),
    });
    expect((await cancelar(app, "PW-999999", { motivo: "abandono" })).status).toBe(404);
    const otro = await cancelar(app, "123", { motivo: "abandono" });
    expect(otro.status).toBe(404);
    expect(await otro.json()).toMatchObject({ error: "no_encontrado" });
    expect(dep.cancelarPedido).toHaveBeenCalledTimes(1);
  });

  it("un motivo que no existe es 422", async () => {
    const { app } = dependencias();
    expect((await cancelar(app, "PW-000001", { motivo: "otro" })).status).toBe(422);
  });
});

describe("POST /v1/disponibilidad con cupón (pedido-web.md 7.6)", () => {
  it("pasa el código y el documento a core y devuelve el descuento por línea y el del cupón", async () => {
    const { app, dep } = dependencias({
      consultarDisponibilidad: vi.fn(() =>
        Promise.resolve({
          lineas: [
            {
              skuId: SKU,
              precio: "199.90",
              nivel: "disponible" as const,
              descuento: "19.99",
              participaCupon: true,
            },
          ],
          cabeEnUnAlmacen: true,
          recojo: [{ localId: LOCAL, disponible: true }],
          cupon: { tipo: "descuento" as const, descuento: "19.99" },
        }),
      ),
    });
    const r = await disponibilidad(
      app,
      JSON.stringify({
        lineas: [{ sku_id: SKU, cantidad: 1 }],
        cupon: "VERANO10",
        documento: { tipo_documento: "dni", numero_documento: "45678912" },
      }),
    );
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      lineas: [
        {
          sku_id: SKU,
          precio: "199.90",
          nivel: "disponible",
          descuento: "19.99",
          participa_cupon: true,
        },
      ],
      cabe_en_un_almacen: true,
      recojo: [{ local_id: LOCAL, disponible: true }],
      cupon: { tipo: "descuento", descuento: "19.99" },
    });
    expect(dep.consultarDisponibilidad).toHaveBeenCalledWith([{ skuId: SKU, cantidad: 1 }], {
      cupon: { codigo: "VERANO10", documento: { tipo: "1", numero: "45678912" } },
    });
  });

  it("sin documento pasa documento null; sin cupón, nada", async () => {
    const { app, dep } = dependencias();
    await disponibilidad(
      app,
      JSON.stringify({ lineas: [{ sku_id: SKU, cantidad: 1 }], cupon: "VERANO10" }),
    );
    await disponibilidad(app);
    expect(dep.consultarDisponibilidad).toHaveBeenNthCalledWith(1, [{ skuId: SKU, cantidad: 1 }], {
      cupon: { codigo: "VERANO10", documento: null },
    });
    expect(dep.consultarDisponibilidad).toHaveBeenNthCalledWith(
      2,
      [{ skuId: SKU, cantidad: 2 }],
      {},
    );
  });

  it("un cupón que no vale es 422 cupon_invalido con el motivo", async () => {
    const { app } = dependencias({
      consultarDisponibilidad: () =>
        Promise.reject(new ErrorDeNegocio("CUPON_VENCIDO", "Este cupón ya venció")),
    });
    const r = await disponibilidad(
      app,
      JSON.stringify({ lineas: [{ sku_id: SKU, cantidad: 1 }], cupon: "VIEJO" }),
    );
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({
      error: "cupon_invalido",
      mensaje: "Este cupón ya venció",
      detalle: { motivo: "CUPON_VENCIDO" },
    });
  });

  it("el documento sin cupón es 422 solicitud_invalida", async () => {
    const { app, dep } = dependencias();
    const r = await disponibilidad(
      app,
      JSON.stringify({
        lineas: [{ sku_id: SKU, cantidad: 1 }],
        documento: { tipo_documento: "dni", numero_documento: "45678912" },
      }),
    );
    expect(r.status).toBe(422);
    expect(dep.consultarDisponibilidad).not.toHaveBeenCalled();
  });
});

// ── Pago del pedido web (docs/modulos/pago-web.md, secciones 3, 4 y 8) ─────────────────────────

describe("POST /v1/pedidos/{id}/pago (PG-01, PG-02)", () => {
  const pedirPago = (app: ReturnType<typeof dependencias>["app"], cuerpo?: string) =>
    app.request("/v1/pedidos/PW-000001/pago", {
      method: "POST",
      headers: cabeceras,
      ...(cuerpo === undefined ? {} : { body: cuerpo }),
    });

  it("PG-01: la pasarela recibe 28980 céntimos en PEN con la orden y solo el correo", async () => {
    const { app, sim } = dependencias();
    const r = await pedirPago(app);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      form_token: "sim-PW-000001-1",
      llave_publica: "simulador:llave-publica-de-prueba",
      monto: "289.80",
    });
    expect(sim.formularios).toEqual([
      {
        orden: "PW-000001",
        montoCentimos: 28980,
        moneda: "PEN",
        correo: "lucia@example.com",
        formToken: "sim-PW-000001-1",
      },
    ]);
  });

  it("PG-01: si la tienda manda un monto, se ignora", async () => {
    const { app, sim } = dependencias();
    const r = await pedirPago(app, JSON.stringify({ monto: "1.00", amount: 100 }));
    expect(r.status).toBe(200);
    expect(sim.formularios[0]?.montoCentimos).toBe(28980);
    expect(await r.json()).toMatchObject({ monto: "289.80" });
  });

  it.each(["pedido_vencido", "pedido_cancelado", "pedido_pagado", "pago_recibido"] as const)(
    "PG-02, RV-01 y RV-02: %s responde 409 y no pide formulario",
    async (error) => {
      const { app, sim } = dependencias({
        pedidoParaPago: vi.fn(() => Promise.resolve({ tipo: "rechazar" as const, error })),
      });
      const r = await pedirPago(app);
      expect(r.status).toBe(409);
      expect(await r.json()).toMatchObject({ error });
      expect(sim.formularios).toHaveLength(0);
    },
  );

  it("pasa la hora de la API a core (el vencimiento se evalúa con ella)", async () => {
    const { app, dep } = dependencias();
    await pedirPago(app);
    expect(dep.pedidoParaPago).toHaveBeenCalledWith("PW-000001", { ahora: new Date(1_000) });
  });

  it("un número con otro formato es 404 sin llamar a core; sin token, 401", async () => {
    const { app, dep } = dependencias();
    const r = await app.request("/v1/pedidos/PW-1/pago", { method: "POST", headers: cabeceras });
    expect(r.status).toBe(404);
    const sinToken = await app.request("/v1/pedidos/PW-000001/pago", { method: "POST" });
    expect(sinToken.status).toBe(401);
    expect(dep.pedidoParaPago).not.toHaveBeenCalled();
  });

  it("si la pasarela falla, 502 y el registro solo lleva el código del error", async () => {
    const { app, sim, registros } = dependencias();
    sim.fijarModo("error_5xx");
    const r = await pedirPago(app);
    expect(r.status).toBe(502);
    expect(registros.join("\n")).toContain('"codigo":"http"');
    expect(registros.join("\n")).not.toContain("lucia@example.com");
  });
});

describe("POST /v1/pedidos/{id}/pago/confirmar (respaldo del navegador)", () => {
  const confirmar = (app: ReturnType<typeof dependencias>["app"], cuerpo: unknown) =>
    app.request("/v1/pedidos/PW-000001/pago/confirmar", {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify(cuerpo),
    });

  it("verifica con la clave del navegador y registra el aviso: procesando", async () => {
    const { app, dep, sim } = dependencias();
    const campos = sim.avisoDe("PW-000001", {
      origen: "navegador",
      montoCentimos: 28980,
      transaccionId: "tx1",
    });
    const r = await confirmar(app, campos);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ estado: "procesando" });
    expect(dep.registrarAviso).toHaveBeenCalledWith(
      "simulador",
      expect.objectContaining({
        orden: "PW-000001",
        transaccionId: "tx1",
        montoCentimos: 28980,
        estado: "aprobado",
      }),
    );
  });

  it("PG-04: repetido (la IPN llegó antes) responde 200 igual; pagado si ya se confirmó", async () => {
    const { app, sim } = dependencias({
      registrarAviso: vi.fn(() => Promise.resolve({ tipo: "repetido" as const })),
      estadoPedido: vi.fn((numero: string) =>
        Promise.resolve({
          numero,
          estado: "pagado" as const,
          comprobante: "B004-00000001",
          despacho: null,
          pago: null,
        }),
      ),
    });
    const campos = sim.avisoDe("PW-000001", { origen: "navegador", montoCentimos: 28980 });
    const r = await confirmar(app, campos);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ estado: "pagado" });
  });

  it("un pago rechazado responde rechazado (la clienta puede reintentar, P4)", async () => {
    const { app, sim } = dependencias();
    const campos = sim.avisoDe("PW-000001", {
      origen: "navegador",
      montoCentimos: 28980,
      estado: "UNPAID",
    });
    expect(await (await confirmar(app, campos)).json()).toEqual({ estado: "rechazado" });
  });

  it("PG-05: firma de la IPN (otra llave) o un byte cambiado → 422 firma_invalida, nada guardado", async () => {
    const { app, dep, sim } = dependencias();
    const deIpn = sim.avisoDe("PW-000001", { origen: "ipn", montoCentimos: 28980 });
    const navegador = sim.avisoDe("PW-000001", { origen: "navegador", montoCentimos: 28980 });
    const cambiado = {
      ...navegador,
      "kr-answer": navegador["kr-answer"].replace("28980", "28981"),
    };
    for (const campos of [{ ...deIpn, "kr-hash-key": "sha256_hmac" }, cambiado]) {
      const r = await confirmar(app, campos);
      expect(r.status).toBe(422);
      expect(await r.json()).toMatchObject({ error: "firma_invalida" });
    }
    expect(dep.registrarAviso).not.toHaveBeenCalled();
  });

  it("la respuesta firmada de otro pedido es 422 y no se guarda", async () => {
    const { app, dep, sim } = dependencias();
    const campos = sim.avisoDe("PW-000002", { origen: "navegador", montoCentimos: 28980 });
    const r = await confirmar(app, campos);
    expect(r.status).toBe(422);
    expect(dep.registrarAviso).not.toHaveBeenCalled();
  });

  it("un campo de más (un monto) es 422 solicitud_invalida", async () => {
    const { app, sim } = dependencias();
    const campos = sim.avisoDe("PW-000001", { origen: "navegador", montoCentimos: 28980 });
    const r = await confirmar(app, { ...campos, monto: "1.00" });
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ error: "solicitud_invalida" });
  });
});

describe("POST /v1/pasarela/aviso (IPN, sin token)", () => {
  const formulario = (campos: Record<string, string>) => new URLSearchParams(campos).toString();
  const avisar = (
    app: ReturnType<typeof dependencias>["app"],
    cuerpo: string,
    tipo = "application/x-www-form-urlencoded",
    extra: Record<string, string> = {},
  ) =>
    app.request("/v1/pasarela/aviso", {
      method: "POST",
      headers: { "content-type": tipo, ...extra },
      body: cuerpo,
    });

  it("acepta el formulario de Izipay sin token de servicio y registra el aviso: 200", async () => {
    const { app, dep, sim } = dependencias();
    const campos = sim.avisoDe("PW-000001", { origen: "ipn", montoCentimos: 28980 });
    const r = await avisar(app, formulario(campos));
    expect(r.status).toBe(200);
    expect(dep.autenticar).not.toHaveBeenCalled();
    expect(dep.registrarAviso).toHaveBeenCalledOnce();
  });

  it("también acepta JSON", async () => {
    const { app, sim } = dependencias();
    const campos = sim.avisoDe("PW-000001", { origen: "ipn", montoCentimos: 28980 });
    expect((await avisar(app, JSON.stringify(campos), "application/json")).status).toBe(200);
  });

  it("PG-04: un aviso repetido responde 200", async () => {
    const { app, sim } = dependencias({
      registrarAviso: vi.fn(() => Promise.resolve({ tipo: "repetido" as const })),
    });
    const campos = sim.avisoDe("PW-000001", { origen: "ipn", montoCentimos: 28980 });
    expect((await avisar(app, formulario(campos))).status).toBe(200);
  });

  it("PG-05: un byte cambiado o la firma del navegador → 401, nada guardado, sin el cuerpo en el registro", async () => {
    const { app, dep, sim, registros } = dependencias();
    const ipn = sim.avisoDe("PW-000001", { origen: "ipn", montoCentimos: 28980 });
    const navegador = sim.avisoDe("PW-000001", { origen: "navegador", montoCentimos: 28980 });
    for (const campos of [
      { ...ipn, "kr-answer": ipn["kr-answer"].replace("28980", "28981") },
      { ...navegador, "kr-hash-key": "password" },
    ]) {
      const r = await avisar(app, formulario(campos));
      expect(r.status).toBe(401);
      expect(await r.json()).toMatchObject({ error: "firma_invalida" });
    }
    expect(dep.registrarAviso).not.toHaveBeenCalled();
    const log = registros.join("\n");
    expect(log).toContain('"ruta":"/v1/pasarela/aviso"');
    expect(log).toContain('"estado":401');
    expect(log).not.toContain("kr-answer");
    expect(log).not.toContain("orderStatus");
  });

  it("PG-14: el registro no lleva el kr-answer, el correo, el nombre ni la tarjeta", async () => {
    const { app, sim, registros } = dependencias();
    const campos = sim.avisoDe("PW-000001", { origen: "ipn", montoCentimos: 28980 });
    expect((await avisar(app, formulario(campos))).status).toBe(200);
    const log = registros.join("\n");
    for (const dato of [
      "clienta@ejemplo.pe",
      "Titular",
      "TITULAR",
      "497010",
      "0055",
      "orderStatus",
    ]) {
      expect(log).not.toContain(dato);
    }
  });

  it("sin kr-answer o kr-hash, o con otro tipo de contenido: 422", async () => {
    const { app, dep } = dependencias();
    expect((await avisar(app, formulario({ "kr-answer": "{}" }))).status).toBe(422);
    expect((await avisar(app, "kr-answer=x&kr-hash=y", "text/plain")).status).toBe(422);
    expect(dep.registrarAviso).not.toHaveBeenCalled();
  });

  it("un aviso firmado de un pedido que no existe es 404", async () => {
    const { app, sim } = dependencias({
      registrarAviso: vi.fn(() => Promise.resolve({ tipo: "pedido_no_existe" as const })),
    });
    const campos = sim.avisoDe("PW-000009", { origen: "ipn", montoCentimos: 100 });
    expect((await avisar(app, formulario(campos))).status).toBe(404);
  });

  it("un aviso firmado que no se puede leer es 422 y el registro no lleva su contenido", async () => {
    const { app, registros } = dependencias();
    const answer = '{"orderStatus":"RARO","correo":"x@y.pe"}';
    const hash = createHmac("sha256", LLAVES_SIMULADOR.contrasena).update(answer).digest("hex");
    const r = await avisar(
      app,
      formulario({ "kr-answer": answer, "kr-hash": hash, "kr-hash-key": "password" }),
    );
    expect(r.status).toBe(422);
    expect(registros.join("\n")).not.toContain("x@y.pe");
  });

  it("cuerpo de más de 64 KB: 413", async () => {
    const { app } = dependencias();
    const r = await avisar(app, `kr-answer=${"a".repeat(70 * 1024)}&kr-hash=b`);
    expect(r.status).toBe(413);
  });

  it("límite propio por IP de origen (la última de X-Forwarded-For)", async () => {
    const { app, sim } = dependencias();
    const campos = formulario(sim.avisoDe("PW-000001", { origen: "ipn", montoCentimos: 28980 }));
    const desde = (ip: string) => ({ "x-forwarded-for": `1.1.1.1, ${ip}` });
    for (let i = 0; i < LIMITES.aviso.porMinutoPorIp; i++) {
      expect((await avisar(app, campos, undefined, desde("2.2.2.2"))).status).toBe(200);
    }
    const r = await avisar(app, campos, undefined, desde("2.2.2.2"));
    expect(r.status).toBe(429);
    expect((await avisar(app, campos, undefined, desde("3.3.3.3"))).status).toBe(200);
  });
});

describe("GET /v1/pedidos/{id} (PG-15)", () => {
  it("estado y comprobante, sin cliente, montos ni almacén", async () => {
    const { app } = dependencias({
      estadoPedido: vi.fn((numero: string) =>
        Promise.resolve({
          numero,
          estado: "pagado" as const,
          comprobante: "B004-00000001",
          despacho: null,
          pago: null,
        }),
      ),
    });
    const r = await app.request("/v1/pedidos/PW-000001", { headers: cabeceras });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      numero: "PW-000001",
      estado: "pagado",
      comprobante: "B004-00000001",
    });
  });

  it("despachado a domicilio: trae courier y guía (0041)", async () => {
    const { app } = dependencias({
      estadoPedido: vi.fn((numero: string) =>
        Promise.resolve({
          numero,
          estado: "despachado" as const,
          comprobante: "B004-00000001",
          despacho: { courier: "Olva Courier", guia: "OL-000123" },
          pago: null,
        }),
      ),
    });
    const r = await app.request("/v1/pedidos/PW-000001", { headers: cabeceras });
    expect(await r.json()).toEqual({
      numero: "PW-000001",
      estado: "despachado",
      comprobante: "B004-00000001",
      despacho: { courier: "Olva Courier", guia: "OL-000123" },
    });
  });

  it("RV-23: el pago en curso, solo con su estado", async () => {
    const { app } = dependencias({
      estadoPedido: vi.fn((numero: string) =>
        Promise.resolve({
          numero,
          estado: "vencido" as const,
          comprobante: null,
          despacho: null,
          pago: "en_revision" as const,
        }),
      ),
    });
    const r = await app.request("/v1/pedidos/PW-000001", { headers: cabeceras });
    expect(await r.json()).toEqual({
      numero: "PW-000001",
      estado: "vencido",
      pago: { estado: "en_revision" },
    });
  });

  it("sin comprobante aún, no lo trae; sin token, 401; un pedido que no existe, 404", async () => {
    const { app } = dependencias();
    const r = await app.request("/v1/pedidos/PW-000001", { headers: cabeceras });
    expect(await r.json()).toEqual({ numero: "PW-000001", estado: "esperando_pago" });
    expect((await app.request("/v1/pedidos/PW-000001")).status).toBe(401);
    const { app: otra } = dependencias({
      estadoPedido: vi.fn(() =>
        Promise.reject(new ErrorDeNegocio("PEDIDO_NO_EXISTE", "Ese pedido no existe.")),
      ),
    });
    expect((await otra.request("/v1/pedidos/PW-000009", { headers: cabeceras })).status).toBe(404);
  });
});

// ── «Mis compras» (docs/modulos/mis-compras.md) ──────────────────────────────────────────────
describe("«Mis compras»", () => {
  const CUENTA = "00000000-0000-4000-8000-0000000000e9";
  const OTRA = "00000000-0000-4000-8000-0000000000e8";
  const verificar = (
    app: ReturnType<typeof dependencias>["app"],
    cuerpo: Record<string, unknown> = {
      cliente_web_id: CUENTA,
      tipo_documento: "dni",
      numero_documento: "45678912",
    },
  ) =>
    app.request("/v1/clientes/verificacion", {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify(cuerpo),
    });

  it("MC-01: con correo verificable responde enviado y el correo enmascarado", async () => {
    const { app, dep } = dependencias();
    const r = await verificar(app);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ enviado: true, correo: "a**@x.pe" });
    expect(dep.pedirCodigo).toHaveBeenCalledWith({
      clienteWebId: CUENTA,
      tipoDocumento: "1",
      numeroDocumento: "45678912",
    });
  });

  it("MC-03 y MC-04: sin ficha o sin correo verificable, la misma respuesta { enviado: false }", async () => {
    const { app } = dependencias({
      pedirCodigo: vi.fn(() => Promise.resolve({ tipo: "sin_correo" as const })),
    });
    const r = await verificar(app);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ enviado: false });
  });

  it("MC-09: el 4.º pedido del mismo documento en una hora es 429, sea cliente o no", async () => {
    let ahora = 1_000;
    const { app, dep } = dependencias({
      ahoraMs: () => ahora,
      pedirCodigo: vi.fn(() => Promise.resolve({ tipo: "sin_correo" as const })),
    });
    const cuentas = [CUENTA, OTRA, "00000000-0000-4000-8000-0000000000e7"];
    for (const c of cuentas) {
      const r = await verificar(app, {
        cliente_web_id: c,
        tipo_documento: "dni",
        numero_documento: "45678912",
      });
      expect(r.status).toBe(200);
      ahora += 61_000; // fuera de la ventana por minuto
    }
    const cuarto = await verificar(app);
    expect(cuarto.status).toBe(429);
    expect(await cuarto.json()).toEqual({
      error: "limite_excedido",
      mensaje: "Demasiadas solicitudes: espera un momento.",
    });
    expect(dep.pedirCodigo).toHaveBeenCalledTimes(3);
    // Pasada la hora, vuelve a poder.
    ahora += 3_600_000;
    expect((await verificar(app)).status).toBe(200);
  });

  it("10 por cuenta por día (regla 5)", async () => {
    let ahora = 1_000;
    const { app } = dependencias({ ahoraMs: () => ahora });
    for (let i = 0; i < 10; i++) {
      const numero = String(40000000 + i);
      const r = await verificar(app, {
        cliente_web_id: CUENTA,
        tipo_documento: "dni",
        numero_documento: numero,
      });
      expect(r.status, `pedido ${i + 1}`).toBe(200);
      ahora += 61_000;
    }
    const r = await verificar(app, {
      cliente_web_id: CUENTA,
      tipo_documento: "dni",
      numero_documento: "49999999",
    });
    expect(r.status).toBe(429);
  });

  it("el tope guardado en la base también responde 429 con el mismo mensaje", async () => {
    const { app } = dependencias({
      pedirCodigo: vi.fn(() => Promise.resolve({ tipo: "limite" as const })),
    });
    const r = await verificar(app);
    expect(r.status).toBe(429);
    expect(await r.json()).toMatchObject({ error: "limite_excedido" });
  });

  it("documento con formato inválido o campos de más: 422 sin llamar a core", async () => {
    const { app, dep } = dependencias();
    expect(
      (
        await verificar(app, {
          cliente_web_id: CUENTA,
          tipo_documento: "dni",
          numero_documento: "123",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await verificar(app, {
          cliente_web_id: CUENTA,
          tipo_documento: "dni",
          numero_documento: "45678912",
          correo: "otro@y.pe",
        })
      ).status,
    ).toBe(422);
    expect(dep.pedirCodigo).not.toHaveBeenCalled();
  });

  const confirmar = (app: ReturnType<typeof dependencias>["app"], codigo = "048213") =>
    app.request("/v1/clientes/verificacion/confirmar", {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify({ cliente_web_id: CUENTA, codigo }),
    });

  it("MC-05: código correcto → vinculado", async () => {
    const { app, dep } = dependencias();
    const r = await confirmar(app);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ vinculado: true });
    expect(dep.confirmarCodigo).toHaveBeenCalledWith({ clienteWebId: CUENTA, codigo: "048213" });
  });

  it.each(["incorrecto", "agotado", "vencido", "usado", "sin_codigo"] as const)(
    "MC-06 a MC-08: %s → 422 codigo_invalido con su motivo",
    async (motivo) => {
      const { app } = dependencias({ confirmarCodigo: vi.fn(() => Promise.resolve(motivo)) });
      const r = await confirmar(app);
      expect(r.status).toBe(422);
      expect(await r.json()).toMatchObject({ error: "codigo_invalido", detalle: { motivo } });
    },
  );

  it("MC-11: sin vínculo, …/compras responde 404", async () => {
    const { app } = dependencias({ compras: vi.fn(() => Promise.resolve(null)) });
    const r = await app.request(`/v1/clientes/${CUENTA}/compras`, { headers: cabeceras });
    expect(r.status).toBe(404);
    expect(
      (await app.request("/v1/clientes/no-es-uuid/compras", { headers: cabeceras })).status,
    ).toBe(404);
  });

  it("…/compras pasa el cursor leído y rechaza uno inventado", async () => {
    const { app, dep } = dependencias();
    const cursor = Buffer.from(
      "2026-03-12 15:30:00.123456+00|00000000-0000-4000-8000-000000000010",
    ).toString("base64url");
    const r = await app.request(`/v1/clientes/${CUENTA}/compras?cursor=${cursor}`, {
      headers: cabeceras,
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ compras: [], siguiente: null });
    expect(dep.compras).toHaveBeenCalledWith(CUENTA, {
      fecha: "2026-03-12 15:30:00.123456+00",
      ventaId: "00000000-0000-4000-8000-000000000010",
    });
    const malo = await app.request(`/v1/clientes/${CUENTA}/compras?cursor=xyz`, {
      headers: cabeceras,
    });
    expect(malo.status).toBe(422);
  });

  it("DELETE …/vinculo deja la cuenta sin vínculo", async () => {
    const { app, dep } = dependencias();
    const r = await app.request(`/v1/clientes/${CUENTA}/vinculo`, {
      method: "DELETE",
      headers: cabeceras,
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ vinculado: false });
    expect(dep.desvincular).toHaveBeenCalledWith(CUENTA);
  });

  it("las cuatro rutas exigen token", async () => {
    const { app } = dependencias();
    for (const [ruta, method] of [
      ["/v1/clientes/verificacion", "POST"],
      ["/v1/clientes/verificacion/confirmar", "POST"],
      [`/v1/clientes/${CUENTA}/compras`, "GET"],
      [`/v1/clientes/${CUENTA}/vinculo`, "DELETE"],
    ] as const) {
      expect((await app.request(ruta, { method })).status, ruta).toBe(401);
    }
  });

  it("MC-16: los registros no llevan el documento, el correo ni el código", async () => {
    const { app, registros } = dependencias({
      confirmarCodigo: vi.fn(() => {
        throw new Error("falla con 45678912 y ana@x.pe y 048213");
      }),
    });
    await verificar(app);
    await confirmar(app);
    await app.request(`/v1/clientes/${CUENTA}/compras`, { headers: cabeceras });
    await app.request(`/v1/clientes/${CUENTA}/vinculo`, { method: "DELETE", headers: cabeceras });
    expect(registros.length).toBeGreaterThanOrEqual(4);
    const todo = registros.join("\n");
    for (const dato of ["45678912", "a**@x.pe", "ana@x.pe", "048213"]) {
      expect(todo).not.toContain(dato);
    }
  });
});

describe("puntos en la web (puntos.md, sección 10)", () => {
  const CUENTA_WEB = "00000000-0000-4000-8000-0000000000e9";

  it("PT-43: el saldo con la forma del contrato", async () => {
    const { app, dep } = dependencias();
    const r = await app.request(`/v1/clientes/${CUENTA_WEB}/puntos`, { headers: cabeceras });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      inscrito: "si",
      disponible: 300,
      por_liberar: 95,
      valor_disponible: "6.00",
      minimo: 100,
      multiplo: 5,
      valor_punto: "0.02",
      tope_porcentaje: 30,
      terminos: { version: "borrador-2026-12-15", parrafos: ["Ganas 1 punto por sol."] },
    });
    expect(dep.puntos).toHaveBeenCalledWith(CUENTA_WEB);
  });

  it("PT-42: sin vínculo (o un id que no es uuid) responde 404", async () => {
    const { app } = dependencias({ puntos: vi.fn(() => Promise.resolve(null)) });
    for (const id of [CUENTA_WEB, "no-es-uuid"]) {
      const r = await app.request(`/v1/clientes/${id}/puntos`, { headers: cabeceras });
      expect(r.status, id).toBe(404);
    }
  });

  it("PT-44: inscribe con los términos; sin aceptarlos, puntos_terminos 422", async () => {
    const ok = dependencias();
    const r = await ok.app.request(`/v1/clientes/${CUENTA_WEB}/puntos/inscripcion`, {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify({ acepta_terminos: true, terminos_version: "borrador-2026-12-15" }),
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ inscrito: true });
    expect(ok.dep.inscribirPuntos).toHaveBeenCalledWith({
      clienteWebId: CUENTA_WEB,
      aceptaTerminos: true,
      terminosVersion: "borrador-2026-12-15",
    });

    const sin = dependencias({
      inscribirPuntos: vi.fn(() => {
        throw new ErrorDeNegocio("PUNTOS_TERMINOS", "El cliente debe aceptar los términos.");
      }),
    });
    const r2 = await sin.app.request(`/v1/clientes/${CUENTA_WEB}/puntos/inscripcion`, {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify({ acepta_terminos: false, terminos_version: "borrador-2026-12-15" }),
    });
    expect(r2.status).toBe(422);
    expect(await r2.json()).toEqual({
      error: "puntos_terminos",
      mensaje: "El cliente debe aceptar los términos.",
    });
  });

  it("PT-45: pide el código y confirma; la respuesta trae el total a pagar", async () => {
    const { app, dep } = dependencias();
    const pedir = await app.request("/v1/pedidos/PW-000001/puntos", {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify({ cliente_web_id: CUENTA_WEB, puntos: 250 }),
    });
    expect(pedir.status).toBe(200);
    expect(await pedir.json()).toEqual({
      enviado: true,
      correo: "a**@x.pe",
      puntos: 250,
      monto: "5.00",
    });
    expect(dep.pedirCanje).toHaveBeenCalledWith({
      clienteWebId: CUENTA_WEB,
      numero: "PW-000001",
      puntos: 250,
    });
    const confirmar = await app.request("/v1/pedidos/PW-000001/puntos/confirmar", {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify({ cliente_web_id: CUENTA_WEB, codigo: "123456" }),
    });
    expect(confirmar.status).toBe(200);
    expect(await confirmar.json()).toEqual({ puntos: 250, monto: "5.00", total_a_pagar: "105.00" });
  });

  it("PT-46: un pedido de otra cuenta web responde 404", async () => {
    const { app } = dependencias({
      pedirCanje: vi.fn(() => Promise.resolve(null)),
      confirmarCanje: vi.fn(() => Promise.resolve(null)),
      quitarCanje: vi.fn(() => Promise.resolve(null)),
    });
    const cuerpo = JSON.stringify({ cliente_web_id: CUENTA_WEB, puntos: 250 });
    expect(
      (
        await app.request("/v1/pedidos/PW-000001/puntos", {
          method: "POST",
          headers: cabeceras,
          body: cuerpo,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request("/v1/pedidos/PW-000001/puntos/confirmar", {
          method: "POST",
          headers: cabeceras,
          body: JSON.stringify({ cliente_web_id: CUENTA_WEB, codigo: "123456" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/v1/pedidos/PW-000001/puntos?cliente_web_id=${CUENTA_WEB}`, {
          method: "DELETE",
          headers: cabeceras,
        })
      ).status,
    ).toBe(404);
  });

  it("los errores de negocio salen con el código en minúsculas; el límite es 429", async () => {
    const casos = [
      ["PUNTOS_TOPE", 422, "puntos_tope"],
      ["PUNTOS_CODIGO_INCORRECTO", 422, "puntos_codigo_incorrecto"],
      ["PEDIDO_NO_EDITABLE", 409, "pedido_no_editable"],
      ["PUNTOS_LIMITE", 429, "limite_excedido"],
    ] as const;
    for (const [codigo, estado, error] of casos) {
      const { app } = dependencias({
        pedirCanje: vi.fn(() => {
          throw new ErrorDeNegocio(codigo, "mensaje");
        }),
      });
      const r = await app.request("/v1/pedidos/PW-000001/puntos", {
        method: "POST",
        headers: cabeceras,
        body: JSON.stringify({ cliente_web_id: CUENTA_WEB, puntos: 250 }),
      });
      expect(r.status, codigo).toBe(estado);
      expect(((await r.json()) as { error: string }).error, codigo).toBe(error);
    }
  });

  it("quitar el canje y validar el cuerpo (estricto)", async () => {
    const { app, dep } = dependencias();
    const r = await app.request(`/v1/pedidos/PW-000001/puntos?cliente_web_id=${CUENTA_WEB}`, {
      method: "DELETE",
      headers: cabeceras,
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ quitado: true });
    expect(dep.quitarCanje).toHaveBeenCalledWith({ clienteWebId: CUENTA_WEB, numero: "PW-000001" });
    for (const cuerpo of [
      { cliente_web_id: CUENTA_WEB, puntos: 0 },
      { cliente_web_id: CUENTA_WEB, puntos: 2.5 },
      { cliente_web_id: CUENTA_WEB, puntos: 250, monto: "5.00" },
    ]) {
      const m = await app.request("/v1/pedidos/PW-000001/puntos", {
        method: "POST",
        headers: cabeceras,
        body: JSON.stringify(cuerpo),
      });
      expect(m.status, JSON.stringify(cuerpo)).toBe(422);
    }
  });

  it("las rutas exigen token y los registros no llevan el código ni el correo", async () => {
    const { app, registros } = dependencias();
    for (const [ruta, method] of [
      [`/v1/clientes/${CUENTA_WEB}/puntos`, "GET"],
      [`/v1/clientes/${CUENTA_WEB}/puntos/inscripcion`, "POST"],
      ["/v1/pedidos/PW-000001/puntos", "POST"],
      ["/v1/pedidos/PW-000001/puntos/confirmar", "POST"],
      ["/v1/pedidos/PW-000001/puntos", "DELETE"],
    ] as const) {
      expect((await app.request(ruta, { method })).status, ruta).toBe(401);
    }
    await app.request("/v1/pedidos/PW-000001/puntos", {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify({ cliente_web_id: CUENTA_WEB, puntos: 250 }),
    });
    await app.request("/v1/pedidos/PW-000001/puntos/confirmar", {
      method: "POST",
      headers: cabeceras,
      body: JSON.stringify({ cliente_web_id: CUENTA_WEB, codigo: "048213" }),
    });
    const todo = registros.join("\n");
    for (const dato of ["048213", "a**@x.pe"]) expect(todo).not.toContain(dato);
  });
});
