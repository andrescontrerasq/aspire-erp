// Restricciones y triggers de la migración 0054 (docs/modulos/personalizacion.md, sección 7).
// Son redes de seguridad: los servicios validan antes. Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  almacen,
  caja,
  cliente,
  comprobante,
  local,
  NUMERO_DOCUMENTO_VARIOS,
  pedidoPersonalizacion,
  pedidoPersonalizacionEvento,
  pedidoPersonalizacionLinea,
  serie,
  turnoCaja,
  venta,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, almacenDeLocal } from "../pruebas/integracion";

let vendedora: ActorConDatos;
let localId: string;
let almacenId: string;
let clienteId: string;
let turnoId: string;
let cajaId: string;

beforeAll(async () => {
  vendedora = await actorDemo("demo.vendedora");
  const db = obtenerDb();
  const [tienda] = await db.select({ id: local.id }).from(local).where(eq(local.codigo, "TDA2"));
  if (!tienda) throw new Error("Falta TDA2: corre pnpm db:seed:demo.");
  localId = tienda.id;
  almacenId = await almacenDeLocal("TDA2");
  const [varios] = await db
    .select({ id: cliente.id })
    .from(cliente)
    .where(
      and(eq(cliente.tipoDocumento, "0"), eq(cliente.numeroDocumento, NUMERO_DOCUMENTO_VARIOS)),
    );
  if (!varios) throw new Error("Falta el cliente VARIOS: corre pnpm db:seed.");
  clienteId = varios.id;
  const [c] = await db
    .insert(caja)
    .values({ localId, nombre: `Caja PZ ${sufijo()}`, createdBy: vendedora.id })
    .returning({ id: caja.id });
  if (!c) throw new Error("No se creó la caja.");
  cajaId = c.id;
  const [t] = await db
    .insert(turnoCaja)
    .values({ cajaId, abiertoPor: vendedora.id, fondoInicial: "100.00" })
    .returning({ id: turnoCaja.id });
  if (!t) throw new Error("No se abrió el turno.");
  turnoId = t.id;
});

afterAll(async () => {
  await cerrarDb();
});

const sufijo = () => randomBytes(3).toString("hex").toUpperCase();

async function rechazo(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    let actual: unknown = error;
    while (actual instanceof Error) {
      const datos = actual as { constraint_name?: string; code?: string };
      if (datos.constraint_name) return datos.constraint_name;
      if (datos.code === "42501") return "registro_protegido";
      actual = actual.cause;
    }
    return String(error);
  }
}

function datosVenta(extra: Partial<typeof venta.$inferInsert> = {}) {
  return {
    localId,
    cajaId,
    turnoCajaId: turnoId,
    almacenId,
    clienteId,
    vendedoraId: vendedora.id,
    tipoComprobante: "03" as const,
    baseImponible: "33.90",
    igv: "6.10",
    total: "40.00",
    createdBy: vendedora.id,
    ...extra,
  };
}

async function ventaAnticipo(): Promise<string> {
  const [v] = await obtenerDb()
    .insert(venta)
    .values(datosVenta({ tipo: "anticipo" }))
    .returning({ id: venta.id });
  if (!v) throw new Error("No se creó la venta.");
  return v.id;
}

async function crearSerie(): Promise<string> {
  const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  for (let intento = 0; intento < 20; intento++) {
    const letras = [...randomBytes(3)].map((b) => ALFABETO[b % ALFABETO.length]).join("");
    const [fila] = await obtenerDb()
      .insert(serie)
      .values({
        localId,
        cajaId,
        tipoDocumento: "03",
        serie: `B${letras}`,
        createdBy: vendedora.id,
      })
      .onConflictDoNothing()
      .returning({ id: serie.id, serie: serie.serie });
    if (fila) return fila.id;
  }
  throw new Error("No se creó la serie.");
}

function datosPedido(ventaAnticipoId: string) {
  return {
    localId,
    clienteId,
    fechaPrometida: "2026-12-24",
    atendioId: vendedora.id,
    total: "79.90",
    adelanto: "40.00",
    ventaAnticipoId,
    createdBy: vendedora.id,
  };
}

