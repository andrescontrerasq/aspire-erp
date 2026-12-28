// Entrega B2a de docs/modulos/pedidos-mensaje.md: armar el pedido, reservar el stock, cancelar y
// vencer. Sin dinero: el pago, la venta y el comprobante son la B2b. Se corren con
// `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  cliente,
  empresa,
  existencia,
  listaPrecio,
  local,
  movimientoKardex,
  pedidoMensaje,
  pedidoMensajeEstado,
  pedidoMensajeLinea,
  precio,
  reservaStock,
  sku,
} from "@aspire/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import type { ActorConDatos } from "../acceso/servicio";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import {
  actorDemo,
  almacenDeLocal,
  crearSkuDePrueba,
  vigenteHaceUnMinuto,
} from "../pruebas/integracion";
import {
  cancelarPedido,
  crearPedido,
  editarPedido,
  enviarAPago,
  listarPedidos,
  obtenerPedido,
  vencerReservas,
  type DatosPedido,
} from ".";
import { reservasActivasPorAlmacenSku } from "./reservas";

const HORA = 3_600_000;
let admin: ActorConDatos;
let operaciones: ActorConDatos;
let online: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let gerente: ActorConDatos;
let almacenCentral: string;
let almacenTda1: string;
let tda1: string;
let clienteId: string;

beforeAll(async () => {
  [admin, operaciones, online, encargada, vendedora, gerente] = await Promise.all([
    actorDemo("demo.admin"),
    actorDemo("demo.operaciones"),
    actorDemo("demo.ventas_online"),
    actorDemo("demo.encargada"),
    actorDemo("demo.vendedora"),
    actorDemo("demo.gerente"),
  ]);
  almacenCentral = await almacenDeLocal("CEN");
  almacenTda1 = await almacenDeLocal("TDA1");
  const db = obtenerDb();
  const [t] = await db.select({ id: local.id }).from(local).where(eq(local.codigo, "TDA1"));
  if (!t) throw new Error("Falta TDA1: corre pnpm db:seed:demo.");
  tda1 = t.id;
  // Los números de Yape y Plin son datos de Empresa (spec, sección 6).
  await db.update(empresa).set({ yapeNumero: "987654321", plinNumero: "912345678" });
  clienteId = await clienteDePrueba();
});

afterAll(async () => {
  await cerrarDb();
});

/** Un cliente con documento (DNI al azar). Hasta la E5 no hay servicio de alta fuera de la caja. */
async function clienteDePrueba(): Promise<string> {
  const dni = String(Math.floor(10_000_000 + Math.random() * 89_999_999));
  const [fila] = await obtenerDb()
    .insert(cliente)
    .values({
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: `Cliente ${dni}`,
      createdBy: admin.id,
    })
    .returning({ id: cliente.id });
  if (!fila) throw new Error("No se creó el cliente.");
  return fila.id;
}

/** SKU nuevo con precio base S/ 59.90 y stock al costo S/ 20 en el central y en TDA1. */
async function skuConStock(centro: number, tienda = 0): Promise<string> {
  const db = obtenerDb();
  const skuId = await crearSkuDePrueba(admin.id);
  const [base] = await db
    .select({ id: listaPrecio.id })
    .from(listaPrecio)
    .where(eq(listaPrecio.tipo, "base"));
  if (!base) throw new Error("Falta la lista base.");
  await db.insert(precio).values({
    listaPrecioId: base.id,
    skuId,
    cantidadMinima: 1,
    precio: "59.90",
    vigenteDesde: vigenteHaceUnMinuto(),
    createdBy: admin.id,
  });
  const [fila] = await db.select({ codigo: sku.codigoSku }).from(sku).where(eq(sku.id, skuId));
  for (const [codigoLocal, cantidad] of [
    ["CEN", centro],
    ["TDA1", tienda],
  ] as const) {
    if (cantidad > 0) {
      await cargarStockDePrueba({
        codigoSku: fila?.codigo ?? "",
        codigoLocal,
        cantidad,
        costo: "20.000000",
        creadoPor: "demo.operaciones",
        aprobadoPor: "demo.admin",
      });
    }
  }
  return skuId;
}

function pedidoBase(skuIds: [string, number][], extra: Partial<DatosPedido> = {}): DatosPedido {
  return {
    canal: "whatsapp",
    clienteId,
    tipoComprobante: "03",
    entrega: "despacho",
    localRecojoId: null,
    almacenOrigenId: almacenCentral,
    nombre: "Rosa Quispe",
    telefono: "999111222",
    direccion: "Av. Arequipa 1234",
    distrito: "Lince",
    costoEnvio: "11.80",
    lineas: skuIds.map(([skuId, cantidad]) => ({ skuId, cantidad })),
    ...extra,
  };
}

