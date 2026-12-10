// Aviso de eventos fallidos y «Reintentar» contra PostgreSQL (docs/modulos/tienda.md, sección 8,
// punto 29; entrega 1.3). Se corren con `pnpm test:integracion`.
//
// El `outbox` es de toda la base: cada prueba usa entidades nuevas (UUID al azar) y lee o
// reintenta solo esas (`entidades`). Al terminar, lo pendiente queda `enviado` para que ningún
// publicador real lo mande a la tienda.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { outbox, registroAuditoria } from "@aspire/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, cerrarEventosDePrueba, codigoDe } from "../pruebas/integracion";
import { avisosTienda, reintentarEventosFallidos } from "./servicio-avisos";
import { encolarEvento, registrarFallo } from "./servicio-outbox";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let encargada: ActorConDatos;
let contador: ActorConDatos;
const usadas = new Set<string>();

beforeAll(async () => {
  [admin, operaciones, encargada, contador] = await Promise.all([
    actorDemo("demo.admin"),
    actorDemo("demo.operaciones"),
    actorDemo("demo.encargada"),
    actorDemo("demo.contador"),
  ]);
});

afterAll(async () => {
  // Nada de lo que crearon estas pruebas debe llegar a una tienda real ni dejar el aviso encendido.
  await cerrarEventosDePrueba([...usadas]);
  await cerrarDb();
});

function entidadNueva(): string {
  const id = randomUUID();
  usadas.add(id);
  return id;
}

async function encolarPrecio(entidadId: string, valor = "59.90") {
  return obtenerDb().transaction((tx) =>
    encolarEvento(tx, {
      tipo: "precio",
      entidadId,
      datos: { precio: valor, precio_anterior: null },
    }),
  );
}

/** Un evento de precio que la tienda rechazó por esquema (422): queda `fallido`. */
async function precioRechazado(entidadId: string, valor = "59.90") {
  const { id } = await encolarPrecio(entidadId, valor);
  const veredicto = await registrarFallo({
    id,
    estadoHttp: 422,
    error: "La tienda respondió 422.",
  });
  expect(veredicto).toBe("fallido");
  return id;
}

async function filas(entidadId: string) {
  return obtenerDb()
    .select()
    .from(outbox)
    .where(eq(outbox.entidadId, entidadId))
    .orderBy(outbox.version);
}

describe("avisosTienda: quién lo ve (punto 29)", () => {
  it("admin y operaciones lo ven; la encargada y el contador no", async () => {
    const entidad = entidadNueva();
    await precioRechazado(entidad);
    const entidades = [entidad];
    expect(await avisosTienda(admin, { entidades })).not.toBeNull();
    expect(await avisosTienda(operaciones, { entidades })).not.toBeNull();
    expect(await avisosTienda(encargada, { entidades })).toBeNull();
    expect(await avisosTienda(contador, { entidades })).toBeNull();
  });

  it("sin fallidos no hay aviso", async () => {
    const entidad = entidadNueva();
    await encolarPrecio(entidad);
    expect(await avisosTienda(admin, { entidades: [entidad] })).toBeNull();
  });
});

describe("avisosTienda: cuántos y de qué tipo", () => {
  it("cuenta los fallidos por tipo y muestra el motivo del último", async () => {
    const a = entidadNueva();
    const b = entidadNueva();
    const c = entidadNueva();
    await precioRechazado(a);
    await precioRechazado(b);
    const { id } = await obtenerDb().transaction((tx) =>
      encolarEvento(tx, {
        tipo: "disponibilidad",
        entidadId: c,
        datos: { nivel: "agotado" },
      }),
    );
    await registrarFallo({ id, estadoHttp: 422, error: "Nivel desconocido." });

    const avisos = await avisosTienda(admin, { entidades: [a, b, c] });
    expect(avisos).toMatchObject({
      fallidos: 3,
      porTipo: [
        { tipo: "precio", cantidad: 2 },
        { tipo: "disponibilidad", cantidad: 1 },
      ],
      ultimo: { error: "Nivel desconocido." },
    });
  });

  it("un evento que aún se reintenta (5xx) no avisa todavía", async () => {
    const entidad = entidadNueva();
    const { id } = await encolarPrecio(entidad);
    const veredicto = await registrarFallo({
      id,
      estadoHttp: 503,
      error: "La tienda respondió 503.",
    });
    expect(veredicto).toBe("reintentar");
    expect(await avisosTienda(admin, { entidades: [entidad] })).toBeNull();
  });

  it("un cambio posterior de la misma entidad deja atrás al fallido", async () => {
    const entidad = entidadNueva();
    await precioRechazado(entidad, "59.90");
    await encolarPrecio(entidad, "49.90");
    expect(await avisosTienda(admin, { entidades: [entidad] })).toBeNull();
  });
});

