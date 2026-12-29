import { solicitudEventos, verificarFirma } from "@aspire/contratos";
import type { EventoParaEnviar } from "@aspire/core";
import { describe, expect, it, vi, type Mock } from "vitest";
import {
  enviarLote,
  iniciarAvisoRetenidos,
  leerConfigTienda,
  leerTiposRetenidos,
  publicarPendientes,
  type ConfigTienda,
  type DependenciasTienda,
} from "./tienda";

// El publicador de eventos hacia la tienda (docs/modulos/tienda.md, secciones 4.3 a 4.5; W1b3b).

const SECRETO = "secreto-de-prueba-0123456789";
const URL_TIENDA = "https://tienda.example.com/api/eventos";
const AHORA = new Date("2026-12-01T15:00:00.000Z");
const SEGUNDOS = Math.floor(AHORA.getTime() / 1000);

describe("leerConfigTienda", () => {
  const base = { TIENDA_EVENTOS_URL: URL_TIENDA, TIENDA_SECRETO_FIRMA: SECRETO };

  it("sin URL el publicador queda apagado (null), tenga o no secreto", () => {
    expect(leerConfigTienda({})).toBeNull();
    expect(leerConfigTienda({ TIENDA_EVENTOS_URL: "   " })).toBeNull();
    expect(leerConfigTienda({ TIENDA_SECRETO_FIRMA: SECRETO })).toBeNull();
  });

  it("con URL https y secreto devuelve la configuración con sus valores por defecto", () => {
    expect(leerConfigTienda(base)).toEqual({
      url: URL_TIENDA,
      secreto: SECRETO,
      intervaloMs: 5000,
      timeoutMs: 10_000,
    });
  });

  it("acepta http solo en localhost, 127.0.0.1 y [::1] fuera de producción", () => {
    for (const host of ["localhost:4000", "127.0.0.1:4000", "[::1]:4000"]) {
      const c = leerConfigTienda({ ...base, TIENDA_EVENTOS_URL: `http://${host}/api/eventos` });
      expect(c?.url).toContain(host);
    }
  });

  it("rechaza http en producción, aunque sea localhost", () => {
    expect(() =>
      leerConfigTienda({
        ...base,
        TIENDA_EVENTOS_URL: "http://localhost:4000/api/eventos",
        NODE_ENV: "production",
      }),
    ).toThrow("TIENDA_EVENTOS_URL");
  });

  it.each([
    ["http hacia un servidor de internet", "http://tienda.example.com/api/eventos"],
    ["una URL con usuario y clave", "https://usuario:clave@tienda.example.com/api/eventos"],
    ["texto que no es una URL", "tienda"],
    ["otro protocolo", "ftp://tienda.example.com/api/eventos"],
  ])("rechaza %s", (_motivo, url) => {
    expect(() => leerConfigTienda({ ...base, TIENDA_EVENTOS_URL: url })).toThrow(
      "TIENDA_EVENTOS_URL",
    );
  });

  it("con URL, el secreto es obligatorio y de al menos 16 caracteres", () => {
    for (const secreto of [undefined, "", "   ", "corto"]) {
      expect(() => leerConfigTienda({ ...base, TIENDA_SECRETO_FIRMA: secreto })).toThrow(
        "TIENDA_SECRETO_FIRMA",
      );
    }
  });

  it("el mensaje de error nombra la variable y nunca repite su valor", () => {
    try {
      leerConfigTienda({ ...base, TIENDA_SECRETO_FIRMA: "corto-secreto" });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain("corto-secreto");
    }
    try {
      leerConfigTienda({
        ...base,
        TIENDA_EVENTOS_URL: "https://usuario:clave-secreta@tienda.example.com/x",
      });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain("clave-secreta");
    }
  });

  it("el intervalo y el tope de espera se pueden cambiar dentro de límites", () => {
    const c = leerConfigTienda({
      ...base,
      TIENDA_INTERVALO_SEGUNDOS: "2",
      TIENDA_TIMEOUT_SEGUNDOS: "5",
    });
    expect(c).toMatchObject({ intervaloMs: 2000, timeoutMs: 5000 });
    for (const [variable, valor] of [
      ["TIENDA_INTERVALO_SEGUNDOS", "0"],
      ["TIENDA_INTERVALO_SEGUNDOS", "61"],
      ["TIENDA_INTERVALO_SEGUNDOS", "abc"],
      ["TIENDA_TIMEOUT_SEGUNDOS", "0"],
      ["TIENDA_TIMEOUT_SEGUNDOS", "31"],
    ] as const) {
      expect(() => leerConfigTienda({ ...base, [variable]: valor })).toThrow(variable);
    }
  });
});

