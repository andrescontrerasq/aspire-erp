// Locales de recojo para la tienda web contra PostgreSQL (docs/modulos/recojo-tienda.md, casos RC).
// La prueba crea su propia tienda: desactivar TDA1 o TDA2 rompería las que corren a la vez.
// La lectura se hace con el rol `aspire_api`: una columna sin permiso haría fallar la consulta.
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { local, registroAuditoria } from "@aspire/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { cambiarEstadoLocal, editarLocal } from "../maestros";
import { prepararPos } from "../pruebas/pos";
import { crearTiendaDePrueba, DATOS_TIENDA } from "../pruebas/tienda";
import { localesDeRecojo } from "./servicio-locales";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const urlApp = process.env.DATABASE_URL;
const HORARIO = "Lun a sáb de 10:00 a 20:00";
const datos = DATOS_TIENDA;
let admin: ActorConDatos;
let encargada: ActorConDatos;
let propia = "";

async function comoApi() {
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
}
async function comoApp() {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
}

async function horarioGuardado(id: string): Promise<string | null | undefined> {
  const [fila] = await obtenerDb()
    .select({ horario: local.horarioAtencion })
    .from(local)
    .where(eq(local.id, id));
  return fila?.horario;
}

async function idDe(codigo: string): Promise<string> {
  const [fila] = await obtenerDb()
    .select({ id: local.id })
    .from(local)
    .where(eq(local.codigo, codigo));
  if (!fila) throw new Error(`Falta ${codigo}: corre pnpm db:seed:demo.`);
  return fila.id;
}

beforeAll(async () => {
  ({ admin, encargada1: encargada } = await prepararPos("it.recojo"));
  propia = (await crearTiendaDePrueba(admin)).id;
});

afterAll(async () => {
  await comoApp();
  if (propia) await cambiarEstadoLocal(admin, propia, false, null);
  await cerrarDb();
});

describe("horario de la tienda", () => {
  it("RC-11: el admin lo guarda y la auditoría lleva el antes y el después", async () => {
    await editarLocal(admin, propia, { ...datos, horarioAtencion: HORARIO }, null);
    expect(await horarioGuardado(propia)).toBe(HORARIO);
    const [fila] = await obtenerDb()
      .select({ antes: registroAuditoria.antes, despues: registroAuditoria.despues })
      .from(registroAuditoria)
      .where(
        and(eq(registroAuditoria.entidadId, propia), eq(registroAuditoria.accion, "modificar")),
      )
      .orderBy(desc(registroAuditoria.id))
      .limit(1);
    expect(fila?.antes).toMatchObject({ horarioAtencion: null });
    expect(fila?.despues).toMatchObject({ horarioAtencion: HORARIO });
  });

  it("RC-12: 201 caracteres se rechazan y no cambia nada", async () => {
    await expect(
      editarLocal(admin, propia, { ...datos, horarioAtencion: "x".repeat(201) }, null),
    ).rejects.toThrow();
    expect(await horarioGuardado(propia)).toBe(HORARIO);
  });

  it("editar sin mandar el horario no lo borra", async () => {
    await editarLocal(admin, propia, datos, null);
    expect(await horarioGuardado(propia)).toBe(HORARIO);
  });

  it("RC-13: solo espacios se guarda como null", async () => {
    await editarLocal(admin, propia, { ...datos, horarioAtencion: "   " }, null);
    expect(await horarioGuardado(propia)).toBeNull();
  });

  it("RC-14: la encargada no edita el local", async () => {
    await expect(
      editarLocal(encargada, propia, { ...datos, horarioAtencion: HORARIO }, null),
    ).rejects.toMatchObject({ name: "ErrorNoAutorizado" });
    expect(await horarioGuardado(propia)).toBeNull();
  });

  it("el almacén central no lleva horario", async () => {
    const central = await idDe("CEN");
    await expect(
      editarLocal(admin, central, { ...datos, horarioAtencion: HORARIO }, null),
    ).rejects.toMatchObject({ codigo: "HORARIO_SOLO_TIENDA" });
    expect(await horarioGuardado(central)).toBeNull();
  });
});

describe("localesDeRecojo con el rol aspire_api", () => {
  it("RC-01: las tiendas activas por código; ni el central ni los virtuales", async () => {
    const [tda1, tda2, ...otros] = await Promise.all(
      ["TDA1", "TDA2", "CEN", "VIRTUAL", "WEB"].map(idDe),
    );
    await comoApi();
    const ids = (await localesDeRecojo()).map((l) => l.id);
    expect(ids.filter((id) => id === tda1 || id === tda2)).toEqual([tda1, tda2]);
    for (const id of otros) expect(ids).not.toContain(id);
  });

  it("RC-04 y RC-05: horario null si está vacío; si no, el texto exacto", async () => {
    const mia = async () => (await localesDeRecojo()).find((l) => l.id === propia);
    expect(await mia()).toEqual({ id: propia, ...datos, horario: null });
    await comoApp();
    await editarLocal(admin, propia, { ...datos, horarioAtencion: HORARIO }, null);
    await comoApi();
    expect(await mia()).toEqual({ id: propia, ...datos, horario: HORARIO });
  });

  it("RC-02: una tienda desactivada no sale", async () => {
    await comoApp();
    await cambiarEstadoLocal(admin, propia, false, null);
    await comoApi();
    expect((await localesDeRecojo()).map((l) => l.id)).not.toContain(propia);
  });
});
