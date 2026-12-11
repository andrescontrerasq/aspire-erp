// Informe de la reconciliación de la tienda contra PostgreSQL (docs/modulos/tienda.md, sección 8.1;
// entrega 1.6). Se corren con `pnpm test:integracion`.
//
// Los informes son de toda la base y no se borran: cada prueba usa un token nuevo y lee o marca solo
// los suyos (`tokens`). Al terminar se desactivan, así sus informes ya no cuentan para el aviso.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { reconciliacionWeb, registroAuditoria } from "@aspire/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import {
  avisoReconciliacion,
  marcarReconciliacionVista,
  registrarReconciliacion,
} from "./servicio-reconciliacion";
import { crearTokenServicio, desactivarTokenServicio } from "./servicio-tokens";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let encargada: ActorConDatos;
const nombres: string[] = [];

beforeAll(async () => {
  [admin, operaciones, encargada] = await Promise.all([
    actorDemo("demo.admin"),
    actorDemo("demo.operaciones"),
    actorDemo("demo.encargada"),
  ]);
});

afterAll(async () => {
  for (const n of nombres) await desactivarTokenServicio(n);
  await cerrarDb();
});

async function tokenNuevo(): Promise<string> {
  return (await tokenConNombre()).id;
}

async function tokenConNombre(): Promise<{ id: string; nombre: string }> {
  const nombre = `reconc-${randomBytes(4).toString("hex")}`;
  nombres.push(nombre);
  return { id: (await crearTokenServicio({ nombre })).id, nombre };
}

// Lima es UTC−5 todo el año.
const lima = (fechaHora: string) => new Date(`${fechaHora}-05:00`);
/** Una hora de corrida al azar en esa madrugada: la corrida (fecha y hora) es única en la base. */
const corrida = (fecha: string) =>
  new Date(lima(`${fecha}T03:00:00`).getTime() + randomInt(0, 3_600_000));
const sinDiferencias = { producto: 0, precio: 0, disponibilidad: 0, tarifa_envio: 0 };

describe("registrarReconciliacion", () => {
  it("caso 1: guarda el informe con su token y el aviso cuenta sus diferencias", async () => {
    const token = await tokenNuevo();
    const corrioEn = corrida("2026-12-09");
    const r = await registrarReconciliacion(
      token,
      {
        fecha: "2026-12-09",
        corrioEn,
        diferencias: { ...sinDiferencias, precio: 2, producto: 1 },
      },
      lima("2026-12-09T05:00:00"),
    );
    expect(r.estado).toBe("registrado");
    const [fila] = await obtenerDb()
      .select()
      .from(reconciliacionWeb)
      .where(eq(reconciliacionWeb.id, r.id));
    expect(fila).toMatchObject({ tokenId: token, difPrecio: 2, difProducto: 1, vistoEn: null });

    const aviso = await avisoReconciliacion(admin, {
      tokens: [token],
      ahora: lima("2026-12-09T09:00:00"),
    });
    expect(aviso).toEqual({
      atrasados: [],
      diferencias: {
        informes: 1,
        total: 3,
        porTipo: [
          { tipo: "precio", cantidad: 2 },
          { tipo: "producto", cantidad: 1 },
        ],
        ultimaFecha: "2026-12-09",
      },
    });
  });

  it("caso 2: un informe sin diferencias no avisa", async () => {
    const token = await tokenNuevo();
    await registrarReconciliacion(
      token,
      { fecha: "2026-12-09", corrioEn: corrida("2026-12-09"), diferencias: sinDiferencias },
      lima("2026-12-09T04:00:00"),
    );
    expect(
      await avisoReconciliacion(admin, { tokens: [token], ahora: lima("2026-12-09T09:00:00") }),
    ).toBeNull();
  });

  it("caso 5: el mismo informe dos veces deja una fila; con otros conteos es CLAVE_REUTILIZADA", async () => {
    const token = await tokenNuevo();
    const informe = {
      fecha: "2026-12-08",
      corrioEn: corrida("2026-12-08"),
      diferencias: { ...sinDiferencias, disponibilidad: 4 },
    };
    const ahora = lima("2026-12-08T05:00:00");
    const primero = await registrarReconciliacion(token, informe, ahora);
    const segundo = await registrarReconciliacion(token, informe, ahora);
    expect(segundo).toEqual({ id: primero.id, estado: "ya_registrado" });
    const [{ n } = { n: -1 }] = await obtenerDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(reconciliacionWeb)
      .where(eq(reconciliacionWeb.tokenId, token));
    expect(n).toBe(1);

    expect(
      await codigoDe(
        registrarReconciliacion(
          token,
          { ...informe, diferencias: { ...sinDiferencias, disponibilidad: 5 } },
          ahora,
        ),
      ),
    ).toBe("CLAVE_REUTILIZADA");
  });

  it("caso 6: una fecha posterior a hoy en Lima se rechaza y no se guarda", async () => {
    const token = await tokenNuevo();
    expect(
      await codigoDe(
        registrarReconciliacion(
          token,
          {
            fecha: "2026-12-10",
            corrioEn: lima("2026-12-09T23:00:00"),
            diferencias: sinDiferencias,
          },
          lima("2026-12-09T23:00:00"),
        ),
      ),
    ).toBe("RECONCILIACION_INVALIDA");
    expect(
      await obtenerDb()
        .select()
        .from(reconciliacionWeb)
        .where(eq(reconciliacionWeb.tokenId, token)),
    ).toEqual([]);
  });
});

