// Puntos dentro de la venta contra el PostgreSQL local (docs/modulos/puntos.md, entrega 7.1c-2):
// ganar al cobrar en caja y al confirmar el pago del chat (PT-01, PT-06, PT-08), aplicar el canje
// (PT-09, PT-18, PT-19, PP-1, PP-4), devolver (PT-25 a PT-27), anular (PT-29) y liberar la reserva
// del pedido cancelado (PT-22). Requiere `pnpm db:migrate`, `pnpm db:seed:demo` y
// `pnpm db:seed:usuarios`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  comprobanteLinea,
  correo,
  puntosCanje,
  puntosMovimiento,
  venta as tablaVenta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { crearCliente } from "../clientes/servicio-ficha";
import { cancelarPedido } from "../pedidos/servicio-pedidos";
import { cancelarPedidoPagado } from "../pedidos/servicio-cancelar-pagado";
import { codigoDe } from "../pruebas/integracion";
import {
  pagarPedido,
  pedidoEsperandoPago,
  prepararPedidos,
  skuConStock as skuEnCentral,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { cajaLista, PIN, prepararPos, skuConStock } from "../pruebas/pos";
import { clavesCodigos, descifrarCodigo } from "../tienda/mis-compras";
import { anularVenta } from "../ventas/servicio-anulacion";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { leerTicket } from "../ventas/servicio-ticket";
import { cotizarVenta } from "../ventas/servicio-carrito";
import { pedirCodigoCanjeEnCaja } from "../ventas/servicio-puntos-caja";
import { registrarVenta, type DatosVenta } from "../ventas/servicio-venta";
import {
  ajustarPuntos,
  confirmarCodigoCanje,
  inscribirEnPuntos,
  leerPuntosCliente,
  pedirCodigoCanje,
  type DestinoCanje,
} from "./servicio";

const claves = clavesCodigos("clave-de-las-pruebas-de-integracion-0047");
const DIA_MS = 24 * 60 * 60 * 1000;
const db = () => obtenerDb();
const dni = () => String(10_000_000 + (randomBytes(3).readUIntBE(0, 3) % 89_999_999)).slice(0, 8);

let admin: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let tienda: string;
let ped: ContextoPedidos;

beforeAll(async () => {
  const ctx = await prepararPos("it.ptsvta");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  vendedora = ctx.vendedora;
  tienda = ctx.tienda2;
  ped = await prepararPedidos();
});

afterAll(async () => {
  await cerrarDb();
});

const enTienda = () => ({ localId: tienda });

/** Cliente con DNI y correo, inscrito, con `saldo` puntos de ajuste (disponibles ya). */
async function inscrito(saldo = 0, quien: ActorConDatos = vendedora): Promise<string> {
  const c = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento: dni(),
    nombre: "ROSA PRUEBA PUNTOS VENTA",
    telefono: null,
    email: `ptsvta.${randomBytes(4).toString("hex")}@example.com`,
    direccion: null,
    aceptaMarketing: false,
  });
  await inscribirEnPuntos(
    quien,
    { clienteId: c.id, aceptaTerminos: true, canal: quien === vendedora ? "tienda" : "chat" },
    quien === vendedora ? enTienda() : {},
  );
  if (saldo !== 0) await ajustarPuntos(admin, c.id, { puntos: saldo, motivo: "Saldo de prueba" });
  return c.id;
}

/** Pide el código, lo lee del correo encolado y lo confirma: el canje queda reservado. */
async function canjeReservado(
  clienteId: string,
  puntos: number,
  productos: string[],
  destino: DestinoCanje = { tipo: "caja" },
  quien: ActorConDatos = vendedora,
): Promise<string> {
  const ctx = quien === vendedora ? enTienda() : {};
  const { canjeId } = await pedirCodigoCanje(
    quien,
    { clienteId, puntos, productos, destino },
    ctx,
    { claves },
  );
  const [fila] = await db()
    .select({ cifrado: correo.codigoCifrado })
    .from(correo)
    .where(and(eq(correo.entidad, "puntos_canje"), eq(correo.entidadId, canjeId)));
  if (!fila?.cifrado) throw new Error("No se encoló el código.");
  await confirmarCodigoCanje(
    quien,
    { canjeId, codigo: descifrarCodigo(claves, fila.cifrado) },
    ctx,
    {
      claves,
    },
  );
  return canjeId;
}