// ── enviarLote ──────────────────────────────────────────────────────────────

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function evento(n: number): EventoParaEnviar {
  return {
    id: ID(n),
    intentos: 1,
    evento: {
      id: ID(n),
      tipo: "precio",
      entidad_id: ID(1000 + n),
      version: String(100 + n),
      ocurrido_en: "2026-12-01T14:59:00.000Z",
      esquema: 1,
      datos: { precio: "59.90", precio_anterior: null },
    },
  };
}

const respuesta = (estado: number, json: unknown) =>
  new Response(typeof json === "string" ? json : JSON.stringify(json), { status: estado });

const todosAplicados = (lote: EventoParaEnviar[]) =>
  respuesta(200, { resultados: lote.map((e) => ({ id: e.id, resultado: "aplicado" })) });

interface Montaje {
  deps: DependenciasTienda;
  fetchFalso: ReturnType<typeof vi.fn<typeof fetch>>;
  tomar: ReturnType<typeof vi.fn>;
  marcarEnviado: Mock<(id: string) => Promise<void>>;
  registrarFallo: ReturnType<typeof vi.fn>;
  lineas: string[];
}

function montar(
  lotes: EventoParaEnviar[][],
  responder: (lote: EventoParaEnviar[]) => Response | Promise<Response> | Error,
  config: Partial<ConfigTienda> = {},
  veredictoDelFallo: "reintentar" | "fallido" = "reintentar",
): Montaje {
  const pendientes = [...lotes];
  const lineas: string[] = [];
  const tomar = vi.fn(() => Promise.resolve(pendientes.shift() ?? []));
  const marcarEnviado = vi.fn((_id: string) => Promise.resolve());
  const registrarFallo = vi.fn(() => Promise.resolve(veredictoDelFallo));
  let ultimo: EventoParaEnviar[] = [];
  const fetchFalso = vi.fn<typeof fetch>(async (_url, init) => {
    const cuerpo = JSON.parse((init?.body as string | undefined) ?? "{}") as {
      eventos: { id: string }[];
    };
    ultimo = lotes.flat().filter((e) => cuerpo.eventos.some((x) => x.id === e.id));
    const r = await responder(ultimo);
    if (r instanceof Error) throw r;
    return r;
  });
  const deps: DependenciasTienda = {
    config: { url: URL_TIENDA, secreto: SECRETO, intervaloMs: 5000, timeoutMs: 10_000, ...config },
    tomar,
    marcarEnviado,
    registrarFallo,
    fetch: fetchFalso,
    ahora: () => AHORA,
    registro: (linea) => lineas.push(linea),
    limiteLote: 100,
  };
  return { deps, fetchFalso, tomar, marcarEnviado, registrarFallo, lineas };
}

