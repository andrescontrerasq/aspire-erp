// Crear en pantalla el local virtual de las ventas por chat (docs/modulos/pedidos-mensaje.md, 17.1).
// Solo puede haber uno activo por canal y las demás pruebas usan el de los datos demo: lo que
// necesita desactivarlo corre en una transacción que se deshace.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { almacen, registroAuditoria, caja, local, serie } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cambiarEstadoLocal, crearCaja, crearLocal, crearSerie, type NuevoLocal } from ".";
import { crearLocalEn, crearSerieEn } from "./servicio";

let admin: ActorConDatos;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
});

afterAll(async () => {
  await cerrarDb();
});

class Deshacer extends Error {}
type Tx = Parameters<Parameters<ReturnType<typeof obtenerDb>["transaction"]>[0]>[0];

async function yDeshacer(prueba: (tx: Tx) => Promise<void>): Promise<void> {
  await expect(
    obtenerDb().transaction(async (tx) => {
      await prueba(tx);
      throw new Deshacer();
    }),
  ).rejects.toBeInstanceOf(Deshacer);
}

async function establecimientoLibre(): Promise<string> {
  const usados = new Set(
    (await obtenerDb().select({ c: local.codigoEstablecimientoSunat }).from(local)).map((f) => f.c),
  );
  for (let n = 9999; n > 0; n--) {
    const codigo = String(n).padStart(4, "0");
    if (!usados.has(codigo)) return codigo;
  }
  throw new Error("No quedan códigos de establecimiento.");
}

const codigoNuevo = () => `V${randomBytes(4).toString("hex").toUpperCase()}`;

async function datosDeChat(): Promise<NuevoLocal> {
  return {
    codigo: codigoNuevo(),
    nombre: "Ventas por chat",
    tipo: "virtual",
    canalVirtual: "chat",
    direccion: "Av. Prueba 123",
    ubigeo: "150101",
    codigoEstablecimientoSunat: await establecimientoLibre(),
  };
}

describe("local virtual de las ventas por chat", () => {
  it("LV-01 y LV-04: nace sin almacén ni caja, con auditoría, y sus series son del local", async () => {
    const datos = await datosDeChat();
    await yDeshacer(async (tx) => {
      await tx.update(local).set({ activo: false }).where(eq(local.canalVirtual, "chat"));
      const id = await crearLocalEn(tx, admin, datos, null);

      const [creado] = await tx.select().from(local).where(eq(local.id, id));
      expect(creado).toMatchObject({ tipo: "virtual", canalVirtual: "chat", activo: true });
      expect(await tx.select().from(almacen).where(eq(almacen.localId, id))).toEqual([]);
      expect(await tx.select().from(caja).where(eq(caja.localId, id))).toEqual([]);
      const [registro] = await tx
        .select()
        .from(registroAuditoria)
        .where(and(eq(registroAuditoria.entidad, "local"), eq(registroAuditoria.entidadId, id)));
      expect(registro).toMatchObject({ accion: "crear", usuarioId: admin.id });

      const sufijo = randomBytes(2).toString("hex").slice(0, 3).toUpperCase();
      const nuevas = [
        ["01", `F${sufijo}`],
        ["03", `B${sufijo}`],
        ["07", `F${sufijo}`],
        ["07", `B${sufijo}`],
      ] as const;
      for (const [tipoDocumento, codigo] of nuevas) {
        await crearSerieEn(tx, admin, id, { tipoDocumento, serie: codigo, cajaId: null }, null);
      }
      const series = await tx.select().from(serie).where(eq(serie.localId, id));
      expect(series).toHaveLength(4);
      expect(series.every((s) => s.cajaId === null && s.ultimoCorrelativo === 0)).toBe(true);
    });
  });

  it("LV-02: con uno activo no se crea otro", async () => {
    const datos = await datosDeChat();
    await expect(crearLocal(admin, datos, null)).rejects.toMatchObject({
      codigo: "CANAL_VIRTUAL_DUPLICADO",
      message: "Ya hay un local activo para las ventas por chat.",
    });
  });

  it("LV-03 y LV-05: no se reactiva con otro activo; no lleva caja ni serie de guías", async () => {
    const datos = await datosDeChat();
    const [inactivo] = await obtenerDb()
      .insert(local)
      .values({ ...datos, activo: false, createdBy: admin.id })
      .returning({ id: local.id });
    const id = inactivo?.id ?? "";
    await expect(cambiarEstadoLocal(admin, id, true, null)).rejects.toMatchObject({
      codigo: "CANAL_VIRTUAL_DUPLICADO",
      message: "Ya hay un local activo para las ventas por chat.",
    });
    expect(await codigoDe(crearCaja(admin, id, { nombre: "Caja 1" }, null))).toBe(
      "CAJA_SOLO_TIENDA",
    );
    expect(
      await codigoDe(
        crearSerie(admin, id, { tipoDocumento: "09", serie: "T999", cajaId: null }, null),
      ),
    ).toBe("SERIE_DESTINO");
  });
});
