// Canje de puntos en el pedido por chat contra el PostgreSQL local (docs/modulos/puntos.md, regla
// 18, PP-7 y PP-8; entrega 7.1c-3): el total del pedido con el canje y la venta al pagar (PT-39), el
// pago tardío (PT-40) y la edición del pedido nuevo (PT-41). Requiere `pnpm db:migrate`,
// `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  comprobante,
  correo,
  pedidoMensaje,
  puntosCanje,
  puntosMovimiento,
  venta as tablaVenta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearCliente } from "../clientes/servicio-ficha";
import {
  confirmarPago,
  MOTIVO_PAGO_TARDIO_SIN_PUNTOS,
  reabrirYConfirmar,
} from "../pedidos/servicio-pagos";
import {
  crearPedido,
  editarPedido,
  enviarAPago,
  obtenerPedido,
  vencerReservas,
} from "../pedidos/servicio-pedidos";
import {
  confirmarCodigoCanjeEnPedido,
  inscribirEnPuntosDesdePedido,
  liberarCanjeDelPedido,
  pedirCodigoCanjeEnPedido,
  puntosParaPedido,
} from "../pedidos/servicio-puntos-pedido";
import { codigoDe } from "../pruebas/integracion";
import {
  numeroOperacionNuevo,
  pagarPedido,
  pedidoBase,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { clavesCodigos, descifrarCodigo } from "../tienda/mis-compras";
import { ajustarPuntos, inscribirEnPuntos, leerPuntosCliente } from "./servicio";

const claves = clavesCodigos("clave-de-las-pruebas-de-integracion-0047");
const HORA_MS = 60 * 60 * 1000;
const db = () => obtenerDb();
const dni = () => String(10_000_000 + (randomBytes(3).readUIntBE(0, 3) % 89_999_999)).slice(0, 8);

let ped: ContextoPedidos;

beforeAll(async () => {
  ped = await prepararPedidos();
});

afterAll(async () => {
  await cerrarDb();
});

/** Cliente con DNI y correo, inscrito por chat, con `saldo` puntos disponibles ya. */
async function inscrito(saldo: number): Promise<string> {
  const c = await crearCliente(ped.admin, {
    tipoDocumento: "1",
    numeroDocumento: dni(),
    nombre: "ROSA PRUEBA PUNTOS PEDIDO",
    telefono: null,
    email: `ptsped.${randomBytes(4).toString("hex")}@example.com`,
    direccion: null,
    aceptaMarketing: false,
  });
  await inscribirEnPuntos(ped.online, { clienteId: c.id, aceptaTerminos: true, canal: "chat" });
  if (saldo !== 0) {
    await ajustarPuntos(ped.admin, c.id, { puntos: saldo, motivo: "Saldo de prueba" });
  }
  return c.id;
}

/** Pedido nuevo de despacho con envío de S/ 10.00. */
function pedidoNuevo(clienteId: string, lineas: [string, number][]) {
  return crearPedido(ped.online, pedidoBase(ped, lineas, { clienteId, costoEnvio: "10.00" }), null);
}

/** Pide el código para el pedido, lo lee del correo encolado y lo confirma. */
async function canjearEnPedido(pedidoId: string, puntos: number): Promise<string> {
  const { canjeId } = await pedirCodigoCanjeEnPedido(ped.online, { pedidoId, puntos }, null, {
    claves,
  });
  const [fila] = await db()
    .select({ cifrado: correo.codigoCifrado })
    .from(correo)
    .where(and(eq(correo.entidad, "puntos_canje"), eq(correo.entidadId, canjeId)));
  if (!fila?.cifrado) throw new Error("No se encoló el código.");
  await confirmarCodigoCanjeEnPedido(
    ped.online,
    { pedidoId, canjeId, codigo: descifrarCodigo(claves, fila.cifrado) },
    null,
    { claves },
  );
  return canjeId;
}

const estadoCanje = async (canjeId: string) =>
  (await db().select().from(puntosCanje).where(eq(puntosCanje.id, canjeId)))[0]?.estado;

const disponible = async (clienteId: string) =>
  (await leerPuntosCliente(ped.admin, clienteId)).saldo.disponible;

/** Lleva el envío a pago 4 horas atrás y su vencimiento a 1 hora atrás, y corre la tarea. */
async function vencer(pedidoId: string): Promise<void> {
  const ahora = Date.now();
  await db()
    .update(pedidoMensaje)
    .set({ enviadoAPagoEn: new Date(ahora - 4 * HORA_MS), venceEn: new Date(ahora - HORA_MS) })
    .where(eq(pedidoMensaje.id, pedidoId));
  await vencerReservas({ ahora: new Date() });
}

const pagoTardio = (pedidoId: string, monto: string) =>
  reabrirYConfirmar(
    ped.gerente,
    pedidoId,
    { medio: "yape", numeroOperacion: numeroOperacionNuevo(), monto, pagadoEn: new Date() },
    null,
  );

describe("PT-39: el canje entra en el total del pedido y en la venta al pagar", () => {
  it("productos S/ 100.00, envío S/ 10.00 y 250 puntos → paga S/ 105.00, canje S/ 5.00, gana 95", async () => {
    const clienteId = await inscrito(300);
    const s = await skuConStock(ped, { centro: 5, precio: "100.00" });
    const pedidoId = await pedidoNuevo(clienteId, [[s, 1]]);
    const canjeId = await canjearEnPedido(pedidoId, 250);
    expect(await disponible(clienteId)).toBe(50);

    const nuevo = await obtenerPedido(ped.admin, pedidoId);
    expect(nuevo.canjePuntos).toEqual({ puntos: 250, monto: "5.00" });
    expect(nuevo.totales.total).toBe("105.00");

    const enviado = await enviarAPago(ped.online, pedidoId, null, {
      cuentasDePago: { yape: "999888777", plin: null },
    });
    expect(enviado.total).toBe("105.00");
    expect(enviado.texto).toContain("105.00");

    // Con el monto sin el canje no cuadra.
    expect(
      await codigoDe(
        confirmarPago(
          ped.gerente,
          pedidoId,
          {
            medio: "yape",
            numeroOperacion: numeroOperacionNuevo(),
            monto: "110.00",
            pagadoEn: new Date(),
          },
          null,
        ),
      ),
    ).toBe("MONTO_NO_COINCIDE");

    const { ventaId, comprobanteId, total } = await pagarPedido(ped, pedidoId);
    expect(total).toBe("105.00");
    const [v] = await db().select().from(tablaVenta).where(eq(tablaVenta.id, ventaId));
    expect(v).toMatchObject({ total: "105.00", descuentoTotal: "0.00" });
    const lineas = await db()
      .select()
      .from(ventaLinea)
      .where(and(eq(ventaLinea.ventaId, ventaId), eq(ventaLinea.tipo, "producto")));
    // PT-18: total S/ 95.00; base S/ 80.51; IGV S/ 14.49.
    expect(lineas[0]).toMatchObject({
      descuentoPuntos: "5.00",
      total: "95.00",
      baseImponible: "80.51",
      igv: "14.49",
    });
    const [c] = await db().select().from(comprobante).where(eq(comprobante.id, comprobanteId));
    expect(c?.total).toBe("105.00");
    const movs = await db()
      .select({ tipo: puntosMovimiento.tipo, puntos: puntosMovimiento.puntos })
      .from(puntosMovimiento)
      .where(eq(puntosMovimiento.ventaId, ventaId))
      .orderBy(asc(puntosMovimiento.tipo));
    expect(movs).toEqual([
      { tipo: "canjea", puntos: -250 },
      { tipo: "gana", puntos: 95 },
    ]);
    expect(await estadoCanje(canjeId)).toBe("aplicado");
    expect((await obtenerPedido(ped.admin, pedidoId)).totales.total).toBe("105.00");
  });

  it("un pedido tiene un solo canje; se quita mientras está nuevo y no después", async () => {
    const clienteId = await inscrito(500);
    const s = await skuConStock(ped, { centro: 5, precio: "100.00" });
    const pedidoId = await pedidoNuevo(clienteId, [[s, 1]]);
    const otroId = await pedidoNuevo(clienteId, [[s, 1]]);
    const canjeId = await canjearEnPedido(pedidoId, 100);
    expect(
      await codigoDe(
        pedirCodigoCanjeEnPedido(ped.online, { pedidoId, puntos: 100 }, null, { claves }),
      ),
    ).toBe("PUNTOS_YA_CANJEADO");
    // El código de un pedido no sirve en otro.
    const { canjeId: deOtro } = await pedirCodigoCanjeEnPedido(
      ped.online,
      { pedidoId: otroId, puntos: 100 },
      null,
      { claves },
    );
    await liberarCanjeDelPedido(ped.online, pedidoId, null);
    expect(await estadoCanje(canjeId)).toBe("liberado");
    expect(
      await codigoDe(
        confirmarCodigoCanjeEnPedido(
          ped.online,
          { pedidoId, canjeId: deOtro, codigo: "123456" },
          null,
          { claves },
        ),
      ),
    ).toBe("PUNTOS_CANJE_NO_ENCONTRADO");

    await canjearEnPedido(pedidoId, 100);
    await enviarAPago(ped.online, pedidoId, null, {
      cuentasDePago: { yape: "999888777", plin: null },
    });
    expect(await codigoDe(liberarCanjeDelPedido(ped.online, pedidoId, null))).toBe(
      "PEDIDO_NO_EDITABLE",
    );
    expect(
      await codigoDe(
        pedirCodigoCanjeEnPedido(ped.online, { pedidoId, puntos: 100 }, null, { claves }),
      ),
    ).toBe("PEDIDO_NO_EDITABLE");
  });
});

describe("PT-40 (PP-7): pago tardío de un pedido con canje", () => {
  it("con los puntos aún disponibles se vuelven a reservar y se confirma con S/ 105.00", async () => {
    const clienteId = await inscrito(250);
    const s = await skuConStock(ped, { centro: 5, precio: "100.00" });
    const pedidoId = await pedidoNuevo(clienteId, [[s, 1]]);
    const canjeId = await canjearEnPedido(pedidoId, 250);
    await enviarAPago(ped.online, pedidoId, null, {
      cuentasDePago: { yape: "999888777", plin: null },
    });
    await vencer(pedidoId);
    expect(await estadoCanje(canjeId)).toBe("liberado");
    expect(await disponible(clienteId)).toBe(250);
    // El pedido vencido muestra lo que la cliente debe pagar: con el canje.
    expect((await obtenerPedido(ped.admin, pedidoId)).totales.total).toBe("105.00");

    const r = await pagoTardio(pedidoId, "105.00");
    expect(r).toMatchObject({ resultado: "pagado", total: "105.00" });
    expect(await estadoCanje(canjeId)).toBe("aplicado");
    expect(await disponible(clienteId)).toBe(0);
  });

  it("si ya los usó, el pedido se cancela con «pago tardío sin puntos»", async () => {
    const clienteId = await inscrito(250);
    const s = await skuConStock(ped, { centro: 5, precio: "100.00" });
    const pedidoId = await pedidoNuevo(clienteId, [[s, 1]]);
    const canjeId = await canjearEnPedido(pedidoId, 250);
    await enviarAPago(ped.online, pedidoId, null, {
      cuentasDePago: { yape: "999888777", plin: null },
    });
    await vencer(pedidoId);
    // Los usa en otra parte (aquí, un ajuste que los quita).
    await ajustarPuntos(ped.admin, clienteId, { puntos: -100, motivo: "Usados en otra compra" });

    const r = await pagoTardio(pedidoId, "105.00");
    expect(r).toEqual({ resultado: "cancelado", motivo: MOTIVO_PAGO_TARDIO_SIN_PUNTOS });
    const [p] = await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, pedidoId));
    expect(p).toMatchObject({ estado: "cancelado", ventaId: null });
    expect(await estadoCanje(canjeId)).toBe("liberado");
    expect(await disponible(clienteId)).toBe(150);
  });
});

