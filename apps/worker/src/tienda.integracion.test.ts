// El publicador contra PostgreSQL y una tienda falsa en un servidor local (`pnpm test:integracion`;
// docs/modulos/tienda.md, secciones 4.3 a 4.5; entrega W1b3b). Es el criterio de cierre de la W1:
// un cambio de precio genera un evento firmado y reintentado.
//
// El `outbox` es de toda la base: cada prueba usa entidades nuevas y el publicador solo toma esas
// (`entidades`), así nunca manda a la tienda falsa lo de otras pruebas ni lo de un desarrollo. Al
// terminar, lo que quedó pendiente se deja como `enviado`.
import { encolarEvento, marcarEnviado, registrarFalloDeEnvio, tomarLote } from "@aspire/core";
import { cerrarDb, obtenerDb } from "@aspire/db";
import { outbox } from "@aspire/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { levantarTiendaFalsa, type TiendaFalsa } from "./pruebas/tienda-falsa";
import { publicarPendientes, type DependenciasTienda } from "./tienda";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const SECRETO = "secreto-de-prueba-0123456789";
const usadas = new Set<string>();
let tienda: TiendaFalsa;
let ahora: Date;
let entidades: string[] = [];

beforeAll(async () => {
  tienda = await levantarTiendaFalsa([SECRETO]);
});

afterEach(() => {
  tienda.forzarEstado = null;
  tienda.secretos = [SECRETO];
  tienda.rechazar = () => null;
});

afterAll(async () => {
  await tienda.cerrar();
  if (usadas.size > 0) {
    await obtenerDb()
      .update(outbox)
      .set({ estado: "enviado", enviadoEn: new Date() })
      .where(and(inArray(outbox.entidadId, [...usadas]), eq(outbox.estado, "pendiente")));
    // Un fallido no se modifica: una copia ya enviada lo deja atrás y apaga el aviso del
    // encabezado en la base local (entrega 1.3).
    const fallidos = await obtenerDb()
      .select({ tipo: outbox.tipo, entidadId: outbox.entidadId, datos: outbox.datos })
      .from(outbox)
      .where(and(inArray(outbox.entidadId, [...usadas]), eq(outbox.estado, "fallido")));
    if (fallidos.length > 0) {
      await obtenerDb()
        .insert(outbox)
        .values(fallidos.map((f) => ({ ...f, estado: "enviado" as const, enviadoEn: new Date() })));
    }
  }
  await cerrarDb();
});

function entidadNueva(): string {
  const id = randomUUID();
  usadas.add(id);
  entidades.push(id);
  return id;
}

async function cambiarPrecio(entidadId: string, precio = "59.90") {
  return obtenerDb().transaction((tx) =>
    encolarEvento(tx, { tipo: "precio", entidadId, datos: { precio, precio_anterior: null } }),
  );
}

function dependencias(sobreescribir: Partial<DependenciasTienda> = {}): DependenciasTienda {
  return {
    config: { url: tienda.url, secreto: SECRETO, intervaloMs: 5000, timeoutMs: 5000 },
    tomar: (opciones) => tomarLote({ ...opciones, entidades }),
    marcarEnviado: (id) => marcarEnviado(id),
    registrarFallo: (entrada) => registrarFalloDeEnvio(entrada),
    ahora: () => ahora,
    registro: () => undefined,
    limiteLote: 100,
    ...sobreescribir,
  };
}

async function filaDe(entidadId: string) {
  const filas = await obtenerDb().select().from(outbox).where(eq(outbox.entidadId, entidadId));
  return filas;
}

function nuevaPrueba(): void {
  entidades = [];
  // Un poco en el futuro: un evento recién escrito tiene `proximo_intento_en` = la hora de la base.
  ahora = new Date(Date.now() + 5000);
  tienda.copia.clear();
  tienda.idsVistos.clear();
  tienda.ordenDeLlegada.length = 0;
  tienda.solicitudes = 0;
  tienda.firmasRechazadas = 0;
}

