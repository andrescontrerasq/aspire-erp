// Tareas de seguimiento del CRM contra el PostgreSQL local (docs/modulos/crm.md, sección 13; casos
// CS-01, CS-03 a CS-05, CS-07 a CS-09 y S28). Requiere `pnpm db:migrate`, `pnpm db:seed:demo` y
// `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import { cliente, clienteContacto, crmTarea } from "@aspire/db/schema";
import { eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { obtenerActor, prepararUsuarioDePrueba, type ActorConDatos } from "../acceso/servicio";
import { crearCliente } from "../clientes/servicio-ficha";
import { fusionarClientes } from "../clientes/servicio-fusion";
import { codigoDe } from "../pruebas/integracion";
import { prepararPos } from "../pruebas/pos";
import {
  cerrarTarea,
  crearTareaManual,
  descartarTarea,
  listarTareas,
  reasignarTarea,
} from "./servicio-tareas";

const db = () => obtenerDb();
const dni = () => String(10_000_000 + (randomBytes(3).readUIntBE(0, 3) % 89_999_999)).slice(0, 8);
const MANANA = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

let admin: ActorConDatos;
let encargadaTda2: ActorConDatos;
let vendedoraTda2: ActorConDatos;
let vendedoraTda1: ActorConDatos;
let tienda2: string;

async function usuario(nombre: string, rol: "vendedora" | "encargada", local: string) {
  const id = await prepararUsuarioDePrueba({
    nombre,
    usuario: nombre.toLowerCase().replaceAll(" ", "."),
    rol,
    locales: [],
    localesPorCodigo: [local],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const actor = await obtenerActor(id);
  if (!actor) throw new Error(`No se creó ${nombre}.`);
  return actor;
}

beforeAll(async () => {
  const ctx = await prepararPos("it.tar");
  admin = ctx.admin;
  encargadaTda2 = ctx.encargada1;
  tienda2 = ctx.tienda2;
  vendedoraTda2 = await usuario("IT TAR vendedora TDA2", "vendedora", "TDA2");
  vendedoraTda1 = await usuario("IT TAR vendedora TDA1", "vendedora", "TDA1");
  expect(encargadaTda2.locales).toContain(tienda2);
});

async function ficha(datos: { marketing?: boolean; telefono?: string } = {}) {
  const c = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dni(),
    nombre: `IT TAREA ${randomBytes(3).toString("hex")}`,
    telefono: datos.telefono ?? "987654321",
    email: null,
    direccion: null,
    aceptaMarketing: datos.marketing ?? true,
  });
  return c.id;
}

const tareaDe = async (id: string) =>
  (await db().select().from(crmTarea).where(eq(crmTarea.id, id)))[0];

/** Una tarea de campaña o recordatorio no se crea por esta vía: se inserta como lo hará la 8.3c-2. */
async function tareaDeRecordatorio(clienteId: string, asignadaA: string) {
  const [r] = await db().execute<{ id: string }>(sql`
    insert into erp.crm_recordatorio (nombre, categorias, mes_desde, mes_hasta, aviso_dia, aviso_mes,
      roles, plantilla, created_by)
    values ('IT temporada', array[gen_random_uuid()], 2, 3, 20, 1, array['vendedora'],
      'Hola {nombre}', ${admin.id}) returning id`);
  const [t] = await db()
    .insert(crmTarea)
    .values({
      clienteId,
      asignadaA,
      localId: tienda2,
      origen: "recordatorio",
      recordatorioId: r!.id,
      recordatorioAnio: 2027,
      motivo: "Vuelta al cole",
      mensaje: "Hola, ¿necesitas zapatillas para el cole?",
      venceEl: MANANA,
    })
    .returning({ id: crmTarea.id });
  return t!.id;
}

describe("crear y listar (S2 y S9)", () => {
  it("CS-01: la encargada crea una manual para un cliente sin marketing; se avisa en la lista", async () => {
    const c = await ficha({ marketing: false });
    const { id } = await crearTareaManual(encargadaTda2, {
      clienteId: c,
      motivo: "Avisar que llegó la talla 42",
      venceEl: MANANA,
    });
    const t = await tareaDe(id);
    expect(t).toMatchObject({
      origen: "manual",
      estado: "pendiente",
      asignadaA: encargadaTda2.id,
      localId: tienda2,
    });
    const mias = await listarTareas(encargadaTda2, { clienteId: c });
    expect(mias).toHaveLength(1);
    expect(mias[0]).toMatchObject({ sinMarketing: true, vencida: false });
    expect(mias[0]?.enlaceWhatsapp).toMatch(/^https:\/\/wa\.me\/51987654321\?text=/);
  });

  it("CS-02: motivo corto y fecha pasada se rechazan", async () => {
    const c = await ficha();
    expect(
      await codigoDe(
        crearTareaManual(encargadaTda2, { clienteId: c, motivo: "Hola", venceEl: MANANA }),
      ),
    ).toBe("MOTIVO_TAREA_INVALIDO");
    expect(
      await codigoDe(
        crearTareaManual(encargadaTda2, {
          clienteId: c,
          motivo: "Avisar talla 42",
          venceEl: "2020-01-01",
        }),
      ),
    ).toBe("FECHA_INVALIDA");
  });

  it("la vendedora no crea tareas para otra persona", async () => {
    const c = await ficha();
    expect(
      await codigoDe(
        crearTareaManual(vendedoraTda2, {
          clienteId: c,
          motivo: "Avisar talla 42",
          venceEl: MANANA,
          asignadaA: encargadaTda2.id,
        }),
      ),
    ).toBe("NO_AUTORIZADO");
  });

  it("CS-08: la vendedora ve solo sus tareas, con el enlace, sin totales", async () => {
    const c = await ficha();
    const { id } = await crearTareaManual(encargadaTda2, {
      clienteId: c,
      motivo: "Ofrecer las zapatillas nuevas",
      venceEl: MANANA,
      asignadaA: vendedoraTda2.id,
    });
    const mias = await listarTareas(vendedoraTda2);
    const fila = mias.find((f) => f.id === id);
    expect(fila?.enlaceWhatsapp).toContain("wa.me/51987654321");
    expect(Object.keys(fila ?? {})).not.toContain("totalComprado");
    expect(mias.every((f) => f.asignadaA === vendedoraTda2.id)).toBe(true);
    expect(await codigoDe(listarTareas(vendedoraTda2, { vista: "equipo" }))).toBe("NO_AUTORIZADO");
  });
});

describe("cerrar (S4 a S6)", () => {
  it("CS-03: cerrar con «Respondió» crea el contacto y deja la tarea hecha con él", async () => {
    const c = await ficha();
    const { id } = await crearTareaManual(encargadaTda2, {
      clienteId: c,
      motivo: "Avisar talla 42",
      venceEl: MANANA,
    });
    const r = await cerrarTarea(encargadaTda2, id, {
      resultado: "respondio",
      nota: "Viene el sábado",
    });
    const t = await tareaDe(id);
    expect(t).toMatchObject({
      estado: "hecha",
      contactoId: r.contactoId,
      cerradaPor: encargadaTda2.id,
    });
    const [k] = await db()
      .select()
      .from(clienteContacto)
      .where(eq(clienteContacto.id, r.contactoId));
    expect(k).toMatchObject({ clienteId: c, resultado: "respondio", localId: tienda2 });
  });

  it("CS-04: «Pidió no recibir mensajes» descarta la de recordatorio y deja la manual", async () => {
    const c = await ficha();
    const manual = await crearTareaManual(encargadaTda2, {
      clienteId: c,
      motivo: "Avisar talla 42",
      venceEl: MANANA,
    });
    const otraManual = await crearTareaManual(encargadaTda2, {
      clienteId: c,
      motivo: "Llamar por el pedido",
      venceEl: MANANA,
    });
    const temporada = await tareaDeRecordatorio(c, encargadaTda2.id);
    const r = await cerrarTarea(encargadaTda2, manual.id, { resultado: "no_contactar" });
    expect(r.descartadas).toBe(1);
    expect(await tareaDe(temporada)).toMatchObject({ estado: "descartada" });
    expect(await tareaDe(otraManual.id)).toMatchObject({ estado: "pendiente" });
    const [f] = await db()
      .select({ acepta: cliente.aceptaMarketing })
      .from(cliente)
      .where(eq(cliente.id, c));
    expect(f?.acepta).toBe(false);
  });

  it("CS-05: una tarea hecha no se cierra otra vez; la base tampoco deja cambiarla", async () => {
    const c = await ficha();
    const { id } = await crearTareaManual(encargadaTda2, {
      clienteId: c,
      motivo: "Avisar talla 42",
      venceEl: MANANA,
    });
    await cerrarTarea(encargadaTda2, id, { resultado: "escrito" });
    expect(await codigoDe(cerrarTarea(encargadaTda2, id, { resultado: "respondio" }))).toBe(
      "TAREA_CERRADA",
    );
    expect(await codigoDe(descartarTarea(encargadaTda2, id, "Ya no hace falta"))).toBe(
      "TAREA_CERRADA",
    );
    await expect(
      db().update(crmTarea).set({ asignadaA: admin.id }).where(eq(crmTarea.id, id)),
    ).rejects.toThrow();
  });

  it("descartar pide motivo y queda descartada", async () => {
    const c = await ficha();
    const { id } = await crearTareaManual(encargadaTda2, {
      clienteId: c,
      motivo: "Avisar talla 42",
      venceEl: MANANA,
    });
    expect(await codigoDe(descartarTarea(encargadaTda2, id, "no"))).toBe("MOTIVO_TAREA_INVALIDO");
    await descartarTarea(encargadaTda2, id, "La talla no llegó");
    expect(await tareaDe(id)).toMatchObject({
      estado: "descartada",
      motivoDescarte: "La talla no llegó",
    });
  });
});

describe("quién toca qué (CS-07 y CS-09)", () => {
  it("CS-07: una vendedora no cierra la tarea de otra", async () => {
    const c = await ficha();
    const { id } = await crearTareaManual(admin, {
      clienteId: c,
      motivo: "Ofrecer novedades",
      venceEl: MANANA,
      asignadaA: vendedoraTda1.id,
      localId: vendedoraTda1.locales[0] ?? null,
    });
    expect(await codigoDe(cerrarTarea(vendedoraTda2, id, { resultado: "escrito" }))).toBe(
      "NO_AUTORIZADO",
    );
    await cerrarTarea(vendedoraTda1, id, { resultado: "escrito" });
  });

  it("CS-09: la encargada de TDA2 no reasigna a una vendedora de TDA1; dentro de su tienda sí", async () => {
    const c = await ficha();
    const { id } = await crearTareaManual(encargadaTda2, {
      clienteId: c,
      motivo: "Ofrecer novedades",
      venceEl: MANANA,
    });
    expect(await codigoDe(reasignarTarea(encargadaTda2, id, vendedoraTda1.id))).toBe(
      "NO_AUTORIZADO",
    );
    await reasignarTarea(encargadaTda2, id, vendedoraTda2.id);
    expect(await tareaDe(id)).toMatchObject({ asignadaA: vendedoraTda2.id });
    expect(await codigoDe(reasignarTarea(vendedoraTda2, id, encargadaTda2.id))).toBe(
      "NO_AUTORIZADO",
    );
  });
});

describe("fusión (S28)", () => {
  it("las pendientes de la absorbida pasan; si chocan con una de la que queda, se descartan", async () => {
    const a = await ficha();
    const b = await ficha();
    const manualB = await crearTareaManual(encargadaTda2, {
      clienteId: b,
      motivo: "Avisar talla 42",
      venceEl: MANANA,
    });
    const temporadaB = await tareaDeRecordatorio(b, encargadaTda2.id);
    const recordatorio = (await tareaDe(temporadaB))!.recordatorioId!;
    // La que queda ya tiene la del mismo recordatorio y año.
    await db().insert(crmTarea).values({
      clienteId: a,
      asignadaA: encargadaTda2.id,
      localId: tienda2,
      origen: "recordatorio",
      recordatorioId: recordatorio,
      recordatorioAnio: 2027,
      motivo: "Vuelta al cole",
      venceEl: MANANA,
    });
    await fusionarClientes(admin, { origenId: b, destinoId: a, motivo: "DNI mal digitado" });
    expect(await tareaDe(manualB.id)).toMatchObject({ clienteId: a, estado: "pendiente" });
    expect(await tareaDe(temporadaB)).toMatchObject({ clienteId: b, estado: "descartada" });
  });
});