describe("almacén Personalización", () => {
  it("uno por tienda y siempre con local", async () => {
    const db = obtenerDb();
    const [existente] = await db
      .select({ id: almacen.id })
      .from(almacen)
      .where(and(eq(almacen.localId, localId), eq(almacen.tipo, "personalizacion")));
    if (!existente) {
      await db
        .insert(almacen)
        .values({ localId, nombre: "Personalización", tipo: "personalizacion" });
    }
    expect(
      await rechazo(
        db.insert(almacen).values({ localId, nombre: `Otra ${sufijo()}`, tipo: "personalizacion" }),
      ),
    ).toBe("almacen_una_personalizacion_por_local");
    expect(
      await rechazo(
        db
          .insert(almacen)
          .values({ localId: null, nombre: `Sin local ${sufijo()}`, tipo: "personalizacion" }),
      ),
    ).toBe("almacen_local_segun_tipo");
  });
});

describe("venta de anticipo y venta final", () => {
  it("el anticipo no apunta a otro anticipo; la final no descuenta más que su total", async () => {
    const anticipo = await ventaAnticipo();
    const db = obtenerDb();
    expect(
      await rechazo(
        db
          .insert(venta)
          .values(
            datosVenta({ tipo: "anticipo", anticipoVentaId: anticipo, totalAnticipo: "40.00" }),
          ),
      ),
    ).toBe("venta_anticipo_valido");
    expect(
      await rechazo(
        db.insert(venta).values(datosVenta({ anticipoVentaId: anticipo, totalAnticipo: "40.01" })),
      ),
    ).toBe("venta_anticipo_valido");
    expect(await rechazo(db.insert(venta).values(datosVenta({ totalAnticipo: "10.00" })))).toBe(
      "venta_anticipo_valido",
    );
  });

  it("un anticipo tiene una sola venta final", async () => {
    const anticipo = await ventaAnticipo();
    const db = obtenerDb();
    const final = datosVenta({
      anticipoVentaId: anticipo,
      totalAnticipo: "40.00",
      baseImponible: "67.71",
      igv: "12.19",
      total: "79.90",
    });
    expect(await rechazo(db.insert(venta).values(final))).toBeUndefined();
    expect(await rechazo(db.insert(venta).values(final))).toBe("venta_un_final_por_anticipo");
  });

  it("PZ-13: el comprobante final sale en 0.00 solo si regulariza un anticipo", async () => {
    const anticipo = await ventaAnticipo();
    const db = obtenerDb();
    const serieId = await crearSerie();
    const [compAnticipo] = await db
      .insert(comprobante)
      .values({
        tipoDocumento: "03",
        serieId,
        serie: "B001",
        correlativo: 1,
        fechaEmision: "2026-12-17",
        ventaId: anticipo,
        clienteTipoDocumento: "0",
        clienteNumeroDocumento: NUMERO_DOCUMENTO_VARIOS,
        clienteNombre: "VARIOS",
        baseImponible: "33.90",
        igv: "6.10",
        total: "40.00",
        createdBy: vendedora.id,
      })
      .returning({ id: comprobante.id });
    if (!compAnticipo) throw new Error("No se creó el comprobante.");
    const [final] = await db
      .insert(venta)
      .values(datosVenta({ anticipoVentaId: anticipo, totalAnticipo: "40.00" }))
      .returning({ id: venta.id });
    if (!final) throw new Error("No se creó la venta final.");
    const base = {
      tipoDocumento: "03" as const,
      serieId,
      serie: "B001",
      fechaEmision: "2026-12-17",
      ventaId: final.id,
      clienteTipoDocumento: "0" as const,
      clienteNumeroDocumento: NUMERO_DOCUMENTO_VARIOS,
      clienteNombre: "VARIOS",
      baseImponible: "0.00",
      igv: "0.00",
      total: "0.00",
      createdBy: vendedora.id,
    };
    expect(await rechazo(db.insert(comprobante).values({ ...base, correlativo: 2 }))).toBe(
      "comprobante_total_positivo",
    );
    expect(
      await rechazo(
        db.insert(comprobante).values({ ...base, correlativo: 3, totalAnticipo: "40.00" }),
      ),
    ).toBe("comprobante_total_anticipo");
    expect(
      await rechazo(
        db.insert(comprobante).values({
          ...base,
          correlativo: 4,
          totalAnticipo: "40.00",
          anticipoComprobanteId: compAnticipo.id,
        }),
      ),
    ).toBeUndefined();
  });
});

