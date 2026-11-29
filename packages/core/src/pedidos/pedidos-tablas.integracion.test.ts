// Restricciones y triggers de las tablas de los pedidos por mensaje contra PostgreSQL
// (docs/modulos/pedidos-mensaje.md, sección 11; migración 0024). Son redes de seguridad: los
// servicios (B2) validan antes. Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  almacen,
  caja,
  cliente,
  local,
  NUMERO_DOCUMENTO_VARIOS,
  pedidoMensaje,
  pedidoMensajeEstado,
  pedidoMensajeLinea,
  pedidoMensajePago,
  reservaStock,
  serie,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, almacenDeLocal, crearSkuDePrueba } from "../pruebas/integracion";

let online: ActorConDatos;
let gerente: ActorConDatos;
let encargada: ActorConDatos;
let localId: string;
let almacenId: string;
let clienteId: string;
let skuId: string;

beforeAll(async () => {
  online = await actorDemo("demo.ventas_online");
  gerente = await actorDemo("demo.gerente");
  encargada = await actorDemo("demo.encargada");
  const db = obtenerDb();
  const [tienda] = await db.select({ id: local.id }).from(local).where(eq(local.codigo, "TDA1"));
  if (!tienda) throw new Error("Falta TDA1: corre pnpm db:seed:demo.");
  localId = tienda.id;
  almacenId = await almacenDeLocal("TDA1");
  const [varios] = await db
    .select({ id: cliente.id })
    .from(cliente)
    .where(
      and(eq(cliente.tipoDocumento, "0"), eq(cliente.numeroDocumento, NUMERO_DOCUMENTO_VARIOS)),
    );
  if (!varios) throw new Error("Falta el cliente VARIOS: corre pnpm db:seed.");
  clienteId = varios.id;
  skuId = await crearSkuDePrueba(encargada.id);
});

afterAll(async () => {
  await cerrarDb();
});

/** La restricción o el mensaje del trigger que rechazó la operación (o `undefined` si pasó). */
async function rechazo(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    let actual: unknown = error;
    while (actual instanceof Error) {
      const datos = actual as { constraint_name?: string; code?: string; message: string };
      if (datos.constraint_name) return datos.constraint_name;
      if (datos.code === "42501" || datos.code === "23514") return datos.message;
      actual = actual.cause;
    }
    return String(error);
  }
}

const sufijo = () => randomBytes(3).toString("hex").toUpperCase();

/** Un pedido `nuevo` de recojo en TDA1, armado por la vendedora online. */
async function crearPedido(
  cambios: Partial<typeof pedidoMensaje.$inferInsert> = {},
): Promise<string> {
  const [fila] = await obtenerDb()
    .insert(pedidoMensaje)
    .values({
      canal: "whatsapp",
      tipoComprobante: "03",
      entrega: "recojo",
      localRecojoId: localId,
      almacenOrigenId: almacenId,
      nombre: "Rosa Quispe",
      telefono: "987654321",
      atendidoPor: online.id,
      createdBy: online.id,
      ...cambios,
    })
    .returning({ id: pedidoMensaje.id });
  if (!fila) throw new Error("No se creó el pedido.");
  return fila.id;
}

/** Una línea de S/ 100.00 (base 84.75 + IGV 15.25). */
function linea(pedidoId: string, sku = skuId): typeof pedidoMensajeLinea.$inferInsert {
  return {
    pedidoId,
    skuId: sku,
    cantidad: 2,
    precioLista: "50.00",
    origenPrecio: "base",
    precioUnitario: "50.00",
    valorUnitario: "42.372881",
    baseImponible: "84.75",
    igv: "15.25",
    total: "100.00",
  };
}

const ENVIADO = () => {
  const ahora = new Date();
  return { enviadoAPagoEn: ahora, venceEn: new Date(ahora.getTime() + 3 * 3_600_000) };
};