const movimientosDe = (ventaId: string) =>
  db()
    .select({
      tipo: puntosMovimiento.tipo,
      puntos: puntosMovimiento.puntos,
      disponibleDesde: puntosMovimiento.disponibleDesde,
      devolucionId: puntosMovimiento.devolucionId,
    })
    .from(puntosMovimiento)
    .where(eq(puntosMovimiento.ventaId, ventaId))
    .orderBy(asc(puntosMovimiento.createdAt), asc(puntosMovimiento.tipo));

const lineasDe = (ventaId: string) =>
  db()
    .select()
    .from(ventaLinea)
    .where(eq(ventaLinea.ventaId, ventaId))
    .orderBy(asc(ventaLinea.total));

const saldo = async (clienteId: string) =>
  (await leerPuntosCliente(vendedora, clienteId, enTienda())).saldo;

/** Venta en una caja nueva: `skus` con su cantidad, al cliente, pagada exacta en efectivo. */
async function vender(
  clienteId: string | null,
  skus: [string, number][],
  pago: string,
  extra: Partial<DatosVenta> = {},
) {
  const { token } = await cajaLista();
  const v = await registrarVenta(
    vendedora,
    token,
    {
      clienteId,
      tipoComprobante: "03",
      vendedoraId: null,
      lineas: skus.map(([skuId, cantidad]) => ({ skuId, cantidad })),
      pagos: [{ medio: "efectivo", monto: pago }],
      ...extra,
    },
    null,
  );
  return { token, venta: v };
}

const sku = (precio: string, costo = "5.000000") => skuConStock({ precio, stock: 10, costo });

describe("ganar en caja (reglas 5 a 9)", () => {
  it("PT-01: boleta con DNI inscrito, S/ 159.90 en efectivo → gana 159, disponibles en 7 días", async () => {
    const clienteId = await inscrito();
    const { venta } = await vender(clienteId, [[await sku("159.90"), 1]], "159.90");
    expect(venta.puntos).toEqual({ ganados: 159, canjeados: 0 });
    const [v] = await db().select().from(tablaVenta).where(eq(tablaVenta.id, venta.ventaId));
    const movs = await movimientosDe(venta.ventaId);
    expect(movs.map((m) => [m.tipo, m.puntos])).toEqual([["gana", 159]]);
    expect(movs[0]?.disponibleDesde.getTime()).toBe((v?.fecha.getTime() ?? 0) + 7 * DIA_MS);
    expect(await saldo(clienteId)).toMatchObject({ saldo: 159, porLiberar: 159, disponible: 0 });
    const ticket = await leerTicket(vendedora, venta.ventaId);
    expect(ticket.puntosGanados?.puntos).toBe(159);
    expect(ticket.canjePuntos).toBeNull();
  });

  it("PT-06: con DNI no inscrito o a VARIOS no gana", async () => {
    const noInscrito = await crearCliente(admin, {
      tipoDocumento: "1",
      numeroDocumento: dni(),
      nombre: "SIN PROGRAMA PRUEBA",
      telefono: null,
      email: null,
      direccion: null,
      aceptaMarketing: false,
    });
    const a = await vender(noInscrito.id, [[await sku("50.00"), 1]], "50.00");
    const b = await vender(null, [[await sku("50.00"), 1]], "50.00");
    expect(a.venta.puntos.ganados).toBe(0);
    expect(await movimientosDe(a.venta.ventaId)).toEqual([]);
    expect(await movimientosDe(b.venta.ventaId)).toEqual([]);
  });
});