const reservasDe = (pedidoId: string) =>
  obtenerDb()
    .select()
    .from(reservaStock)
    .where(and(eq(reservaStock.origen, "pedido_mensaje"), eq(reservaStock.origenId, pedidoId)));

const estadoDe = async (pedidoId: string) =>
  (
    await obtenerDb()
      .select({ estado: pedidoMensaje.estado })
      .from(pedidoMensaje)
      .where(eq(pedidoMensaje.id, pedidoId))
  )[0]?.estado;

const existenciaDe = async (almacenId: string, skuId: string) =>
  (
    await obtenerDb()
      .select({ cantidad: existencia.cantidad })
      .from(existencia)
      .where(and(eq(existencia.almacenId, almacenId), eq(existencia.skuId, skuId)))
  )[0]?.cantidad ?? 0;

describe("crear y editar el pedido", () => {
  it("guarda líneas con precio, IGV y descuento recalculados en el servidor", async () => {
    const skuId = await skuConStock(10);
    const id = await crearPedido(online, pedidoBase([[skuId, 3]]), null);
    const [linea] = await obtenerDb()
      .select()
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, id));
    expect(linea).toMatchObject({ cantidad: 3, precioUnitario: "59.90", total: "179.70" });
    // 179.70 con IGV = 152.29 + 27.41 (la suma de líneas es el total).
    expect(linea).toMatchObject({ baseImponible: "152.29", igv: "27.41" });
    const detalle = await obtenerPedido(online, id);
    expect(detalle.estado).toBe("nuevo");
    // 179.70 de productos + 11.80 de envío.
    expect(detalle.totales.total).toBe("191.50");
    expect(await reservasDe(id)).toHaveLength(0);
  });

  it("un SKU repetido, sin líneas o un despacho sin dirección se rechazan", async () => {
    const skuId = await skuConStock(10);
    await expect(
      crearPedido(
        online,
        pedidoBase([
          [skuId, 1],
          [skuId, 2],
        ]),
        null,
      ),
    ).rejects.toMatchObject({ codigo: "SKU_REPETIDO" });
    await expect(crearPedido(online, pedidoBase([]), null)).rejects.toMatchObject({
      codigo: "SIN_LINEAS",
    });
    await expect(
      crearPedido(online, pedidoBase([[skuId, 1]], { direccion: null }), null),
    ).rejects.toMatchObject({ codigo: "ENTREGA_INCOMPLETA" });
  });

  it("un recojo reserva en el almacén de la tienda y no lleva envío", async () => {
    const skuId = await skuConStock(0, 5);
    const id = await crearPedido(
      online,
      pedidoBase([[skuId, 2]], {
        entrega: "recojo",
        localRecojoId: tda1,
        almacenOrigenId: almacenTda1,
        direccion: null,
        distrito: null,
        costoEnvio: "0",
      }),
      null,
    );
    await enviarAPago(online, id, null);
    const [reserva] = await reservasDe(id);
    expect(reserva).toMatchObject({ almacenId: almacenTda1, cantidad: 2, estado: "activa" });
    await expect(
      crearPedido(
        online,
        pedidoBase([[skuId, 1]], {
          entrega: "recojo",
          localRecojoId: tda1,
          almacenOrigenId: almacenTda1,
          direccion: null,
          distrito: null,
          costoEnvio: "11.80",
        }),
        null,
      ),
    ).rejects.toMatchObject({ codigo: "ENVIO_EN_RECOJO" });
  });

  it("se edita mientras es nuevo; reemplaza las líneas. Ya enviado a pago, no", async () => {
    const a = await skuConStock(10);
    const b = await skuConStock(10);
    const id = await crearPedido(online, pedidoBase([[a, 1]]), null);
    await editarPedido(online, id, pedidoBase([[b, 4]]), null);
    const lineas = await obtenerDb()
      .select()
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, id));
    expect(lineas.map((l) => [l.skuId, l.cantidad])).toEqual([[b, 4]]);
    await enviarAPago(online, id, null);
    await expect(editarPedido(online, id, pedidoBase([[a, 1]]), null)).rejects.toMatchObject({
      codigo: "PEDIDO_NO_EDITABLE",
    });
  });
});