/** Un pedido con una línea de S/ 100.00, ya enviado a pago. */
async function pedidoEsperandoPago(): Promise<string> {
  const db = obtenerDb();
  const id = await crearPedido({ clienteId });
  await db.insert(pedidoMensajeLinea).values(linea(id));
  await db
    .update(pedidoMensaje)
    .set({ estado: "esperando_pago", ...ENVIADO() })
    .where(eq(pedidoMensaje.id, id));
  return id;
}

const pagoDe = (pedidoId: string, sobre: Partial<typeof pedidoMensajePago.$inferInsert> = {}) => ({
  pedidoId,
  medio: "yape" as const,
  numeroOperacion: `OP${sufijo()}${sufijo()}`,
  monto: "100.00",
  pagadoEn: new Date(),
  confirmadoPor: gerente.id,
  ...sobre,
});

describe("pedido_mensaje: restricciones de la fila", () => {
  it("nace `nuevo`, con número legible PM-", async () => {
    const id = await crearPedido();
    const [p] = await obtenerDb().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, id));
    expect(p?.estado).toBe("nuevo");
    expect(p?.numero).toMatch(/^PM-\d{6}$/);
  });

  it("un despacho exige dirección y distrito, y no lleva local de recojo", async () => {
    const sinDireccion = crearPedido({
      entrega: "despacho",
      localRecojoId: null,
      costoEnvio: "12",
    });
    expect(await rechazo(sinDireccion)).toBe("pedido_entrega_segun_tipo");
    const conLocal = crearPedido({
      entrega: "despacho",
      direccion: "Av. Arequipa 123",
      distrito: "Lince",
      costoEnvio: "12",
    });
    expect(await rechazo(conLocal)).toBe("pedido_entrega_segun_tipo");
    expect(
      await rechazo(
        crearPedido({
          entrega: "despacho",
          localRecojoId: null,
          direccion: "Av. Arequipa 123",
          distrito: "Lince",
          costoEnvio: "12",
        }),
      ),
    ).toBeUndefined();
  });

  it("un recojo exige local y no admite costo de envío", async () => {
    expect(await rechazo(crearPedido({ localRecojoId: null }))).toBe("pedido_entrega_segun_tipo");
    expect(await rechazo(crearPedido({ costoEnvio: "5.00" }))).toBe("pedido_entrega_segun_tipo");
  });

  it("enviado a pago exige cliente, hora de envío y vencimiento", async () => {
    const db = obtenerDb();
    const id = await crearPedido();
    expect(
      await rechazo(
        db.update(pedidoMensaje).set({ estado: "esperando_pago" }).where(eq(pedidoMensaje.id, id)),
      ),
    ).toBe("pedido_cliente_desde_pago");
    expect(
      await rechazo(
        db
          .update(pedidoMensaje)
          .set({ estado: "esperando_pago", clienteId })
          .where(eq(pedidoMensaje.id, id)),
      ),
    ).toBe("pedido_reserva_completa");
  });

  it("cancelado exige motivo, y el motivo solo va con cancelado", async () => {
    const db = obtenerDb();
    const id = await crearPedido();
    expect(
      await rechazo(
        db.update(pedidoMensaje).set({ estado: "cancelado" }).where(eq(pedidoMensaje.id, id)),
      ),
    ).toBe("pedido_cancelacion_con_motivo");
    expect(
      await rechazo(
        db
          .update(pedidoMensaje)
          .set({ motivoCancelacion: "no contestó" })
          .where(eq(pedidoMensaje.id, id)),
      ),
    ).toBe("pedido_cancelacion_con_motivo");
    expect(
      await rechazo(
        db
          .update(pedidoMensaje)
          .set({ estado: "cancelado", motivoCancelacion: "no contestó" })
          .where(eq(pedidoMensaje.id, id)),
      ),
    ).toBeUndefined();
  });
});