describe("un cambio llega a la tienda firmado", () => {
  it("el evento sale, la tienda lo aplica y queda enviado", async () => {
    nuevaPrueba();
    const entidadId = entidadNueva();
    const { id } = await cambiarPrecio(entidadId, "64.90");

    const r = await publicarPendientes(dependencias(), { maxLotes: 5 });
    expect(r).toMatchObject({ tomados: 1, enviados: 1, reintentos: 0, fallidos: 0 });

    // La tienda lo recibió con firma válida y lo aplicó.
    expect(tienda.firmasRechazadas).toBe(0);
    expect(tienda.copia.get(`precio:${entidadId}`)?.datos).toEqual({
      precio: "64.90",
      precio_anterior: null,
    });
    expect(tienda.idsVistos.has(id)).toBe(true);

    const [fila] = await filaDe(entidadId);
    expect(fila).toMatchObject({ estado: "enviado", intentos: 1 });
    expect(fila?.enviadoEn).toBeInstanceOf(Date);
  });

  it("de dos cambios seguidos de la misma entidad solo llega el último", async () => {
    nuevaPrueba();
    const entidadId = entidadNueva();
    const primero = await cambiarPrecio(entidadId, "50.00");
    const segundo = await cambiarPrecio(entidadId, "55.00");

    await publicarPendientes(dependencias(), { maxLotes: 5 });
    expect(tienda.ordenDeLlegada).toEqual([segundo.id]);
    expect(tienda.copia.get(`precio:${entidadId}`)?.datos).toEqual({
      precio: "55.00",
      precio_anterior: null,
    });
    const estados = new Map((await filaDe(entidadId)).map((f) => [f.id, f.estado]));
    expect(estados.get(primero.id)).toBe("reemplazado");
    expect(estados.get(segundo.id)).toBe("enviado");
  });

  it("los eventos llegan en el orden en que ocurrieron", async () => {
    nuevaPrueba();
    const [a, b, c] = [entidadNueva(), entidadNueva(), entidadNueva()];
    const ea = await cambiarPrecio(a);
    const eb = await cambiarPrecio(b);
    const ec = await cambiarPrecio(c);
    await publicarPendientes(dependencias(), { maxLotes: 5 });
    expect(tienda.ordenDeLlegada).toEqual([ea.id, eb.id, ec.id]);
  });

  it("un cambio masivo se envía en varios lotes", async () => {
    nuevaPrueba();
    const ids = Array.from({ length: 7 }, entidadNueva);
    for (const id of ids) await cambiarPrecio(id);
    const r = await publicarPendientes(dependencias({ limiteLote: 3 }), { maxLotes: 10 });
    expect(r.enviados).toBe(7);
    expect(tienda.solicitudes).toBe(3); // 3 + 3 + 1
    expect(tienda.ordenDeLlegada).toHaveLength(7);
  });
});

describe("la tienda responde por cada evento", () => {
  it("un evento que la tienda ya procesó (duplicado) o que llega con version vieja (ignorado) queda enviado", async () => {
    nuevaPrueba();
    const repetida = entidadNueva();
    const vieja = entidadNueva();
    const evRepetido = await cambiarPrecio(repetida);
    const evViejo = await cambiarPrecio(vieja);
    tienda.idsVistos.add(evRepetido.id);
    tienda.copia.set(`precio:${vieja}`, { version: BigInt(evViejo.version) + 1000n, datos: {} });

    const r = await publicarPendientes(dependencias(), { maxLotes: 5 });
    expect(r).toMatchObject({ enviados: 2, reintentos: 0, fallidos: 0 });
    expect((await filaDe(repetida))[0]?.estado).toBe("enviado");
    expect((await filaDe(vieja))[0]?.estado).toBe("enviado");
  });

  it("un evento rechazado queda fallido con el motivo, y los demás del lote salen", async () => {
    nuevaPrueba();
    const buena = entidadNueva();
    const mala = entidadNueva();
    await cambiarPrecio(buena);
    await cambiarPrecio(mala);
    tienda.rechazar = (e) => (e.entidad_id === mala ? "precio inválido para la tienda" : null);

    const r = await publicarPendientes(dependencias(), { maxLotes: 5 });
    expect(r).toMatchObject({ enviados: 1, fallidos: 1 });
    expect((await filaDe(buena))[0]?.estado).toBe("enviado");
    const [fila] = await filaDe(mala);
    expect(fila?.estado).toBe("fallido");
    expect(fila?.ultimoError).toContain("precio inválido para la tienda");

    // Un fallido no se vuelve a tomar.
    const despues = new Date(ahora.getTime() + 48 * 3600_000);
    ahora = despues;
    expect(await publicarPendientes(dependencias(), { maxLotes: 5 })).toMatchObject({ tomados: 0 });
  });
});