describe("enviarLote: qué se envía", () => {
  it("sin eventos pendientes no llama a la tienda", async () => {
    const m = montar([[]], todosAplicados);
    expect(await enviarLote(m.deps)).toMatchObject({ tomados: 0, enviados: 0 });
    expect(m.fetchFalso).not.toHaveBeenCalled();
  });

  it("pide un lote del tamaño configurado, con la hora de ahora", async () => {
    const m = montar([[evento(1)]], todosAplicados);
    await enviarLote(m.deps);
    expect(m.tomar).toHaveBeenCalledWith({ limite: 100, ahora: AHORA });
  });

  it("hace un POST a la URL con JSON, sin seguir redirecciones y con tope de espera", async () => {
    const m = montar([[evento(1)]], todosAplicados);
    await enviarLote(m.deps);
    const [url, init] = m.fetchFalso.mock.calls[0] ?? [];
    expect(url).toBe(URL_TIENDA);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("el cuerpo es un lote válido del contrato con los eventos tomados", async () => {
    const m = montar([[evento(1), evento(2)]], todosAplicados);
    await enviarLote(m.deps);
    const cuerpo = (m.fetchFalso.mock.calls[0]?.[1]?.body as string) ?? "";
    const lote = solicitudEventos.parse(JSON.parse(cuerpo));
    expect(lote.eventos.map((e) => e.id)).toEqual([ID(1), ID(2)]);
  });

  it("la cabecera Aspire-Firma firma el cuerpo crudo con la hora de ahora y se verifica", async () => {
    const m = montar([[evento(1)]], todosAplicados);
    await enviarLote(m.deps);
    const init = m.fetchFalso.mock.calls[0]?.[1];
    const cabecera = new Headers(init?.headers).get("aspire-firma");
    expect(cabecera).toMatch(new RegExp(`^t=${String(SEGUNDOS)},v1=[0-9a-f]{64}$`));
    const cuerpo = init?.body as string;
    expect(verificarFirma({ cabecera, cuerpo, secretos: [SECRETO], segundos: SEGUNDOS })).toEqual({
      ok: true,
    });
    // Si alguien cambia un byte del cuerpo, la firma ya no vale.
    expect(
      verificarFirma({ cabecera, cuerpo: cuerpo + " ", secretos: [SECRETO], segundos: SEGUNDOS }),
    ).toEqual({ ok: false, motivo: "no_coincide" });
  });
});

describe("enviarLote: la tienda contesta 200 con un resultado por evento", () => {
  it("aplicado, duplicado e ignorado dejan el evento enviado", async () => {
    const lote = [evento(1), evento(2), evento(3)];
    const m = montar([lote], () =>
      respuesta(200, {
        resultados: [
          { id: ID(1), resultado: "aplicado" },
          { id: ID(2), resultado: "duplicado" },
          { id: ID(3), resultado: "ignorado" },
        ],
      }),
    );
    const r = await enviarLote(m.deps);
    expect(m.marcarEnviado.mock.calls.map((c) => c[0])).toEqual([ID(1), ID(2), ID(3)]);
    expect(m.registrarFallo).not.toHaveBeenCalled();
    expect(r).toMatchObject({ tomados: 3, enviados: 3, reintentos: 0, fallidos: 0 });
  });

  it("un evento rechazado se manda a fallo como 422 con el motivo de la tienda", async () => {
    const m = montar(
      [[evento(1), evento(2)]],
      () =>
        respuesta(200, {
          resultados: [
            { id: ID(1), resultado: "aplicado" },
            { id: ID(2), resultado: "rechazado", motivo: "El precio no pasó el esquema" },
          ],
        }),
      {},
      "fallido",
    );
    const r = await enviarLote(m.deps);
    expect(m.marcarEnviado.mock.calls.map((c) => c[0])).toEqual([ID(1)]);
    expect(m.registrarFallo).toHaveBeenCalledWith({
      id: ID(2),
      estadoHttp: 422,
      error: "El precio no pasó el esquema",
      ahora: AHORA,
    });
    expect(r).toMatchObject({ enviados: 1, fallidos: 1, reintentos: 0 });
  });

  it("un rechazo sin motivo usa un texto genérico", async () => {
    const m = montar(
      [[evento(1)]],
      () => respuesta(200, { resultados: [{ id: ID(1), resultado: "rechazado" }] }),
      {},
      "fallido",
    );
    await enviarLote(m.deps);
    const llamada = m.registrarFallo.mock.calls[0]?.[0] as { error: string };
    expect(llamada.error).toMatch(/rechaz/i);
  });

  it("un evento que falta en la respuesta se reintenta (sin respuesta para él)", async () => {
    const m = montar([[evento(1), evento(2)]], () =>
      respuesta(200, { resultados: [{ id: ID(1), resultado: "aplicado" }] }),
    );
    const r = await enviarLote(m.deps);
    expect(m.marcarEnviado.mock.calls.map((c) => c[0])).toEqual([ID(1)]);
    expect(m.registrarFallo).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID(2), estadoHttp: null }),
    );
    expect(r).toMatchObject({ enviados: 1, reintentos: 1 });
  });

  it("ignora resultados de ids que no estaban en el lote", async () => {
    const m = montar([[evento(1)]], () =>
      respuesta(200, {
        resultados: [
          { id: ID(1), resultado: "aplicado" },
          { id: ID(99), resultado: "aplicado" },
        ],
      }),
    );
    await enviarLote(m.deps);
    expect(m.marcarEnviado.mock.calls.map((c) => c[0])).toEqual([ID(1)]);
  });

  it.each([
    ["un cuerpo que no es JSON", "esto no es json"],
    ["un JSON que no cumple el contrato", { resultados: [{ id: ID(1), resultado: "quizas" }] }],
    ["un JSON vacío", {}],
  ])("con %s no da nada por enviado: se reintenta", async (_motivo, cuerpo) => {
    const m = montar([[evento(1)]], () => respuesta(200, cuerpo));
    const r = await enviarLote(m.deps);
    expect(m.marcarEnviado).not.toHaveBeenCalled();
    expect(m.registrarFallo).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID(1), estadoHttp: null }),
    );
    expect(r.reintentos).toBe(1);
  });
});