describe("enviar a pago: reserva de stock (sección 5)", () => {
  it("reserva cada línea 3 h sin mover el kardex ni la existencia", async () => {
    const skuId = await skuConStock(10);
    const id = await crearPedido(online, pedidoBase([[skuId, 4]]), null);
    const ahora = new Date();
    const kardexAntes = await obtenerDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(movimientoKardex)
      .where(eq(movimientoKardex.skuId, skuId));
    const r = await enviarAPago(online, id, null, { ahora });
    expect(r.venceEn.getTime()).toBe(ahora.getTime() + 3 * HORA);
    const [reserva] = await reservasDe(id);
    expect(reserva).toMatchObject({ cantidad: 4, estado: "activa", almacenId: almacenCentral });
    expect(reserva?.venceEn.getTime()).toBe(ahora.getTime() + 3 * HORA);
    expect(await estadoDe(id)).toBe("esperando_pago");
    expect(await existenciaDe(almacenCentral, skuId)).toBe(10);
    const kardexDespues = await obtenerDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(movimientoKardex)
      .where(eq(movimientoKardex.skuId, skuId));
    expect(kardexDespues[0]?.n).toBe(kardexAntes[0]?.n);
  });

  it("el texto de pago lleva el total, el plazo y los números de Yape y Plin de Empresa", async () => {
    const skuId = await skuConStock(10);
    const id = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    const r = await enviarAPago(online, id, null);
    expect(r.total).toBe("71.70"); // 59.90 + 11.80 de envío
    expect(r.texto).toContain("S/ 71.70");
    expect(r.texto).toContain("987654321");
    expect(r.texto).toContain("912345678");
  });

  it("la reserva vale a las 2 h 59 min 59 s y a las 3 h 00 min 00 s ya no", async () => {
    const skuId = await skuConStock(10);
    const id = await crearPedido(online, pedidoBase([[skuId, 4]]), null);
    const t0 = new Date();
    await enviarAPago(online, id, null, { ahora: t0 });
    const apartado = (ahora: Date) =>
      obtenerDb().transaction(async (tx) => {
        const mapa = await reservasActivasPorAlmacenSku(tx, [skuId], ahora);
        return mapa.get(`${almacenCentral}:${skuId}`) ?? 0;
      });
    expect(await apartado(new Date(t0.getTime() + 3 * HORA - 1000))).toBe(4);
    expect(await apartado(new Date(t0.getTime() + 3 * HORA))).toBe(0);
  });

  it("todo o nada: si falla la última línea no se reserva ninguna", async () => {
    const ok1 = await skuConStock(10);
    const ok2 = await skuConStock(10);
    const corto = await skuConStock(1);
    const id = await crearPedido(
      online,
      pedidoBase([
        [ok1, 2],
        [ok2, 2],
        [corto, 2],
      ]),
      null,
    );
    await expect(enviarAPago(online, id, null)).rejects.toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
    });
    expect(await reservasDe(id)).toHaveLength(0);
    expect(await estadoDe(id)).toBe("nuevo");
  });

  it("el disponible descuenta las reservas de otros pedidos", async () => {
    const skuId = await skuConStock(5);
    const a = await crearPedido(online, pedidoBase([[skuId, 4]]), null);
    const b = await crearPedido(online, pedidoBase([[skuId, 2]]), null);
    await enviarAPago(online, a, null);
    await expect(enviarAPago(online, b, null)).rejects.toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
    });
    // Una unidad sí alcanza.
    const c = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    await expect(enviarAPago(online, c, null)).resolves.toBeDefined();
  });

  it("una reserva vencida (aunque su estado no se haya actualizado) ya no aparta stock", async () => {
    const skuId = await skuConStock(3);
    const a = await crearPedido(online, pedidoBase([[skuId, 3]]), null);
    await enviarAPago(online, a, null, { ahora: new Date(Date.now() - 4 * HORA) });
    const b = await crearPedido(online, pedidoBase([[skuId, 3]]), null);
    await expect(enviarAPago(online, b, null)).resolves.toBeDefined();
  });

  it("dos pedidos por la última unidad: gana uno, el otro no reserva nada", async () => {
    const skuId = await skuConStock(1);
    const a = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    const b = await crearPedido(operaciones, pedidoBase([[skuId, 1]]), null);
    const resultados = await Promise.allSettled([
      enviarAPago(online, a, null),
      enviarAPago(operaciones, b, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const perdedor = resultados.find((r) => r.status === "rejected");
    expect(perdedor).toMatchObject({ reason: { codigo: "STOCK_INSUFICIENTE" } });
    const reservas = [...(await reservasDe(a)), ...(await reservasDe(b))];
    expect(reservas).toHaveLength(1);
    expect(await existenciaDe(almacenCentral, skuId)).toBe(1);
  });

  it("exige cliente y rechaza un pedido que no está nuevo", async () => {
    const skuId = await skuConStock(10);
    const sinCliente = await crearPedido(
      online,
      pedidoBase([[skuId, 1]], { clienteId: null }),
      null,
    );
    await expect(enviarAPago(online, sinCliente, null)).rejects.toMatchObject({
      codigo: "CLIENTE_REQUERIDO",
    });
    const id = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    await enviarAPago(online, id, null);
    await expect(enviarAPago(online, id, null)).rejects.toMatchObject({
      codigo: "TRANSICION_INVALIDA",
    });
  });

  it("un descuento sobre el tope sin aprobación no pasa a esperando_pago", async () => {
    const skuId = await skuConStock(10);
    const id = await crearPedido(
      online,
      pedidoBase([[skuId, 1]], {
        lineas: [
          {
            skuId,
            cantidad: 1,
            descuento: { tipo: "monto", valor: "30.00" },
            motivo: "cliente_frecuente",
          },
        ],
      }),
      null,
    );
    await expect(enviarAPago(online, id, null)).rejects.toMatchObject({
      codigo: "REQUIERE_APROBACION_DESCUENTO",
    });
    expect(await estadoDe(id)).toBe("nuevo");
    expect(await reservasDe(id)).toHaveLength(0);
  });

  it("sin números de Yape ni Plin en Empresa no se envía a pago", async () => {
    const skuId = await skuConStock(10);
    const id = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    // Se simula una Empresa sin cuentas sin tocar el dato compartido entre archivos de prueba.
    await expect(
      enviarAPago(online, id, null, { cuentasDePago: { yape: null, plin: null } }),
    ).rejects.toMatchObject({ codigo: "SIN_CUENTA_DE_PAGO" });
    expect(await reservasDe(id)).toHaveLength(0);
  });
});

describe("cancelar", () => {
  it("libera la reserva, guarda el motivo y el historial de estados", async () => {
    const skuId = await skuConStock(5);
    const id = await crearPedido(online, pedidoBase([[skuId, 5]]), null);
    await enviarAPago(online, id, null);
    await cancelarPedido(online, id, "La cliente ya no lo quiere", null);
    expect(await estadoDe(id)).toBe("cancelado");
    expect((await reservasDe(id)).map((r) => r.estado)).toEqual(["liberada"]);
    const historial = await obtenerDb()
      .select({ estado: pedidoMensajeEstado.estado, usuarioId: pedidoMensajeEstado.usuarioId })
      .from(pedidoMensajeEstado)
      .where(eq(pedidoMensajeEstado.pedidoId, id));
    expect(historial.map((h) => h.estado).sort()).toEqual(
      ["cancelado", "esperando_pago", "nuevo"].sort(),
    );
    // La unidad vuelve a estar disponible.
    const otro = await crearPedido(online, pedidoBase([[skuId, 5]]), null);
    await expect(enviarAPago(online, otro, null)).resolves.toBeDefined();
  });

  it("sin motivo no se cancela; un pedido nuevo también se cancela", async () => {
    const skuId = await skuConStock(5);
    const id = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    await expect(cancelarPedido(online, id, "  ", null)).rejects.toMatchObject({
      codigo: "MOTIVO_REQUERIDO",
    });
    await cancelarPedido(online, id, "Error al digitar", null);
    expect(await estadoDe(id)).toBe("cancelado");
  });

  it("los propios se cancelan con pedidos.crear; los de otra persona solo con pedidos.cancelar", async () => {
    const skuId = await skuConStock(5);
    const propio = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    const ajeno = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    const otraOnline = operaciones; // tiene pedidos.crear pero el pedido no es suyo
    await cancelarPedido(otraOnline, ajeno, "Duplicado", null); // operaciones tiene pedidos.cancelar
    await cancelarPedido(online, propio, "Duplicado", null);
    const tercero = await crearPedido(operaciones, pedidoBase([[skuId, 1]]), null);
    await expect(cancelarPedido(online, tercero, "No es mío", null)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
  });
});

describe("vencer reservas", () => {
  it("vence el pedido y libera la reserva a las 3 h exactas, no antes", async () => {
    const skuId = await skuConStock(5);
    const id = await crearPedido(online, pedidoBase([[skuId, 5]]), null);
    const t0 = new Date(Date.now() - 10 * HORA);
    await enviarAPago(online, id, null, { ahora: t0 });
    await vencerReservas({ ahora: new Date(t0.getTime() + 3 * HORA - 1000) });
    expect(await estadoDe(id)).toBe("esperando_pago");
    expect((await reservasDe(id)).map((r) => r.estado)).toEqual(["activa"]);
    await vencerReservas({ ahora: new Date(t0.getTime() + 3 * HORA) });
    expect(await estadoDe(id)).toBe("vencido");
    expect((await reservasDe(id)).map((r) => r.estado)).toEqual(["vencida"]);
    const historial = await obtenerDb()
      .select({ estado: pedidoMensajeEstado.estado, usuarioId: pedidoMensajeEstado.usuarioId })
      .from(pedidoMensajeEstado)
      .where(and(eq(pedidoMensajeEstado.pedidoId, id), eq(pedidoMensajeEstado.estado, "vencido")));
    expect(historial).toEqual([{ estado: "vencido", usuarioId: null }]);
  });

  it("es idempotente y no toca los pedidos pagados ni los cancelados", async () => {
    const skuId = await skuConStock(5);
    const id = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    await enviarAPago(online, id, null, { ahora: new Date(Date.now() - 10 * HORA) });
    await cancelarPedido(online, id, "Cancelado antes de vencer", null);
    await vencerReservas({ ahora: new Date() });
    await vencerReservas({ ahora: new Date() });
    expect(await estadoDe(id)).toBe("cancelado");
    expect((await reservasDe(id)).map((r) => r.estado)).toEqual(["liberada"]);
  });
});

describe("permisos y alcance (sección 10)", () => {
  it("la vendedora y el gerente no arman pedidos", async () => {
    const skuId = await skuConStock(5);
    await expect(crearPedido(vendedora, pedidoBase([[skuId, 1]]), null)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
    await expect(crearPedido(gerente, pedidoBase([[skuId, 1]]), null)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
  });

  it("la encargada solo arma pedidos con origen en su tienda", async () => {
    const skuId = await skuConStock(5, 5);
    await expect(
      crearPedido(encargada, pedidoBase([[skuId, 1]], { almacenOrigenId: almacenCentral }), null),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    await expect(
      crearPedido(
        encargada,
        pedidoBase([[skuId, 1]], {
          entrega: "recojo",
          localRecojoId: tda1,
          almacenOrigenId: almacenTda1,
          direccion: null,
          distrito: null,
          costoEnvio: "0",
        }),
        null,
      ),
    ).resolves.toBeDefined();
  });

  it("la bandeja de ventas_online muestra solo los suyos; operaciones, gerente y admin, todos", async () => {
    const skuId = await skuConStock(5);
    const suyo = await crearPedido(online, pedidoBase([[skuId, 1]]), null);
    const deOperaciones = await crearPedido(operaciones, pedidoBase([[skuId, 1]]), null);
    const ids = async (actor: ActorConDatos) => (await listarPedidos(actor, {})).map((p) => p.id);
    const deOnline = await ids(online);
    expect(deOnline).toContain(suyo);
    expect(deOnline).not.toContain(deOperaciones);
    for (const actor of [operaciones, gerente, admin]) {
      const todos = await ids(actor);
      expect(todos).toEqual(expect.arrayContaining([suyo, deOperaciones]));
    }
    // La vendedora ve solo los de su tienda (pedido-web.md, PW10): estos salen del central.
    const deVendedora = await ids(vendedora);
    expect(deVendedora).not.toContain(suyo);
    expect(deVendedora).not.toContain(deOperaciones);
    await expect(obtenerPedido(vendedora, suyo)).rejects.toBeInstanceOf(ErrorNoAutorizado);
    await expect(obtenerPedido(online, deOperaciones)).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });

  it("la encargada ve los pedidos de recojo de su local y no los de despacho de otros", async () => {
    const skuId = await skuConStock(5, 5);
    const recojo = await crearPedido(
      admin,
      pedidoBase([[skuId, 1]], {
        entrega: "recojo",
        localRecojoId: tda1,
        almacenOrigenId: almacenTda1,
        direccion: null,
        distrito: null,
        costoEnvio: "0",
      }),
      null,
    );
    const despacho = await crearPedido(admin, pedidoBase([[skuId, 1]]), null);
    const vistos = (await listarPedidos(encargada, {})).map((p) => p.id);
    expect(vistos).toContain(recojo);
    expect(vistos).not.toContain(despacho);
  });
});