describe("pedido de personalización", () => {
  it("el adelanto es al menos la mitad y no pasa del total", async () => {
    const db = obtenerDb();
    expect(
      await rechazo(
        db
          .insert(pedidoPersonalizacion)
          .values({ ...datosPedido(await ventaAnticipo()), adelanto: "39.90" }),
      ),
    ).toBe("pedido_personalizacion_montos");
    expect(
      await rechazo(
        db
          .insert(pedidoPersonalizacion)
          .values({ ...datosPedido(await ventaAnticipo()), adelanto: "80.00" }),
      ),
    ).toBe("pedido_personalizacion_montos");
  });

  it("listo exige el costo; cerrado no cambia y nada se borra", async () => {
    const db = obtenerDb();
    const [p] = await db
      .insert(pedidoPersonalizacion)
      .values(datosPedido(await ventaAnticipo()))
      .returning({ id: pedidoPersonalizacion.id, numero: pedidoPersonalizacion.numero });
    if (!p) throw new Error("No se creó el pedido.");
    expect(p.numero).toMatch(/^PZ-\d{6}$/);
    expect(
      await rechazo(
        db
          .update(pedidoPersonalizacion)
          .set({ estado: "listo", listoEn: new Date() })
          .where(eq(pedidoPersonalizacion.id, p.id)),
      ),
    ).toBe("pedido_personalizacion_en_taller");
    expect(
      await rechazo(db.delete(pedidoPersonalizacion).where(eq(pedidoPersonalizacion.id, p.id))),
    ).toBe("registro_protegido");
    await db
      .update(pedidoPersonalizacion)
      .set({
        estado: "cancelado",
        cerradoEn: new Date(),
        cerradoPor: vendedora.id,
        motivoCierre: "Prueba",
      })
      .where(eq(pedidoPersonalizacion.id, p.id));
    expect(
      await rechazo(
        db
          .update(pedidoPersonalizacion)
          .set({ fechaPrometida: "2026-12-31" })
          .where(eq(pedidoPersonalizacion.id, p.id)),
      ),
    ).toBe("registro_protegido");
  });

  it("de las líneas solo cambia el detalle; la prenda de la clienta no se cobra", async () => {
    const db = obtenerDb();
    const [p] = await db
      .insert(pedidoPersonalizacion)
      .values(datosPedido(await ventaAnticipo()))
      .returning({ id: pedidoPersonalizacion.id });
    if (!p) throw new Error("No se creó el pedido.");
    const prendaCliente = {
      pedidoId: p.id,
      orden: 1,
      tipo: "prenda_cliente" as const,
      descripcion: "Camiseta del club",
      cantidad: 1,
      total: "0.00",
    };
    expect(
      await rechazo(
        db.insert(pedidoPersonalizacionLinea).values({ ...prendaCliente, total: "10.00" }),
      ),
    ).toBe("pedido_personalizacion_linea_segun_tipo");
    const [l] = await db
      .insert(pedidoPersonalizacionLinea)
      .values(prendaCliente)
      .returning({ id: pedidoPersonalizacionLinea.id });
    if (!l) throw new Error("No se creó la línea.");
    await db
      .update(pedidoPersonalizacionLinea)
      .set({ detalle: "10 RIVERA" })
      .where(eq(pedidoPersonalizacionLinea.id, l.id));
    expect(
      await rechazo(
        db
          .update(pedidoPersonalizacionLinea)
          .set({ cantidad: 2 })
          .where(eq(pedidoPersonalizacionLinea.id, l.id)),
      ),
    ).toBe("registro_protegido");
  });

  it("el historial solo se inserta", async () => {
    const db = obtenerDb();
    const [p] = await db
      .insert(pedidoPersonalizacion)
      .values(datosPedido(await ventaAnticipo()))
      .returning({ id: pedidoPersonalizacion.id });
    if (!p) throw new Error("No se creó el pedido.");
    const [e] = await db
      .insert(pedidoPersonalizacionEvento)
      .values({
        pedidoId: p.id,
        accion: "registrar",
        estadoNuevo: "registrado",
        usuarioId: vendedora.id,
      })
      .returning({ id: pedidoPersonalizacionEvento.id });
    if (!e) throw new Error("No se creó el evento.");
    expect(
      await rechazo(
        db
          .update(pedidoPersonalizacionEvento)
          .set({ motivo: "x" })
          .where(eq(pedidoPersonalizacionEvento.id, e.id)),
      ),
    ).toBe("registro_protegido");
  });
});