describe("reintentarEventosFallidos", () => {
  it("la encargada y el contador no reintentan", async () => {
    const entidad = entidadNueva();
    await precioRechazado(entidad);
    for (const actor of [encargada, contador]) {
      expect(await codigoDe(reintentarEventosFallidos(actor, { entidades: [entidad] }))).toBe(
        "NO_AUTORIZADO",
      );
    }
    expect(await filas(entidad)).toHaveLength(1);
  });

  it("encola una copia con versión nueva, el aviso desaparece y queda en la auditoría", async () => {
    const entidad = entidadNueva();
    const fallidoId = await precioRechazado(entidad, "39.90");

    const r = await reintentarEventosFallidos(operaciones, {
      ip: "127.0.0.1",
      entidades: [entidad],
    });
    expect(r).toEqual({ reintentados: 1, noValidos: 0 });

    const [original, copia] = await filas(entidad);
    // El fallido no se toca (el trigger no lo permitiría).
    expect(original).toMatchObject({ id: fallidoId, estado: "fallido" });
    expect(copia).toMatchObject({
      tipo: "precio",
      estado: "pendiente",
      intentos: 0,
      datos: { precio: "39.90", precio_anterior: null },
    });
    expect(BigInt(copia?.version ?? "0")).toBeGreaterThan(BigInt(original?.version ?? "0"));
    expect(await avisosTienda(admin, { entidades: [entidad] })).toBeNull();

    const [auditoria] = await obtenerDb()
      .select()
      .from(registroAuditoria)
      .where(
        and(
          eq(registroAuditoria.entidad, "outbox"),
          eq(registroAuditoria.usuarioId, operaciones.id),
        ),
      )
      .orderBy(desc(registroAuditoria.fecha))
      .limit(1);
    expect(auditoria).toMatchObject({
      accion: "modificar",
      antes: { fallidos: 1 },
      despues: { reintentados: 1, noValidos: 0 },
    });
  });

  it("si la copia también falla, el aviso vuelve", async () => {
    const entidad = entidadNueva();
    await precioRechazado(entidad);
    await reintentarEventosFallidos(admin, { entidades: [entidad] });
    const copia = (await filas(entidad))[1];
    if (!copia) throw new Error("Falta la copia.");
    await registrarFallo({ id: copia.id, estadoHttp: 422, error: "Otra vez 422." });

    expect(await avisosTienda(admin, { entidades: [entidad] })).toMatchObject({
      fallidos: 1,
      ultimo: { error: "Otra vez 422." },
    });
  });

  it("reintentar dos veces seguidas no duplica la copia", async () => {
    const entidad = entidadNueva();
    await precioRechazado(entidad);
    const [uno, dos] = await Promise.all([
      reintentarEventosFallidos(admin, { entidades: [entidad] }),
      reintentarEventosFallidos(operaciones, { entidades: [entidad] }),
    ]);
    expect(uno.reintentados + dos.reintentados).toBe(1);
    expect(await filas(entidad)).toHaveLength(2);
  });

  it("de varios fallidos de la misma entidad solo copia el último", async () => {
    const entidad = entidadNueva();
    await precioRechazado(entidad, "10.00");
    await precioRechazado(entidad, "20.00");
    const r = await reintentarEventosFallidos(admin, { entidades: [entidad] });
    expect(r.reintentados).toBe(1);
    const copia = (await filas(entidad)).at(-1);
    expect(copia).toMatchObject({ estado: "pendiente", datos: { precio: "20.00" } });
  });

  it("un fallido que ya no cumple el contrato no se copia y se informa", async () => {
    const entidad = entidadNueva();
    // Guardado con un contrato que ya no vale (lo que `tomarLote` marca fallido sin enviar).
    await obtenerDb()
      .insert(outbox)
      .values({ tipo: "precio", entidadId: entidad, datos: { precio: 59.9 }, estado: "fallido" });

    const r = await reintentarEventosFallidos(admin, { entidades: [entidad] });
    expect(r).toEqual({ reintentados: 0, noValidos: 1 });
    expect(await filas(entidad)).toHaveLength(1);
    // Sigue avisando: la reconciliación de la noche lo corrige.
    expect(await avisosTienda(admin, { entidades: [entidad] })).toMatchObject({ fallidos: 1 });
  });
});