describe("enviarLote: la tienda no acepta el lote o no contesta", () => {
  it.each([500, 502, 503, 504, 401, 403, 404, 429])(
    "estado %i: cada evento va a registrarFallo con ese estado (el núcleo decide reintentar)",
    async (estado) => {
      const m = montar([[evento(1), evento(2)]], () => respuesta(estado, { error: "x" }));
      const r = await enviarLote(m.deps);
      expect(m.marcarEnviado).not.toHaveBeenCalled();
      expect(
        m.registrarFallo.mock.calls.map((c) => (c[0] as { estadoHttp: number }).estadoHttp),
      ).toEqual([estado, estado]);
      expect(r).toMatchObject({ tomados: 2, enviados: 0, reintentos: 2, fallidos: 0 });
    },
  );

  it("un 422 de todo el lote deja todos los eventos fallidos (sección 4.4: no se arregla reintentando)", async () => {
    const m = montar(
      [[evento(1), evento(2)]],
      () => respuesta(422, { error: "esquema" }),
      {},
      "fallido",
    );
    const r = await enviarLote(m.deps);
    expect(
      m.registrarFallo.mock.calls.map((c) => (c[0] as { estadoHttp: number }).estadoHttp),
    ).toEqual([422, 422]);
    expect(r).toMatchObject({ fallidos: 2, reintentos: 0 });
  });

  it("si no hay conexión (fetch falla) se reintenta con un motivo corto, sin la URL", async () => {
    const m = montar([[evento(1)]], () => new TypeError("fetch failed"));
    const r = await enviarLote(m.deps);
    const llamada = m.registrarFallo.mock.calls[0]?.[0] as {
      estadoHttp: number | null;
      error: string;
    };
    expect(llamada.estadoHttp).toBeNull();
    expect(llamada.error).toMatch(/conectar/i);
    expect(llamada.error).not.toContain("tienda.example.com");
    expect(r.reintentos).toBe(1);
  });

  it("si la tienda no contesta a tiempo se reintenta con motivo de tiempo agotado", async () => {
    const m = montar([[evento(1)]], () => new DOMException("agotado", "TimeoutError"));
    await enviarLote(m.deps);
    const llamada = m.registrarFallo.mock.calls[0]?.[0] as {
      estadoHttp: number | null;
      error: string;
    };
    expect(llamada.estadoHttp).toBeNull();
    expect(llamada.error).toMatch(/tiempo|contest/i);
  });

  it("una redirección también se trata como fallo de conexión", async () => {
    const m = montar([[evento(1)]], () => new TypeError("redirect mode is set to error"));
    await enviarLote(m.deps);
    expect(m.registrarFallo).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID(1), estadoHttp: null }),
    );
  });

  it("el motivo guardado es corto: nada del cuerpo de la respuesta de la tienda", async () => {
    const m = montar([[evento(1)]], () =>
      respuesta(500, "ERROR INTERNO con datos sensibles: " + "x".repeat(5000)),
    );
    await enviarLote(m.deps);
    const llamada = m.registrarFallo.mock.calls[0]?.[0] as { error: string };
    expect(llamada.error.length).toBeLessThanOrEqual(200);
    expect(llamada.error).not.toContain("datos sensibles");
  });
});