describe("pedido_mensaje: transiciones y edición (trigger)", () => {
  it("rechaza una transición inválida (nuevo → pagado)", async () => {
    const id = await crearPedido();
    const r = await rechazo(
      obtenerDb().update(pedidoMensaje).set({ estado: "pagado" }).where(eq(pedidoMensaje.id, id)),
    );
    expect(r).toContain("no es un cambio de estado válido");
  });

  it("permite esperando_pago → vencido → cancelado (pago tardío sin stock)", async () => {
    const db = obtenerDb();
    const id = await pedidoEsperandoPago();
    await db.update(pedidoMensaje).set({ estado: "vencido" }).where(eq(pedidoMensaje.id, id));
    expect(
      await rechazo(
        db
          .update(pedidoMensaje)
          .set({ estado: "cancelado", motivoCancelacion: "pago tardío sin stock" })
          .where(eq(pedidoMensaje.id, id)),
      ),
    ).toBeUndefined();
  });

  it("un cancelado no se reabre", async () => {
    const db = obtenerDb();
    const id = await crearPedido();
    await db
      .update(pedidoMensaje)
      .set({ estado: "cancelado", motivoCancelacion: "prueba" })
      .where(eq(pedidoMensaje.id, id));
    const r = await rechazo(
      db
        .update(pedidoMensaje)
        .set({ estado: "nuevo", motivoCancelacion: null })
        .where(eq(pedidoMensaje.id, id)),
    );
    expect(r).toContain("no es un cambio de estado válido");
  });

  it("un pedido enviado a pago no se edita (se cancela y se crea otro)", async () => {
    const id = await pedidoEsperandoPago();
    const r = await rechazo(
      obtenerDb()
        .update(pedidoMensaje)
        .set({ nombre: "Otra persona" })
        .where(eq(pedidoMensaje.id, id)),
    );
    expect(r).toContain("no se edita");
  });

  it("un pedido nunca se borra", async () => {
    const id = await crearPedido();
    const r = await rechazo(obtenerDb().delete(pedidoMensaje).where(eq(pedidoMensaje.id, id)));
    expect(r).toBeDefined();
  });
});

describe("pedido_mensaje_linea", () => {
  it("un SKU por pedido", async () => {
    const db = obtenerDb();
    const id = await crearPedido();
    await db.insert(pedidoMensajeLinea).values(linea(id));
    expect(await rechazo(db.insert(pedidoMensajeLinea).values(linea(id)))).toBe(
      "pedido_linea_un_sku",
    );
  });

  it("los montos de la línea cuadran", async () => {
    const id = await crearPedido();
    const r = await rechazo(
      obtenerDb()
        .insert(pedidoMensajeLinea)
        .values({ ...linea(id), igv: "15.00" }),
    );
    expect(r).toBe("pedido_linea_montos_cuadran");
  });

  it("se arman y se quitan mientras el pedido está nuevo", async () => {
    const db = obtenerDb();
    const id = await crearPedido();
    await db.insert(pedidoMensajeLinea).values(linea(id));
    await db.delete(pedidoMensajeLinea).where(eq(pedidoMensajeLinea.pedidoId, id));
    const quedan = await db
      .select({ id: pedidoMensajeLinea.id })
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, id));
    expect(quedan).toHaveLength(0);
  });

  it("no se agregan, cambian ni borran después de enviar a pago", async () => {
    const db = obtenerDb();
    const id = await pedidoEsperandoPago();
    const otroSku = await crearSkuDePrueba(encargada.id);
    expect(await rechazo(db.insert(pedidoMensajeLinea).values(linea(id, otroSku)))).toContain(
      "solo cambian mientras está nuevo",
    );
    expect(
      await rechazo(
        db
          .update(pedidoMensajeLinea)
          .set({ cantidad: 5 })
          .where(eq(pedidoMensajeLinea.pedidoId, id)),
      ),
    ).toBeDefined(); // la app no tiene UPDATE sobre las líneas (0024)
    expect(
      await rechazo(db.delete(pedidoMensajeLinea).where(eq(pedidoMensajeLinea.pedidoId, id))),
    ).toContain("solo cambian mientras está nuevo");
  });
});