describe("avisoReconciliacion: no corrió (caso 3 y 4)", () => {
  it("último del 9: a las 05:59 del 10 nada; a las 06:00 avisa; con el del 10, se apaga", async () => {
    const token = await tokenNuevo();
    const tokens = [token];
    await registrarReconciliacion(
      token,
      { fecha: "2026-12-09", corrioEn: corrida("2026-12-09"), diferencias: sinDiferencias },
      lima("2026-12-09T05:00:00"),
    );
    expect(
      await avisoReconciliacion(operaciones, { tokens, ahora: lima("2026-12-10T05:59:00") }),
    ).toBeNull();
    expect(
      await avisoReconciliacion(operaciones, { tokens, ahora: lima("2026-12-10T06:00:00") }),
    ).toEqual({
      atrasados: [{ nombre: nombres[nombres.length - 1], ultimaFecha: "2026-12-09" }],
      diferencias: null,
    });

    await registrarReconciliacion(
      token,
      { fecha: "2026-12-10", corrioEn: corrida("2026-12-10"), diferencias: sinDiferencias },
      lima("2026-12-10T06:30:00"),
    );
    expect(
      await avisoReconciliacion(operaciones, { tokens, ahora: lima("2026-12-10T06:31:00") }),
    ).toBeNull();
  });

  it("sin informes, o solo de un token desactivado, no avisa", async () => {
    const token = await tokenNuevo();
    const tokens = [token];
    const ahora = lima("2026-12-10T12:00:00");
    expect(await avisoReconciliacion(admin, { tokens, ahora })).toBeNull();

    await registrarReconciliacion(
      token,
      {
        fecha: "2026-12-01",
        corrioEn: corrida("2026-12-01"),
        diferencias: { ...sinDiferencias, precio: 1 },
      },
      lima("2026-12-01T05:00:00"),
    );
    expect(await avisoReconciliacion(admin, { tokens, ahora })).not.toBeNull();
    const nombre = nombres[nombres.length - 1] ?? "";
    await desactivarTokenServicio(nombre);
    expect(await avisoReconciliacion(admin, { tokens, ahora })).toBeNull();
  });
});