describe("enviarLote: lo que se escribe en el registro", () => {
  it("no incluye el secreto, la firma, los datos de los eventos ni la URL completa", async () => {
    const m = montar([[evento(1), evento(2)]], () => respuesta(503, { error: "x" }));
    await enviarLote(m.deps);
    const m2 = montar([[evento(3)]], todosAplicados);
    await enviarLote(m2.deps);
    const todo = [...m.lineas, ...m2.lineas].join("\n");
    expect(todo).not.toContain(SECRETO);
    expect(todo).not.toContain("v1=");
    expect(todo).not.toContain("59.90");
    expect(todo).not.toContain("api/eventos");
  });

  it("avisa de los eventos que quedaron fallidos con su id y su tipo, sin datos", async () => {
    const m = montar(
      [[evento(1)]],
      () => respuesta(200, { resultados: [{ id: ID(1), resultado: "rechazado", motivo: "x" }] }),
      {},
      "fallido",
    );
    await enviarLote(m.deps);
    const alerta = m.lineas.find((l) => l.includes("[alerta]"));
    expect(alerta).toContain(ID(1));
    expect(alerta).toContain("precio");
    expect(alerta).not.toContain("59.90");
  });
});

// ── publicarPendientes ──────────────────────────────────────────────────────

describe("publicarPendientes: vaciar lo atrasado sin acaparar el worker", () => {
  const lote = (desde: number, n: number) => Array.from({ length: n }, (_, i) => evento(desde + i));

  it("sigue mientras el lote venga lleno y se detiene en cuanto viene incompleto", async () => {
    const m = montar([lote(1, 2), lote(3, 2), lote(5, 1)], todosAplicados);
    m.deps.limiteLote = 2;
    const r = await publicarPendientes(m.deps, { maxLotes: 10 });
    expect(m.tomar).toHaveBeenCalledTimes(3);
    expect(r).toMatchObject({ tomados: 5, enviados: 5 });
  });

  it("no pasa del máximo de lotes por tanda aunque siga habiendo eventos", async () => {
    const lotes = Array.from({ length: 12 }, (_, i) => lote(i * 2 + 1, 2));
    const m = montar(lotes, todosAplicados);
    m.deps.limiteLote = 2;
    await publicarPendientes(m.deps, { maxLotes: 3 });
    expect(m.tomar).toHaveBeenCalledTimes(3);
  });

  it("si un lote falla (la tienda no contesta) no sigue: espera a la próxima tanda", async () => {
    const m = montar([lote(1, 2), lote(3, 2)], () => respuesta(503, { error: "x" }));
    m.deps.limiteLote = 2;
    const r = await publicarPendientes(m.deps, { maxLotes: 10 });
    expect(m.tomar).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ tomados: 2, enviados: 0, reintentos: 2 });
  });

  it("un error inesperado al tomar el lote se propaga (el temporizador lo registra y sigue)", async () => {
    const m = montar([], todosAplicados);
    m.tomar.mockRejectedValueOnce(new Error("la base no responde"));
    await expect(publicarPendientes(m.deps, { maxLotes: 3 })).rejects.toThrow(
      "la base no responde",
    );
  });
});

describe("leerTiposRetenidos (clientes.md 14.8)", () => {
  const V = "TIENDA_ACEPTA_PEDIDO_ANONIMIZADO";
  it("retiene por defecto; solo «si» lo suelta; otro valor no arranca", () => {
    for (const env of [{}, { [V]: "" }, { [V]: "no" }]) {
      expect(leerTiposRetenidos(env)).toEqual(["pedido_anonimizado"]);
    }
    expect(leerTiposRetenidos({ [V]: "si" })).toEqual([]);
    expect(() => leerTiposRetenidos({ [V]: "true" })).toThrow(V);
  });
});

describe("iniciarAvisoRetenidos", () => {
  it("dice cuántos hay, sin datos; con cero no escribe", async () => {
    const lineas: string[] = [];
    const avisar = (n: number) =>
      iniciarAvisoRetenidos(
        () => Promise.resolve(n),
        (l) => lineas.push(l),
      );
    avisar(0)();
    avisar(3)();
    await new Promise((r) => setTimeout(r, 0));
    expect(lineas).toEqual([
      "[worker] tienda: 3 evento(s) «pedido_anonimizado» retenido(s); salen con TIENDA_ACEPTA_PEDIDO_ANONIMIZADO=si.",
    ]);
  });
});