describe("pedido_mensaje_pago", () => {
  it("acepta el pago exacto confirmado por otra persona", async () => {
    const id = await pedidoEsperandoPago();
    expect(await rechazo(obtenerDb().insert(pedidoMensajePago).values(pagoDe(id)))).toBeUndefined();
  });

  it("el monto debe ser exacto: un céntimo de menos o de más se rechaza", async () => {
    const id = await pedidoEsperandoPago();
    const db = obtenerDb();
    expect(
      await rechazo(db.insert(pedidoMensajePago).values(pagoDe(id, { monto: "99.99" }))),
    ).toContain("debe ser igual al total del pedido");
    expect(
      await rechazo(db.insert(pedidoMensajePago).values(pagoDe(id, { monto: "100.01" }))),
    ).toContain("debe ser igual al total del pedido");
  });

  it("el total incluye el costo de envío", async () => {
    const db = obtenerDb();
    const id = await crearPedido({
      clienteId,
      entrega: "despacho",
      localRecojoId: null,
      direccion: "Av. Arequipa 123",
      distrito: "Lince",
      costoEnvio: "11.80",
    });
    await db.insert(pedidoMensajeLinea).values(linea(id));
    await db
      .update(pedidoMensaje)
      .set({ estado: "esperando_pago", ...ENVIADO() })
      .where(eq(pedidoMensaje.id, id));
    expect(await rechazo(db.insert(pedidoMensajePago).values(pagoDe(id)))).toContain(
      "debe ser igual al total del pedido",
    );
    expect(
      await rechazo(db.insert(pedidoMensajePago).values(pagoDe(id, { monto: "111.80" }))),
    ).toBeUndefined();
  });

  it("quien creó o atendió el pedido no confirma su pago", async () => {
    const id = await pedidoEsperandoPago();
    expect(
      await rechazo(
        obtenerDb()
          .insert(pedidoMensajePago)
          .values(pagoDe(id, { confirmadoPor: online.id })),
      ),
    ).toContain("no confirma su pago");
  });

  it("la confirmación automática no lleva usuario, y la manual sí", async () => {
    const db = obtenerDb();
    const id = await pedidoEsperandoPago();
    expect(
      await rechazo(
        db
          .insert(pedidoMensajePago)
          .values(pagoDe(id, { confirmacion: "manual", confirmadoPor: null })),
      ),
    ).toBe("pedido_pago_confirma_usuario");
    expect(
      await rechazo(
        db
          .insert(pedidoMensajePago)
          .values(pagoDe(id, { confirmacion: "automatico", confirmadoPor: null })),
      ),
    ).toBeUndefined();
  });

  it("el número de operación es único en toda la tabla", async () => {
    const db = obtenerDb();
    const operacion = `OP${sufijo()}${sufijo()}`;
    const a = await pedidoEsperandoPago();
    const b = await pedidoEsperandoPago();
    await db.insert(pedidoMensajePago).values(pagoDe(a, { numeroOperacion: operacion }));
    expect(
      await rechazo(db.insert(pedidoMensajePago).values(pagoDe(b, { numeroOperacion: operacion }))),
    ).toBe("pedido_mensaje_pago_numero_operacion_unique");
  });

  it("un pedido tiene un solo pago, y no se edita ni se borra", async () => {
    const db = obtenerDb();
    const id = await pedidoEsperandoPago();
    await db.insert(pedidoMensajePago).values(pagoDe(id));
    expect(await rechazo(db.insert(pedidoMensajePago).values(pagoDe(id)))).toBe(
      "pedido_mensaje_pago_pedido_id_unique",
    );
    expect(
      await rechazo(
        db
          .update(pedidoMensajePago)
          .set({ monto: "1.00" })
          .where(eq(pedidoMensajePago.pedidoId, id)),
      ),
    ).toBeDefined();
    expect(
      await rechazo(db.delete(pedidoMensajePago).where(eq(pedidoMensajePago.pedidoId, id))),
    ).toBeDefined();
  });

  it("no se confirma el pago de un pedido nuevo", async () => {
    const db = obtenerDb();
    const id = await crearPedido({ clienteId });
    await db.insert(pedidoMensajeLinea).values(linea(id));
    expect(await rechazo(db.insert(pedidoMensajePago).values(pagoDe(id)))).toContain(
      "esperando pago",
    );
  });
});