describe("avisoReconciliacion: cada token activo por separado (caso 8, 2026-12-11)", () => {
  const informe = (fecha: string) => ({
    fecha,
    corrioEn: corrida(fecha),
    diferencias: sinDiferencias,
  });

  it("uno al día no tapa al otro atrasado; con los dos al día, sin aviso", async () => {
    const alDia = await tokenConNombre();
    const atrasado = await tokenConNombre();
    const tokens = [alDia.id, atrasado.id];
    const ahora = lima("2026-12-10T12:00:00");
    await registrarReconciliacion(alDia.id, informe("2026-12-10"), ahora);
    await registrarReconciliacion(atrasado.id, informe("2026-12-07"), ahora);

    expect(await avisoReconciliacion(operaciones, { tokens, ahora })).toEqual({
      atrasados: [{ nombre: atrasado.nombre, ultimaFecha: "2026-12-07" }],
      diferencias: null,
    });

    await registrarReconciliacion(atrasado.id, informe("2026-12-10"), ahora);
    expect(await avisoReconciliacion(operaciones, { tokens, ahora })).toBeNull();
  });

  it("un token desactivado no cuenta, aunque esté atrasado", async () => {
    const alDia = await tokenConNombre();
    const atrasado = await tokenConNombre();
    const tokens = [alDia.id, atrasado.id];
    const ahora = lima("2026-12-10T12:00:00");
    await registrarReconciliacion(alDia.id, informe("2026-12-10"), ahora);
    await registrarReconciliacion(atrasado.id, informe("2026-12-05"), ahora);
    expect((await avisoReconciliacion(admin, { tokens, ahora }))?.atrasados).toHaveLength(1);

    await desactivarTokenServicio(atrasado.nombre);
    expect(await avisoReconciliacion(admin, { tokens, ahora })).toBeNull();
  });

  it("un token activo que nunca informó avisa solo pasado un día de creado", async () => {
    const nuevo = await tokenConNombre();
    const tokens = [nuevo.id];
    const dia = 86_400_000;
    expect(
      await avisoReconciliacion(admin, { tokens, ahora: new Date(Date.now() + dia - 60_000) }),
    ).toBeNull();
    expect(
      await avisoReconciliacion(admin, { tokens, ahora: new Date(Date.now() + dia + 60_000) }),
    ).toEqual({ atrasados: [{ nombre: nuevo.nombre, ultimaFecha: null }], diferencias: null });
  });
});

describe("marcar como visto (caso 1 y 7)", () => {
  it("la encargada no lo ve ni lo marca; operaciones lo marca, queda en la auditoría y no vuelve", async () => {
    const token = await tokenNuevo();
    const tokens = [token];
    const ahora = lima("2026-12-09T09:00:00");
    for (const [fecha, precio] of [
      ["2026-12-08", 1],
      ["2026-12-09", 3],
    ] as const) {
      await registrarReconciliacion(
        token,
        { fecha, corrioEn: corrida(fecha), diferencias: { ...sinDiferencias, precio } },
        ahora,
      );
    }
    expect(await avisoReconciliacion(encargada, { tokens, ahora })).toBeNull();
    expect(await codigoDe(marcarReconciliacionVista(encargada, { tokens }))).toBe("NO_AUTORIZADO");
    expect((await avisoReconciliacion(operaciones, { tokens, ahora }))?.diferencias).toMatchObject({
      informes: 2,
      total: 4,
      ultimaFecha: "2026-12-09",
    });

    expect(await marcarReconciliacionVista(operaciones, { tokens, ip: "10.0.0.9" })).toEqual({
      marcados: 2,
    });
    expect(await avisoReconciliacion(operaciones, { tokens, ahora })).toBeNull();
    expect(await marcarReconciliacionVista(operaciones, { tokens })).toEqual({ marcados: 0 });

    const [registro] = await obtenerDb()
      .select()
      .from(registroAuditoria)
      .where(
        and(
          eq(registroAuditoria.entidad, "reconciliacion_web"),
          eq(registroAuditoria.usuarioId, operaciones.id),
        ),
      )
      .orderBy(desc(registroAuditoria.fecha))
      .limit(1);
    expect(registro).toMatchObject({
      accion: "modificar",
      ip: "10.0.0.9",
      despues: { vistos: 2, fechas: ["2026-12-08", "2026-12-09"] },
    });
  });

  it("un informe no se modifica ni se borra, ni se vuelve a marcar (trigger y permisos)", async () => {
    const token = await tokenNuevo();
    const { id } = await registrarReconciliacion(
      token,
      {
        fecha: "2026-12-07",
        corrioEn: corrida("2026-12-07"),
        diferencias: { ...sinDiferencias, producto: 1 },
      },
      lima("2026-12-07T05:00:00"),
    );
    const db = obtenerDb();
    await expect(
      db.update(reconciliacionWeb).set({ difProducto: 0 }).where(eq(reconciliacionWeb.id, id)),
    ).rejects.toThrow();
    await expect(
      db.delete(reconciliacionWeb).where(eq(reconciliacionWeb.id, id)),
    ).rejects.toThrow();
    await marcarReconciliacionVista(admin, { tokens: [token] });
    await expect(
      db
        .update(reconciliacionWeb)
        .set({ vistoEn: new Date(), vistoPor: operaciones.id })
        .where(eq(reconciliacionWeb.id, id)),
    ).rejects.toThrow();
  });
});
