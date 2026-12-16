// Recordatorios de temporada contra el PostgreSQL local (docs/modulos/crm.md, sección 13.3; casos
// CS-13 a CS-18 con fechas corridas: la venta es de hoy y el aviso, del año siguiente). Requiere
// `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import { crmTarea, producto, sku, ventaLinea } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { diaEnLima } from "../acceso/vigencia";
import { crearCliente } from "../clientes/servicio-ficha";
import { codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import { registrarContacto } from "./servicio-crm";
import {
  correrRecordatorioAhora,
  correrRecordatorios,
  crearRecordatorio,
} from "./servicio-recordatorios";

const db = () => obtenerDb();
const dni = () => String(10_000_000 + (randomBytes(3).readUIntBE(0, 3) % 89_999_999)).slice(0, 8);

let admin: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let token: string;
let categoriaId: string;
let skuId: string;

/** Hoy en Lima y el mes, para armar una temporada que contenga la venta de hoy. */
const hoy = diaEnLima(new Date());
const anio = Number(hoy.slice(0, 4));
const mes = Number(hoy.slice(5, 7));
/** El 5 de enero del año siguiente, a mediodía de Lima. */
const enero = (a: number, dia = 5) =>
  new Date(`${a}-01-${String(dia).padStart(2, "0")}T12:00:00-05:00`);

beforeAll(async () => {
  const ctx = await prepararPos("it.rec");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  vendedora = ctx.vendedora;
  token = (await cajaLista()).token;
  skuId = await skuConStock({ precio: "80.00", stock: 50, costo: "20" });
  const [p] = await db()
    .select({ categoriaId: producto.categoriaId })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(eq(sku.id, skuId));
  categoriaId = p!.categoriaId;
});

async function clienteQueCompro(datos: { marketing?: boolean } = {}) {
  const c = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dni(),
    nombre: `ROSA IT REC ${randomBytes(2).toString("hex")}`,
    telefono: "987654321",
    email: null,
    direccion: null,
    aceptaMarketing: datos.marketing ?? true,
  });
  const v = await registrarVenta(
    vendedora,
    token,
    ventaSimple(skuId, 1, "80.00", { clienteId: c.id }),
    null,
  );
  return { id: c.id, ventaId: v.ventaId };
}

async function recordatorio(extra: { avisoMes?: number; avisoDia?: number } = {}) {
  return crearRecordatorio(admin, {
    nombre: `Temporada IT ${randomBytes(2).toString("hex")}`,
    categorias: [categoriaId],
    mesDesde: mes,
    mesHasta: mes,
    avisoDia: extra.avisoDia ?? 1,
    avisoMes: extra.avisoMes ?? 1,
    diasParaHacer: 14,
    roles: ["vendedora", "encargada"],
    plantilla: "Hola {nombre}, ya llegó la nueva temporada a {tienda}.",
  });
}

const tareasDe = (recordatorioId: string, clienteId: string) =>
  db()
    .select()
    .from(crmTarea)
    .where(and(eq(crmTarea.recordatorioId, recordatorioId), eq(crmTarea.clienteId, clienteId)));

describe("corrida anual (S11 y S12)", () => {
  it("CS-13 y CS-17: crea la tarea con su mensaje y fecha límite, una sola vez por año", async () => {
    const rosa = await clienteQueCompro();
    const sinMarketing = await clienteQueCompro({ marketing: false });
    const r = await recordatorio();
    await correrRecordatorios(enero(anio + 1));
    const [t] = await tareasDe(r.id, rosa.id);
    expect(t).toMatchObject({
      origen: "recordatorio",
      recordatorioAnio: anio + 1,
      venceEl: `${anio + 1}-01-15`,
      estado: "pendiente",
    });
    expect(t?.mensaje).toMatch(/^Hola Rosa, ya llegó la nueva temporada a /);
    expect(t?.asignadaA).not.toBeNull();
    expect(await tareasDe(r.id, sinMarketing.id)).toHaveLength(0);
    // El día siguiente no repite (CS-17).
    await correrRecordatorios(enero(anio + 1, 6));
    expect(await tareasDe(r.id, rosa.id)).toHaveLength(1);
    // CS-14: al año siguiente, la compra de hace 2 temporadas aún cuenta.
    await correrRecordatorios(enero(anio + 2));
    expect(await tareasDe(r.id, rosa.id)).toHaveLength(2);
  });

  it("CS-15: tres años después la compra ya no cuenta", async () => {
    const rosa = await clienteQueCompro();
    const r = await recordatorio();
    await correrRecordatorios(enero(anio + 3));
    expect(await tareasDe(r.id, rosa.id)).toHaveLength(0);
  });

  it("CS-16: lo devuelto por completo no cuenta", async () => {
    const rosa = await clienteQueCompro();
    const [linea] = await db()
      .select({ id: ventaLinea.id })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, rosa.ventaId));
    await registrarDevolucion(
      encargada,
      token,
      {
        ventaId: rosa.ventaId,
        lineas: [{ ventaLineaId: linea!.id, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    const r = await recordatorio();
    await correrRecordatorios(enero(anio + 1));
    expect(await tareasDe(r.id, rosa.id)).toHaveLength(0);
  });

  it("CS-18: contactado hace poco (dentro de la pausa) no entra", async () => {
    const rosa = await clienteQueCompro();
    await registrarContacto(admin, { clienteId: rosa.id, resultado: "escrito" }, null);
    const r = await recordatorio();
    // Corre con la fecha de hoy («Correr ahora»): el contacto es de hoy.
    await correrRecordatorioAhora(admin, r.id);
    expect(await tareasDe(r.id, rosa.id)).toHaveLength(0);
  });

  it("«Correr ahora» una vez por año y solo admin", async () => {
    const r = await recordatorio();
    await correrRecordatorioAhora(admin, r.id);
    expect(await codigoDe(correrRecordatorioAhora(admin, r.id))).toBe("RECORDATORIO_YA_CORRIO");
    expect(await codigoDe(correrRecordatorioAhora(encargada, r.id))).toBe("NO_AUTORIZADO");
  });

  it("S12: creado después del aviso de este año, la corrida diaria lo deja para el próximo", async () => {
    const rosa = await clienteQueCompro();
    // Aviso el 1 de enero: ya pasó este año (el recordatorio se creó hoy).
    const r = await recordatorio();
    await correrRecordatorios(new Date());
    expect(await tareasDe(r.id, rosa.id)).toHaveLength(0);
  });

  it("valida categoría o marca y fechas", async () => {
    expect(
      await codigoDe(
        crearRecordatorio(admin, {
          nombre: "Sin nada",
          mesDesde: 2,
          mesHasta: 3,
          avisoDia: 20,
          avisoMes: 1,
          roles: ["vendedora"],
          plantilla: "Hola",
        }),
      ),
    ).toBe("RECORDATORIO_INVALIDO");
    expect(
      await codigoDe(
        crearRecordatorio(admin, {
          nombre: "Abril 31",
          categorias: [categoriaId],
          mesDesde: 2,
          mesHasta: 3,
          avisoDia: 31,
          avisoMes: 4,
          roles: ["vendedora"],
          plantilla: "Hola",
        }),
      ),
    ).toBe("RECORDATORIO_INVALIDO");
  });
});