describe("pedido_mensaje_estado y reserva_stock", () => {
  it("el historial de estados solo se inserta", async () => {
    const db = obtenerDb();
    const id = await crearPedido();
    await db
      .insert(pedidoMensajeEstado)
      .values({ pedidoId: id, estado: "nuevo", usuarioId: online.id });
    expect(
      await rechazo(
        db
          .update(pedidoMensajeEstado)
          .set({ estado: "pagado" })
          .where(eq(pedidoMensajeEstado.pedidoId, id)),
      ),
    ).toBeDefined();
    expect(
      await rechazo(db.delete(pedidoMensajeEstado).where(eq(pedidoMensajeEstado.pedidoId, id))),
    ).toBeDefined();
  });

  const reserva = (origenId: string, sobre: Partial<typeof reservaStock.$inferInsert> = {}) => ({
    origen: "pedido_mensaje" as const,
    origenId,
    skuId,
    almacenId,
    cantidad: 2,
    venceEn: new Date(Date.now() + 3 * 3_600_000),
    ...sobre,
  });

  it("una reserva activa por SKU en cada pedido; vencida o liberada ya no cuenta", async () => {
    const db = obtenerDb();
    const origenId = await crearPedido();
    await db.insert(reservaStock).values(reserva(origenId));
    expect(await rechazo(db.insert(reservaStock).values(reserva(origenId)))).toBe(
      "reserva_una_activa_por_sku",
    );
    await db
      .update(reservaStock)
      .set({ estado: "liberada" })
      .where(eq(reservaStock.origenId, origenId));
    expect(await rechazo(db.insert(reservaStock).values(reserva(origenId)))).toBeUndefined();
  });

  it("la cantidad es positiva y la reserva nunca se borra", async () => {
    const db = obtenerDb();
    const origenId = await crearPedido();
    expect(await rechazo(db.insert(reservaStock).values(reserva(origenId, { cantidad: 0 })))).toBe(
      "reserva_cantidad_positiva",
    );
    await db.insert(reservaStock).values(reserva(origenId));
    expect(
      await rechazo(db.delete(reservaStock).where(eq(reservaStock.origenId, origenId))),
    ).toBeDefined(); // la app no tiene DELETE; además lo rechaza un trigger
  });
});

describe("local virtual de las ventas por chat", () => {
  it("el seed demo lo crea con sus series B003 y F003, sin caja ni almacén", async () => {
    const db = obtenerDb();
    const [virtual] = await db.select().from(local).where(eq(local.codigo, "VIRTUAL"));
    expect(virtual?.tipo).toBe("virtual");
    const series = await db
      .select({ tipo: serie.tipoDocumento, serie: serie.serie, cajaId: serie.cajaId })
      .from(serie)
      .where(eq(serie.localId, virtual?.id ?? ""));
    expect(series.map((s) => `${s.tipo}${s.serie}`).sort()).toEqual([
      "01F003",
      "03B003",
      "07B003",
      "07F003",
    ]);
    expect(series.every((s) => s.cajaId === null)).toBe(true);
    expect(
      await db
        .select()
        .from(caja)
        .where(eq(caja.localId, virtual?.id ?? "")),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(almacen)
        .where(eq(almacen.localId, virtual?.id ?? "")),
    ).toHaveLength(0);
  });

  it("no admite crear una caja ni un almacén en un local virtual", async () => {
    const db = obtenerDb();
    const [virtual] = await db.select().from(local).where(eq(local.codigo, "VIRTUAL"));
    const virtualId = virtual?.id ?? "";
    expect(
      await rechazo(
        db
          .insert(caja)
          .values({ localId: virtualId, nombre: `Caja ${sufijo()}`, createdBy: encargada.id }),
      ),
    ).toContain("no tiene caja ni almacén");
    expect(
      await rechazo(db.insert(almacen).values({ localId: virtualId, nombre: `Alm ${sufijo()}` })),
    ).toContain("no tiene caja ni almacén");
  });
});