describe("canje en la venta de caja (reglas 11 a 18)", () => {
  it("PT-09 y PT-18: saldo 250, productos S/ 100.00 → descuento S/ 5.00, total 95.00, gana 95", async () => {
    const clienteId = await inscrito(250);
    const canjeId = await canjeReservado(clienteId, 250, ["100.00"]);
    const { venta } = await vender(clienteId, [[await sku("100.00"), 1]], "95.00", {
      canjePuntosId: canjeId,
    });
    expect(venta.total).toBe("95.00");
    expect(venta.puntos).toEqual({ ganados: 95, canjeados: 250 });

    const [linea] = await lineasDe(venta.ventaId);
    expect(linea).toMatchObject({
      precioUnitario: "100.00",
      descuento: "0.00",
      descuentoMotivo: null,
      descuentoPuntos: "5.00",
      total: "95.00",
      baseImponible: "80.51",
      igv: "14.49",
    });
    const [v] = await db().select().from(tablaVenta).where(eq(tablaVenta.id, venta.ventaId));
    expect(v).toMatchObject({ total: "95.00", baseImponible: "80.51", igv: "14.49" });
    const [cpe] = await db()
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, venta.comprobanteId));
    expect(cpe).toMatchObject({ precioUnitario: "100.00", total: "95.00", igv: "14.49" });

    const [canje] = await db().select().from(puntosCanje).where(eq(puntosCanje.id, canjeId));
    expect(canje).toMatchObject({ estado: "aplicado", ventaId: venta.ventaId });
    expect((await movimientosDe(venta.ventaId)).map((m) => [m.tipo, m.puntos]).sort()).toEqual([
      ["canjea", -250],
      ["gana", 95],
    ]);
    expect(await saldo(clienteId)).toMatchObject({ saldo: 95, reservado: 0, disponible: 0 });
    const ticket = await leerTicket(vendedora, venta.ventaId);
    expect(ticket.canjePuntos).toEqual({ puntos: 250, monto: "5.00" });
  });

  it("PT-19 y PP-4: líneas S/ 70.00 y S/ 29.90 → S/ 3.50 y S/ 1.50; con descuento manual también", async () => {
    const clienteId = await inscrito(250);
    // 2 × 35.00 = 70.00 y una de 30.90 con S/ 1.00 de descuento manual (29.90). El canje se mide
    // después del descuento manual (regla 16).
    const a = await sku("35.00");
    const b = await sku("30.90");
    const canjeId = await canjeReservado(clienteId, 250, ["70.00", "29.90"]);
    const { venta } = await vender(clienteId, [], "94.90", {
      canjePuntosId: canjeId,
      lineas: [
        { skuId: a, cantidad: 2 },
        {
          skuId: b,
          cantidad: 1,
          descuento: { tipo: "monto", valor: "1.00" },
          motivo: "cliente_frecuente",
        },
      ],
    });
    expect(venta.total).toBe("94.90");
    const lineas = await lineasDe(venta.ventaId);
    expect(lineas.map((l) => [l.descuento, l.descuentoPuntos, l.total])).toEqual([
      ["1.00", "1.50", "28.40"],
      ["0.00", "3.50", "66.50"],
    ]);
    expect(venta.puntos.ganados).toBe(94);
  });

  it("PP-1: el canje que deja la línea bajo costo no pide la aprobación del admin", async () => {
    const clienteId = await inscrito(600);
    // S/ 40.00 con costo S/ 32.00 sin IGV; con S/ 12.00 de canje (30 %) cobra S/ 28.00.
    const s = await sku("40.00", "32.000000");
    const canjeId = await canjeReservado(clienteId, 600, ["40.00"]);
    const { venta } = await vender(clienteId, [[s, 1]], "28.00", { canjePuntosId: canjeId });
    expect(venta.total).toBe("28.00");
    const [linea] = await lineasDe(venta.ventaId);
    expect(linea).toMatchObject({ descuentoPuntos: "12.00", bajoCostoAutorizadoPor: null });
  });

  it("rechaza el canje de otro cliente, uno sin confirmar y uno que pasa el tope; no guarda nada", async () => {
    const clienteId = await inscrito(2000);
    const otro = await inscrito(500);
    const s = await sku("100.00");
    const ajeno = await canjeReservado(otro, 250, ["100.00"]);
    const venderCon = (canjePuntosId: string, pago = "95.00") =>
      vender(clienteId, [[s, 1]], pago, { canjePuntosId });
    expect(await codigoDe(venderCon(ajeno))).toBe("PUNTOS_CANJE_NO_ENCONTRADO");

    const { canjeId: sinConfirmar } = await pedirCodigoCanje(
      vendedora,
      { clienteId, puntos: 250, productos: ["100.00"], destino: { tipo: "caja" } },
      enTienda(),
      { claves },
    );
    expect(await codigoDe(venderCon(sinConfirmar))).toBe("PUNTOS_CANJE_NO_RESERVADO");

    // 2 000 puntos (S/ 40.00) para productos de S/ 200.00 (tope S/ 60.00), pero la venta es de
    // S/ 100.00 (tope S/ 30.00).
    const grande = await canjeReservado(clienteId, 2000, ["200.00"]);
    expect(await codigoDe(venderCon(grande, "60.00"))).toBe("PUNTOS_TOPE");
    const [sigue] = await db().select().from(puntosCanje).where(eq(puntosCanje.id, grande));
    expect(sigue).toMatchObject({ estado: "reservado", ventaId: null });
    expect(await saldo(clienteId)).toMatchObject({ saldo: 2000, reservado: 2000, disponible: 0 });
  });
});