describe("PT-41 (PP-8): editar el pedido nuevo con canje", () => {
  it("se libera si ya no cabe en el tope o cambia el cliente; se mantiene si cabe", async () => {
    const clienteId = await inscrito(1000);
    const s20 = await skuConStock(ped, { centro: 5, precio: "20.00" });
    const s10 = await skuConStock(ped, { centro: 5, precio: "10.00" });
    const datos = (lineas: [string, number][], cliente = clienteId) =>
      pedidoBase(ped, lineas, { clienteId: cliente, costoEnvio: "10.00" });

    // S/ 40.00 → S/ 50.00: el canje de 500 (S/ 10.00) cabe en el tope de S/ 15.00.
    const pedidoId = await pedidoNuevo(clienteId, [[s20, 2]]);
    const canje1 = await canjearEnPedido(pedidoId, 500);
    expect(
      await editarPedido(
        ped.online,
        pedidoId,
        datos([
          [s20, 2],
          [s10, 1],
        ]),
        null,
      ),
    ).toEqual({
      canjeLiberado: false,
    });
    expect(await estadoCanje(canje1)).toBe("reservado");
    expect((await obtenerPedido(ped.admin, pedidoId)).totales.total).toBe("50.00");

    // S/ 20.00: tope S/ 6.00 → se libera.
    expect(await editarPedido(ped.online, pedidoId, datos([[s20, 1]]), null)).toEqual({
      canjeLiberado: true,
    });
    expect(await estadoCanje(canje1)).toBe("liberado");
    expect((await obtenerPedido(ped.admin, pedidoId)).canjePuntos).toBeNull();

    // Otro cliente → se libera.
    await editarPedido(ped.online, pedidoId, datos([[s20, 2]]), null);
    const canje2 = await canjearEnPedido(pedidoId, 500);
    const otro = await inscrito(0);
    expect(await editarPedido(ped.online, pedidoId, datos([[s20, 2]], otro), null)).toEqual({
      canjeLiberado: true,
    });
    expect(await estadoCanje(canje2)).toBe("liberado");
    expect(await disponible(clienteId)).toBe(1000);
  });
});