describe("la tienda no está disponible", () => {
  it("con la tienda caída (503) el evento sigue pendiente con su próxima hora, y al volver se entrega", async () => {
    nuevaPrueba();
    const entidadId = entidadNueva();
    await cambiarPrecio(entidadId);
    tienda.forzarEstado = 503;

    const t0 = new Date(Date.now() + 1000);
    ahora = t0;
    const r = await publicarPendientes(dependencias(), { maxLotes: 5 });
    expect(r).toMatchObject({ tomados: 1, enviados: 0, reintentos: 1 });
    const [fila] = await filaDe(entidadId);
    expect(fila).toMatchObject({ estado: "pendiente", intentos: 1 });
    expect(fila?.proximoIntentoEn.getTime()).toBe(t0.getTime() + 60_000); // 1.er reintento: 1 min
    expect(fila?.ultimoError).toBeTruthy();

    // Antes de la hora no se vuelve a intentar.
    ahora = new Date(t0.getTime() + 30_000);
    expect(await publicarPendientes(dependencias(), { maxLotes: 5 })).toMatchObject({ tomados: 0 });

    // La tienda vuelve: a la hora, se entrega.
    tienda.forzarEstado = null;
    ahora = new Date(t0.getTime() + 60_000);
    expect(await publicarPendientes(dependencias(), { maxLotes: 5 })).toMatchObject({
      enviados: 1,
    });
    expect((await filaDe(entidadId))[0]).toMatchObject({ estado: "enviado", intentos: 2 });
  });

  it("con un secreto distinto la tienda rechaza la firma (401): se reintenta y, arreglado, se entrega", async () => {
    nuevaPrueba();
    const entidadId = entidadNueva();
    await cambiarPrecio(entidadId);
    tienda.secretos = ["otro-secreto-de-la-tienda-0123"];

    const t0 = new Date(Date.now() + 1000);
    ahora = t0;
    const r = await publicarPendientes(dependencias(), { maxLotes: 5 });
    expect(r).toMatchObject({ enviados: 0, reintentos: 1 });
    expect(tienda.firmasRechazadas).toBe(1);
    expect((await filaDe(entidadId))[0]?.estado).toBe("pendiente");

    tienda.secretos = [SECRETO];
    ahora = new Date(t0.getTime() + 60_000);
    expect(await publicarPendientes(dependencias(), { maxLotes: 5 })).toMatchObject({
      enviados: 1,
    });
  });

  it("durante una rotación la tienda acepta el secreto nuevo y el anterior", async () => {
    nuevaPrueba();
    const entidadId = entidadNueva();
    await cambiarPrecio(entidadId);
    tienda.secretos = ["secreto-nuevo-de-la-tienda-0123", SECRETO];
    expect(await publicarPendientes(dependencias(), { maxLotes: 5 })).toMatchObject({
      enviados: 1,
    });
  });

  it("si nadie escucha en esa dirección (conexión rechazada) se reintenta y el motivo no lleva la URL", async () => {
    nuevaPrueba();
    const entidadId = entidadNueva();
    await cambiarPrecio(entidadId);
    const apagada = await levantarTiendaFalsa([SECRETO]);
    const urlMuerta = apagada.url;
    await apagada.cerrar();

    ahora = new Date(Date.now() + 1000);
    const r = await publicarPendientes(
      dependencias({
        config: { url: urlMuerta, secreto: SECRETO, intervaloMs: 5000, timeoutMs: 2000 },
      }),
      { maxLotes: 5 },
    );
    expect(r).toMatchObject({ enviados: 0, reintentos: 1 });
    const [fila] = await filaDe(entidadId);
    expect(fila?.estado).toBe("pendiente");
    expect(fila?.ultimoError).toMatch(/conectar/i);
    expect(fila?.ultimoError).not.toContain(urlMuerta);
  });
});