describe("devolver y anular (reglas 19 a 22)", () => {
  it("PT-25: venta de S/ 159.90 (159 puntos); devuelve S/ 59.90 → revierte 59", async () => {
    const clienteId = await inscrito();
    const { token, venta } = await vender(
      clienteId,
      [
        [await sku("100.00"), 1],
        [await sku("59.90"), 1],
      ],
      "159.90",
    );
    expect(venta.puntos.ganados).toBe(159);
    const [chica] = await lineasDe(venta.ventaId);
    const d = await registrarDevolucion(
      encargada,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: chica?.id ?? "", cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    const movs = await movimientosDe(venta.ventaId);
    expect(movs.filter((m) => m.tipo === "revierte")).toEqual([
      expect.objectContaining({ puntos: -59, devolucionId: d.devolucionId }),
    ]);
    expect((await saldo(clienteId)).saldo).toBe(100);
  });

  it("PT-26: tres prendas de S/ 33.30 (99 puntos) devueltas una por una → 33, 33 y 33", async () => {
    const clienteId = await inscrito();
    const { token, venta } = await vender(clienteId, [[await sku("33.30"), 3]], "99.90");
    expect(venta.puntos.ganados).toBe(99);
    const [linea] = await lineasDe(venta.ventaId);
    for (let i = 0; i < 3; i++) {
      await registrarDevolucion(
        encargada,
        token,
        {
          ventaId: venta.ventaId,
          lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
          motivo: "cambio",
          condicionesConfirmadas: true,
        },
        null,
      );
    }
    const revertidos = (await movimientosDe(venta.ventaId))
      .filter((m) => m.tipo === "revierte")
      .map((m) => m.puntos);
    expect(revertidos).toEqual([-33, -33, -33]);
    expect((await saldo(clienteId)).saldo).toBe(0);
  });

  it("PT-27: S/ 60 y S/ 40 con canje de 250; devuelve la de S/ 38.00 → 100 puntos y revierte 38", async () => {
    const clienteId = await inscrito(250);
    const canjeId = await canjeReservado(clienteId, 250, ["60.00", "40.00"]);
    const { token, venta } = await vender(
      clienteId,
      [
        [await sku("60.00"), 1],
        [await sku("40.00"), 1],
      ],
      "95.00",
      { canjePuntosId: canjeId },
    );
    expect(venta.puntos).toEqual({ ganados: 95, canjeados: 250 });
    const [chica, grande] = await lineasDe(venta.ventaId);
    expect([chica?.descuentoPuntos, grande?.descuentoPuntos]).toEqual(["2.00", "3.00"]);
    const d = await registrarDevolucion(
      encargada,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: chica?.id ?? "", cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    expect(d.total).toBe("38.00");
    const deLaDevolucion = (await movimientosDe(venta.ventaId)).filter(
      (m) => m.devolucionId === d.devolucionId,
    );
    expect(deLaDevolucion.map((m) => [m.tipo, m.puntos]).sort()).toEqual([
      ["devuelve_canje", 100],
      ["revierte", -38],
    ]);
    // 250 − 250 + 95 − 38 + 100: los 100 devueltos están disponibles al instante; los 38
    // revertidos salen de lo que aún no se libera.
    expect(await saldo(clienteId)).toMatchObject({ saldo: 157, porLiberar: 57, disponible: 100 });
  });

  it("PT-29: venta anulada que ganó 95 y usó 250 → revierte 95 y devuelve 250", async () => {
    const clienteId = await inscrito(250);
    const canjeId = await canjeReservado(clienteId, 250, ["100.00"]);
    const { token, venta } = await vender(clienteId, [[await sku("100.00"), 1]], "95.00", {
      canjePuntosId: canjeId,
    });
    await anularVenta(
      vendedora,
      token,
      { ventaId: venta.ventaId, aprobadorId: encargada.id, motivo: "Se cobró mal", pin: PIN },
      null,
    );
    const movs = await movimientosDe(venta.ventaId);
    expect(movs.map((m) => [m.tipo, m.puntos]).sort()).toEqual([
      ["canjea", -250],
      ["devuelve_canje", 250],
      ["gana", 95],
      ["revierte", -95],
    ]);
    expect(await saldo(clienteId)).toMatchObject({ saldo: 250, porLiberar: 0, disponible: 250 });
  });
});

describe("pedidos por chat (reglas 8 y 18)", () => {
  it("PT-08: gana al confirmar el pago, sin el envío, disponible 7 días después", async () => {
    const clienteId = await inscrito(0, ped.online);
    const s = await skuEnCentral(ped, { centro: 10, precio: "59.90" });
    const pedidoId = await pedidoEsperandoPago(ped, [[s, 3]], { clienteId });
    const { ventaId } = await pagarPedido(ped, pedidoId);
    const [v] = await db().select().from(tablaVenta).where(eq(tablaVenta.id, ventaId));
    // 3 × 59.90 = 179.70 de productos; el envío de S/ 11.80 no suma.
    expect(v?.total).toBe("191.50");
    const movs = await movimientosDe(ventaId);
    expect(movs.map((m) => [m.tipo, m.puntos])).toEqual([["gana", 179]]);
    expect(movs[0]?.disponibleDesde.getTime()).toBe((v?.fecha.getTime() ?? 0) + 7 * DIA_MS);
  });

  it("cancelar el pedido pagado revierte lo ganado", async () => {
    const clienteId = await inscrito(0, ped.online);
    const s = await skuEnCentral(ped, { centro: 10, precio: "59.90" });
    const pedidoId = await pedidoEsperandoPago(ped, [[s, 1]], { clienteId });
    const { ventaId } = await pagarPedido(ped, pedidoId);
    await cancelarPedidoPagado(
      ped.gerente,
      pedidoId,
      {
        motivo: "La cliente ya no lo quiere",
        reembolso: { medio: "yape", numeroOperacion: `RP${String(Date.now())}` },
      },
      null,
    );
    expect((await movimientosDe(ventaId)).map((m) => [m.tipo, m.puntos])).toEqual([
      ["gana", 59],
      ["revierte", -59],
    ]);
  });

  it("PT-22: el pedido con 400 reservados se cancela → reserva liberada, disponible 500", async () => {
    const clienteId = await inscrito(500, ped.online);
    const s = await skuEnCentral(ped, { centro: 10, precio: "59.90" });
    const pedidoId = await pedidoEsperandoPago(ped, [[s, 3]], { clienteId });
    const canjeId = await canjeReservado(
      clienteId,
      400,
      ["179.70"],
      { tipo: "pedido_mensaje", id: pedidoId },
      ped.online,
    );
    expect((await leerPuntosCliente(ped.online, clienteId)).saldo.disponible).toBe(100);
    await cancelarPedido(ped.online, pedidoId, "La cliente ya no lo quiere", null);
    const [canje] = await db().select().from(puntosCanje).where(eq(puntosCanje.id, canjeId));
    expect(canje?.estado).toBe("liberado");
    expect((await leerPuntosCliente(ped.online, clienteId)).saldo.disponible).toBe(500);
  });
});

describe("la caja cotiza con los puntos (entrega 7.1d)", () => {
  it("muestra saldo y máximo; con el canje, el total baja y lo reservado no se cuenta dos veces", async () => {
    const clienteId = await inscrito(1000);
    const s = await sku("100.00");
    const { token } = await cajaLista();
    const carrito = { clienteId, lineas: [{ skuId: s, cantidad: 1 }] };
    const antes = await cotizarVenta(vendedora, token, carrito);
    // Tope 30 % de S/ 100.00 = S/ 30.00 = 1 500 puntos; el disponible es 1 000.
    expect(antes.puntos).toMatchObject({
      estado: "inscrito",
      maximo: { puntos: 1000, monto: "20.00" },
      minimo: 100,
      multiplo: 5,
    });
    expect(antes.puntos?.saldo.disponible).toBe(1000);
    expect(antes.canjePuntos).toBeNull();

    const canjeId = await canjeReservado(clienteId, 250, ["100.00"]);
    const con = await cotizarVenta(vendedora, token, { ...carrito, canjePuntosId: canjeId });
    expect(con).toMatchObject({
      total: "95.00",
      baseImponible: "80.51",
      igv: "14.49",
      descuento: "0.00",
      canjePuntos: { id: canjeId, puntos: 250, monto: "5.00" },
      avisoCanje: null,
    });
    expect(con.lineas[0]).toMatchObject({ total: "100.00", descuentoPuntos: "5.00" });
    expect(con.puntos?.saldo).toMatchObject({ reservado: 250, disponible: 750 });
    expect(con.puntos?.maximo.puntos).toBe(1000);
  });

  it("el canje que ya no entra en el carrito se avisa y no se aplica", async () => {
    const clienteId = await inscrito(1000);
    const { token } = await cajaLista();
    const canjeId = await canjeReservado(clienteId, 1000, ["200.00"]);
    const c = await cotizarVenta(vendedora, token, {
      clienteId,
      lineas: [{ skuId: await sku("50.00"), cantidad: 1 }],
      canjePuntosId: canjeId,
    });
    expect(c.total).toBe("50.00");
    expect(c.canjePuntos).toBeNull();
    expect(c.avisoCanje).toContain("hasta 750 puntos");
  });

  it("el código se pide con el tope del carrito calculado en el servidor", async () => {
    const clienteId = await inscrito(2000);
    const { token } = await cajaLista();
    const carrito = { clienteId, lineas: [{ skuId: await sku("50.00"), cantidad: 1 }] };
    expect(
      await codigoDe(
        pedirCodigoCanjeEnCaja(vendedora, token, { puntos: 1000, carrito }, null, { claves }),
      ),
    ).toBe("PUNTOS_TOPE");
    const ok = await pedirCodigoCanjeEnCaja(vendedora, token, { puntos: 750, carrito }, null, {
      claves,
    });
    expect(ok).toMatchObject({ puntos: 750, monto: "15.00" });
    expect(
      await codigoDe(
        pedirCodigoCanjeEnCaja(
          vendedora,
          token,
          { puntos: 750, carrito: { ...carrito, clienteId: null } },
          null,
          { claves },
        ),
      ),
    ).toBe("PUNTOS_SIN_CARRITO");
  });
});