describe("lo que el pedido nuevo muestra de los puntos (7.1d-c)", () => {
  it("inscribe desde el pedido; muestra máximo, el código pendiente y luego el canje", async () => {
    const c = await crearCliente(ped.admin, {
      tipoDocumento: "1",
      numeroDocumento: dni(),
      nombre: "ROSA PRUEBA PUNTOS PEDIDO",
      telefono: null,
      email: `ptsped.${randomBytes(4).toString("hex")}@example.com`,
      direccion: null,
      aceptaMarketing: false,
    });
    const s = await skuConStock(ped, { centro: 5, precio: "100.00" });
    const pedidoId = await pedidoNuevo(c.id, [[s, 1]]);
    expect(await puntosParaPedido(ped.online, pedidoId)).toMatchObject({
      estado: "no_inscrito",
      puedeInscribirse: true,
    });
    expect(
      await codigoDe(
        inscribirEnPuntosDesdePedido(ped.online, { pedidoId, aceptaTerminos: false }, null),
      ),
    ).toBe("PUNTOS_TERMINOS");
    expect(
      await inscribirEnPuntosDesdePedido(ped.online, { pedidoId, aceptaTerminos: true }, null),
    ).toEqual({ terminosEnviados: true });
    await ajustarPuntos(ped.admin, c.id, { puntos: 2000, motivo: "Saldo de prueba" });

    // Tope: 30 % de S/ 100.00 = S/ 30.00 = 1 500 puntos.
    const antes = await puntosParaPedido(ped.online, pedidoId);
    expect(antes).toMatchObject({
      estado: "inscrito",
      maximo: { puntos: 1500, monto: "30.00" },
      canje: null,
      codigoPendiente: null,
    });
    const { canjeId } = await pedirCodigoCanjeEnPedido(
      ped.online,
      { pedidoId, puntos: 500 },
      null,
      { claves },
    );
    expect((await puntosParaPedido(ped.online, pedidoId))?.codigoPendiente).toEqual({
      id: canjeId,
      puntos: 500,
      monto: "10.00",
    });
    await liberarCanjeDelPedido(ped.online, pedidoId, null);
    expect((await puntosParaPedido(ped.online, pedidoId))?.codigoPendiente).toBeNull();
    await canjearEnPedido(pedidoId, 500);
    const despues = await puntosParaPedido(ped.online, pedidoId);
    expect(despues?.canje).toMatchObject({ puntos: 500, monto: "10.00" });
    expect(despues?.saldo).toMatchObject({ reservado: 500, disponible: 1500 });

    await enviarAPago(ped.online, pedidoId, null, {
      cuentasDePago: { yape: "999888777", plin: null },
    });
    expect(await puntosParaPedido(ped.online, pedidoId)).toBeNull();
  });
});
