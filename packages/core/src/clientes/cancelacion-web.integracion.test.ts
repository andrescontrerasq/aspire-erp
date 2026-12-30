// Derecho de cancelación de una clienta de la tienda web (docs/modulos/clientes.md, sección 14;
// migración 0063) contra el PostgreSQL local. El pedido se crea y se avisa su pago con el rol
// `aspire_api`; se procesa y se anonimiza con el de la app. Requiere `API_DATABASE_URL`.
import { solicitudPedido } from "@aspire/contratos";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import {
  cliente,
  clienteSolicitudCancelacion,
  correo,
  cuponUso,
  garantiaCaso,
  outbox,
  pagoPasarela,
  pedidoWeb,
  registroAuditoria,
  reservaStock,
  sku,
  ventaLinea,
} from "@aspire/db/schema";
import { crearSimulador } from "@aspire/pasarela/simulador";
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { publicarEnWeb } from "../catalogo/publicacion-web";
import { crearCupon } from "../cupones/servicio";
import { borrarContactosVencidos } from "../garantias/servicio-cancelacion";
import { anularCaso, cerrarCaso, recibirCaso, verCaso } from "../garantias/servicio-casos";
import { fijarPlazosProducto } from "../garantias/servicio-lecturas";
import { actorDemo, cerrarEventosDePrueba, codigoDe, dniLibre } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { cancelarPedidoWebPagado, despacharPedidoWeb } from "../tienda/servicio-despacho-web";
import { borrarPedidosWebVencidos } from "../tienda/servicio-cancelacion-web";
import {
  marcarDevolucionHechaAMano,
  procesarAvisoPago,
  registrarAvisoPasarela,
  resolverPagoARevisar,
} from "../tienda/servicio-pago-web";
import { cancelarPedidoWeb, crearPedidoWeb, vencerPedidosWeb } from "../tienda/servicio-pedido-web";
import { crearTokenServicio, desactivarTokenServicio } from "../tienda/servicio-tokens";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  anonimizarCliente,
  atenderSolicitudSinFicha,
  crearCliente,
  previaCancelacion,
  previaSolicitudSinFicha,
  registrarSolicitudSinFicha,
  solicitudesSinFicha,
} from ".";

const urlApp = process.env.DATABASE_URL;
const db = () => obtenerDb();
const sim = crearSimulador();
const nombreToken = `cancelacion-web-${randomBytes(3).toString("hex")}`;
const OK = { confirmacion: "ANONIMIZAR", saldoInformado: true };
const PRECIO = "89.90";
const ENVIO = "10.00";
const TOTAL = "99.90";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let tienda = "";
let tokenId = "";
let skuId = "";
const conEventos: string[] = [];

async function conApi<T>(fn: () => Promise<T>): Promise<T> {
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
  try {
    return await fn();
  } finally {
    await cerrarDb();
    process.env.DATABASE_URL = urlApp;
  }
}

beforeAll(async () => {
  const pos = await prepararPos("it.canweb");
  admin = pos.admin;
  encargada = pos.encargada1;
  vendedora = pos.vendedora;
  tienda = pos.tienda2;
  operaciones = await actorDemo("demo.operaciones");
  tokenId = (await crearTokenServicio({ nombre: nombreToken })).id;
  skuId = await skuConStock({ precio: PRECIO, stock: 1, costo: "40.000000" });
  const [s] = await db()
    .select({ codigo: sku.codigoSku, productoId: sku.productoId })
    .from(sku)
    .where(eq(sku.id, skuId));
  conEventos.push(skuId, s!.productoId);
  await publicarEnWeb(admin, s!.productoId, true, null);
  await cargarStockDePrueba({
    codigoSku: s!.codigo,
    codigoLocal: "CEN",
    cantidad: 20,
    costo: "40.00",
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
});

afterAll(async () => {
  await cerrarEventosDePrueba(conEventos);
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
});

interface Clienta {
  dni: string;
  cuenta: string;
}

async function clienta(): Promise<Clienta> {
  const cuenta = randomUUID();
  conEventos.push(cuenta);
  return { dni: await dniLibre(), cuenta };
}

const correoAlAzar = () => `lucia.${randomBytes(4).toString("hex")}@example.com`;

/** Un pedido web sin pagar, a domicilio, creado como la API. */
async function pedir(c: Clienta, email = correoAlAzar()): Promise<{ id: string; numero: string }> {
  const s = solicitudPedido.parse({
    pedido_tienda_id: randomUUID(),
    lineas: [{ sku_id: skuId, cantidad: 1, precio_unitario_esperado: PRECIO }],
    cliente: {
      tipo_documento: "dni",
      numero_documento: c.dni,
      nombre: "Lucía Cancela",
      correo: email,
      telefono: "987654321",
      cliente_web_id: c.cuenta,
      consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
    },
    comprobante: { tipo: "boleta" },
    entrega: {
      tipo: "despacho",
      direccion: "Av. Larco 123",
      referencia: "Puerta verde",
      ubigeo: "150122",
    },
    costo_envio_esperado: ENVIO,
    total_esperado: TOTAL,
  });
  const r = await conApi(() => crearPedidoWeb(tokenId, randomUUID(), s, {}));
  if (r.estado !== 201) throw new Error(`No se creó el pedido: ${JSON.stringify(r)}`);
  const numero = r.cuerpo.pedido_id;
  const [p] = await db()
    .select({ id: pedidoWeb.id, tienda: pedidoWeb.pedidoTiendaId })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.numero, numero));
  conEventos.push(p!.tienda);
  return { id: p!.id, numero };
}

/** Guarda un aviso de cobro como la API; no lo procesa. */
async function avisar(
  numero: string,
  transaccionId = randomUUID().replaceAll("-", ""),
  montoCentimos = 9990,
): Promise<string | null> {
  const verificado = sim.pasarela.verificarAviso(
    sim.avisoDe(numero, {
      origen: "ipn",
      montoCentimos,
      transaccionId,
    }),
    "ipn",
  );
  if (verificado.tipo !== "verificado") throw new Error("Firma inválida en el simulador.");
  const aviso = await conApi(() => registrarAvisoPasarela("simulador", verificado, {}));
  return aviso.tipo === "registrado" ? aviso.id : null;
}

async function pedirYPagar(c: Clienta, email = correoAlAzar()): Promise<string> {
  const { id, numero } = await pedir(c, email);
  const cobro = await avisar(numero);
  if (!cobro) throw new Error("El aviso no se guardó.");
  expect(await procesarAvisoPago(cobro, {})).toBe("pagado");
  return id;
}

const HORA = 3_600_000;
const DIA = 24 * HORA;

/** Un pedido web que nadie pagó, vencido hace `hace` (por defecto, media hora). */
async function pedidoVencido(c: Clienta, email = correoAlAzar(), hace = HORA / 2) {
  const p = await pedir(c, email);
  // El tarifario de prueba rige desde hoy: se crea ahora y se le retrasa el vencimiento.
  await db()
    .update(pedidoWeb)
    .set({ venceEn: new Date(Date.now() - hace) })
    .where(eq(pedidoWeb.id, p.id));
  await vencerPedidosWeb({ soloPedidos: [p.id] });
  return p;
}

async function dueno(consulta: SQL): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Falta MIGRATION_DATABASE_URL (ADR 0017).");
  await cerrarDb();
  process.env.DATABASE_URL = url;
  try {
    await db().execute(consulta);
  } finally {
    await cerrarDb();
    process.env.DATABASE_URL = urlApp;
  }
}

/** Lo que hace «Mis compras» al confirmar el código: la app no puede crear vínculos. */
const vincular = (clienteId: string, cuenta: string) =>
  dueno(sql`insert into erp.cliente_vinculo_web (cliente_id, cliente_web_id)
    values (${clienteId}::uuid, ${cuenta}::uuid)`);

async function fichaEnTienda(numeroDocumento: string, email: string | null = null) {
  const f = await crearCliente(admin, {
    tipoDocumento: "1",
    numeroDocumento,
    nombre: "Lucía Cancela",
    telefono: "987654321",
    email,
  });
  return f.id;
}

const hoyLima = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
const SOLICITUD = { canal: "correo" as const, verificacion: "Mostró su DNI por videollamada" };

const solicitar = (datos: { dni?: string; correo?: string; casoNumero?: string }) =>
  registrarSolicitudSinFicha(admin, {
    ...SOLICITUD,
    recibidaEl: hoyLima(),
    documento: datos.dni ? { tipo: "1", numero: datos.dni } : null,
    correo: datos.correo ?? null,
    casoNumero: datos.casoNumero ?? null,
  });
const atender = (solicitudId: string, extra: object = {}) =>
  atenderSolicitudSinFicha(admin, { solicitudId, confirmacion: "ANONIMIZAR", ...extra });

/** Los eventos de anonimización que salieron para estas entidades. */
async function eventos(...ids: string[]): Promise<string[]> {
  const filas = await db()
    .select({ tipo: outbox.tipo, id: outbox.entidadId })
    .from(outbox)
    .where(
      and(
        inArray(outbox.entidadId, ids),
        inArray(outbox.tipo, ["cliente_anonimizado", "pedido_anonimizado"]),
      ),
    );
  return filas.map((f) => `${f.tipo}:${f.id}`).sort();
}
const idTienda = async (id: string) => (await leer(id)).pedidoTiendaId;

const VACIO = {
  nombre: "Cliente anonimizado",
  correo: "—",
  telefono: "—",
  numeroDocumento: "00000000",
  direccion: "—",
  referencia: null,
  clienteWebId: null,
};

const despachar = (id: string) =>
  despacharPedidoWeb(operaciones, id, { courier: "Olva", guia: "OLV-1" }, null);

async function leer(id: string) {
  const [p] = await db().select().from(pedidoWeb).where(eq(pedidoWeb.id, id));
  return p!;
}

async function fichaDe(id: string): Promise<string> {
  const { clienteId } = await leer(id);
  if (!clienteId) throw new Error("El pedido no tiene ficha.");
  return clienteId;
}

const correosDe = (pedidoId: string) =>
  db()
    .select({ para: correo.para, estado: correo.estado })
    .from(correo)
    .where(and(eq(correo.entidad, "pedido_web"), eq(correo.entidadId, pedidoId)));

describe("anonimizar a una clienta de la web", () => {
  it("CA-15: con un pedido web despachado queda sin datos; montos, estado y venta no cambian", async () => {
    const c = await clienta();
    const id = await pedirYPagar(c);
    await despachar(id);
    const antes = await leer(id);
    await anonimizarCliente(admin, { clienteId: await fichaDe(id), ...OK });
    const despues = await leer(id);
    expect(despues).toMatchObject({
      nombre: "Cliente anonimizado",
      correo: "—",
      telefono: "—",
      numeroDocumento: "00000000",
      direccion: "—",
      referencia: null,
      estado: "despachado",
      total: antes.total,
      ventaId: antes.ventaId,
      clienteId: antes.clienteId,
    });
    expect(JSON.stringify(despues)).not.toContain(c.cuenta);
    const [f] = await db().select().from(cliente).where(eq(cliente.id, antes.clienteId!));
    expect(f?.anonimizadaEn).not.toBeNull();
  });

  it("CA-16: con un pedido web pagado y cancelado también se anonimiza", async () => {
    const c = await clienta();
    const id = await pedirYPagar(c);
    await cancelarPedidoWebPagado(admin, id, { motivo: "Prueba CA-16" }, null);
    // C18 (14.8): primero se termina de devolver su dinero.
    const anonimizar = async () =>
      anonimizarCliente(admin, { clienteId: await fichaDe(id), ...OK });
    expect(await codigoDe(anonimizar())).toBe("CLIENTE_CON_PENDIENTES");
    await db()
      .update(pagoPasarela)
      .set({ estado: "enviada", operacionDevolucion: "DEV-16", procesadoEn: new Date() })
      .where(and(eq(pagoPasarela.pedidoWebId, id), eq(pagoPasarela.tipo, "devolucion")));
    await anonimizar();
    const despues = await leer(id);
    expect(despues).toMatchObject({
      estado: "cancelado",
      correo: "—",
      numeroDocumento: "00000000",
    });
    expect(JSON.stringify(despues)).not.toContain(c.cuenta);
  });

  it("CA-17: los correos de sus pedidos quedan sin destinatario aunque la ficha tenga otro correo", async () => {
    const c = await clienta();
    // El segundo pedido cambia el correo de la ficha (CW-07): el del primero ya no está en ella.
    const primero = await pedirYPagar(c);
    await despachar(primero);
    const segundo = await pedirYPagar(c);
    await despachar(segundo);
    await anonimizarCliente(admin, { clienteId: await fichaDe(segundo), ...OK });
    const correos = [...(await correosDe(primero)), ...(await correosDe(segundo))];
    expect(correos.length).toBeGreaterThanOrEqual(4);
    for (const x of correos) expect(x).toEqual({ para: null, estado: "fallido" });
  });

  it("CA-18: la app no vacía la cuenta web de un pedido sin anonimizar", async () => {
    const { id } = await pedir(await clienta());
    await expect(
      db().update(pedidoWeb).set({ clienteWebId: null }).where(eq(pedidoWeb.id, id)),
    ).rejects.toMatchObject({
      cause: { constraint_name: "pedido_web_cuenta_salvo_anonimizado" },
    });
  });
});

describe("pedidos web sin ficha (14.8, C16 a C19)", () => {
  it("CA-19: sin ficha, la solicitud con su DNI vacía el pedido y se vacía ella misma", async () => {
    const c = await clienta();
    const p = await pedidoVencido(c);
    const antes = await leer(p.id);
    const s = await solicitar({ dni: c.dni });
    expect(s.clienteId).toBeNull();
    const pendiente = (await solicitudesSinFicha(admin)).find((x) => x.id === s.id);
    expect(pendiente).toMatchObject({ estado: "pendiente", documento: { numero: c.dni } });

    expect(await previaSolicitudSinFicha(admin, s.id)).toMatchObject({
      pedidosSinFicha: 1,
      pendientes: [],
      fichaId: null,
    });
    await atender(s.id);

    const despues = await leer(p.id);
    expect(despues).toMatchObject({
      ...VACIO,
      estado: "vencido",
      total: antes.total,
      ubigeo: antes.ubigeo,
      clienteId: null,
      ventaId: null,
    });
    const [fila] = await db()
      .select()
      .from(clienteSolicitudCancelacion)
      .where(eq(clienteSolicitudCancelacion.id, s.id));
    expect(fila).toMatchObject({
      tipoDocumento: null,
      numeroDocumento: null,
      correo: null,
      filasVaciadas: 1,
      atendidaPor: admin.id,
    });
    expect(await codigoDe(atender(s.id))).toBe("SOLICITUD_YA_ATENDIDA");
    const auditoria = await db()
      .select()
      .from(registroAuditoria)
      .where(eq(registroAuditoria.entidadId, s.id));
    expect(auditoria).toHaveLength(2);
    expect(JSON.stringify(auditoria)).not.toContain(c.dni);
    expect(await eventos(await idTienda(p.id), c.cuenta)).toEqual([
      `pedido_anonimizado:${await idTienda(p.id)}`,
    ]);
  });

  it("C1 y C16: solo admin; si el documento tiene ficha, la solicitud va a la ficha", async () => {
    const c = await clienta();
    expect(
      await codigoDe(
        registrarSolicitudSinFicha(encargada, {
          ...SOLICITUD,
          recibidaEl: hoyLima(),
          documento: { tipo: "1", numero: c.dni },
        }),
      ),
    ).toBe("NO_AUTORIZADO");
    const ficha = await fichaEnTienda(c.dni);
    expect((await solicitar({ dni: c.dni })).clienteId).toBe(ficha);
  });

  it("si la ficha nació después, se atiende desde ella y la solicitud también queda vacía", async () => {
    const c = await clienta();
    const s = await solicitar({ dni: c.dni });
    const ficha = await fichaEnTienda(c.dni);
    expect(await codigoDe(atender(s.id))).toBe("SOLICITUD_CON_FICHA");
    await anonimizarCliente(admin, { clienteId: ficha, ...OK });
    const vista = (await solicitudesSinFicha(admin)).find((x) => x.id === s.id);
    expect(vista).toMatchObject({ estado: "atendida", documento: null });
  });

  it("CA-20: una sola confirmación vacía la ficha y su pedido cancelado", async () => {
    const c = await clienta();
    const ficha = await fichaEnTienda(c.dni);
    const p = await pedir(c);
    await conApi(() => cancelarPedidoWeb(p.numero, "abandono"));
    expect(await previaCancelacion(admin, ficha)).toMatchObject({ pedidosSinFicha: 1 });
    const r = await anonimizarCliente(admin, { clienteId: ficha, ...OK });
    expect(r).toMatchObject({ pedidosTienda: 1, eventosTienda: 0 });
    expect(await leer(p.id)).toMatchObject({ ...VACIO, estado: "cancelado" });
  });

  it("CA-21: esperando el pago frena; desde la hora en que vence, ya no", async () => {
    const c = await clienta();
    const ficha = await fichaEnTienda(c.dni);
    const p = await pedir(c);
    const { venceEn } = await leer(p.id);
    const anonimizar = (ahora: Date) =>
      anonimizarCliente(admin, { clienteId: ficha, ...OK }, null, ahora);
    expect(await codigoDe(anonimizar(new Date(venceEn.getTime() - 20 * 60_000)))).toBe(
      "CLIENTE_CON_PENDIENTES",
    );
    expect((await leer(p.id)).numeroDocumento).toBe(c.dni);
    await anonimizar(new Date(venceEn.getTime() + 60_000));
    expect(await leer(p.id)).toMatchObject(VACIO);
  });

  it("CA-22: un cobro sin procesar o «a revisar» frena", async () => {
    const c = await clienta();
    const ficha = await fichaEnTienda(c.dni);
    const p = await pedidoVencido(c);
    // Un monto distinto queda «a revisar».
    const cobro = await avisar(p.numero, undefined, 9000);
    const anonimizar = () => anonimizarCliente(admin, { clienteId: ficha, ...OK });
    expect(await codigoDe(anonimizar())).toBe("CLIENTE_CON_PENDIENTES");
    expect(await procesarAvisoPago(cobro!)).toBe("a_revisar");
    expect(await codigoDe(anonimizar())).toBe("CLIENTE_CON_PENDIENTES");
    await resolverPagoARevisar(
      admin,
      cobro!,
      { resolucion: "devuelto", operacion: "123456", motivo: "Se devolvió" },
      null,
    );
    await anonimizar();
    expect(await leer(p.id)).toMatchObject(VACIO);
  });

  it("CA-23: la devolución pendiente frena; hecha, se anonimiza y conserva monto y transacción", async () => {
    const c = await clienta();
    const ficha = await fichaEnTienda(c.dni);
    const p = await pedidoVencido(c);
    // Se simula el pago tardío sin stock: pedido cancelado con su devolución pedida.
    const cobro = await avisar(p.numero);
    const ahora = new Date();
    await db()
      .update(pagoPasarela)
      .set({ resultado: "tardio_sin_stock", procesadoEn: ahora })
      .where(eq(pagoPasarela.id, cobro!));
    await db()
      .update(pedidoWeb)
      .set({
        estado: "cancelado",
        motivoCancelacion: "pago_tardio_sin_stock",
        canceladoEn: ahora,
      })
      .where(eq(pedidoWeb.id, p.id));
    const [origen] = await db().select().from(pagoPasarela).where(eq(pagoPasarela.id, cobro!));
    const [dev] = await db()
      .insert(pagoPasarela)
      .values({
        proveedor: origen!.proveedor,
        pedidoWebId: p.id,
        tipo: "devolucion",
        transaccionId: origen!.transaccionId,
        estado: "fallida",
        monto: origen!.monto,
        moneda: origen!.moneda,
      })
      .returning({ id: pagoPasarela.id });
    const anonimizar = () => anonimizarCliente(admin, { clienteId: ficha, ...OK });
    expect(await codigoDe(anonimizar())).toBe("CLIENTE_CON_PENDIENTES");
    await marcarDevolucionHechaAMano(admin, dev!.id, "987654", null);
    await anonimizar();
    expect(await leer(p.id)).toMatchObject({ ...VACIO, estado: "cancelado" });
    const [d] = await db().select().from(pagoPasarela).where(eq(pagoPasarela.id, dev!.id));
    expect(d).toMatchObject({ monto: TOTAL, transaccionId: origen!.transaccionId });
  });

  it("CA-24: con su correo y el DNI de su mamá se muestra; solo se vacía si se marca", async () => {
    const [lucia, mama] = [await clienta(), await clienta()];
    const email = correoAlAzar();
    const ficha = await fichaEnTienda(lucia.dni, email);
    const sinMarcar = await pedidoVencido(mama, email);
    const marcado = await pedidoVencido(mama, email);
    const previa = await previaCancelacion(admin, ficha);
    expect(previa.pedidosSinFicha).toBe(0);
    expect(previa.pedidosPorMarcar.map((p) => p.id).sort()).toEqual(
      [sinMarcar.id, marcado.id].sort(),
    );
    expect(previa.pedidosPorMarcar[0]!.documentoTermina).toBe(mama.dni.slice(-3));
    // Su cuenta se ofrece también, pero solo vale junto con uno de esos pedidos (C29).
    expect(previa.cuentasSinVerificar).toMatchObject([
      { id: mama.cuenta, conPedidoPorMarcar: true, tambienOtroDocumento: true },
    ]);
    const anonimizar = (pedidosMarcados: string[]) =>
      anonimizarCliente(admin, {
        clienteId: ficha,
        ...OK,
        pedidosMarcados,
        cuentasMarcadas: [mama.cuenta],
      });
    expect(await codigoDe(anonimizar([]))).toBe("CUENTA_NO_CORRESPONDE");
    expect(await anonimizar([marcado.id])).toMatchObject({ eventosTienda: 1, pedidosTienda: 1 });
    expect((await leer(sinMarcar.id)).numeroDocumento).toBe(mama.dni);
    expect(await leer(marcado.id)).toMatchObject(VACIO);
  });

  it("CA-25: dos pedidos con su DNI desde dos cuentas se vacían los dos", async () => {
    const c = await clienta();
    const otra = { dni: c.dni, cuenta: (await clienta()).cuenta };
    const pedidos = [await pedidoVencido(c), await pedidoVencido(otra)];
    await atender((await solicitar({ dni: c.dni })).id);
    for (const p of pedidos) expect(await leer(p.id)).toMatchObject(VACIO);
  });

  it("la base no vacía un pedido con ficha, por pagar o con un cobro abierto", async () => {
    const c = await clienta();
    const abierto = await pedir(c);
    const conCobro = await pedidoVencido(c);
    await avisar(conCobro.numero);
    for (const id of [abierto.id, conCobro.id, randomUUID()]) {
      await expect(
        db().execute(sql`select erp.vaciar_pedidos_web_sin_ficha(array[${id}::uuid], now())`),
      ).rejects.toMatchObject({ cause: { code: "22023" } });
    }
  });
});

describe("pago tardío de un pedido anonimizado (C21)", () => {
  async function anonimizado(como: "vencido" | "abandono") {
    const c = await clienta();
    const p = como === "vencido" ? await pedidoVencido(c) : await pedir(c);
    if (como === "abandono") await conApi(() => cancelarPedidoWeb(p.numero, "abandono"));
    await atender((await solicitar({ dni: c.dni })).id);
    return p;
  }
  const reservasActivas = (id: string) =>
    db()
      .select({ id: reservaStock.id })
      .from(reservaStock)
      .where(and(eq(reservaStock.origenId, id), eq(reservaStock.estado, "activa")));

  it("CA-26, CA-28 y CA-29: queda a revisar una vez, sin ficha, venta, reserva ni correo; se cierra", async () => {
    const p = await anonimizado("vencido");
    const correosAntes = await correosDe(p.id);
    const transaccion = randomUUID().replaceAll("-", "");
    const cobro = await avisar(p.numero, transaccion);
    expect(await procesarAvisoPago(cobro!)).toBe("a_revisar");
    expect(await avisar(p.numero, transaccion)).toBeNull();
    const cobros = await db().select().from(pagoPasarela).where(eq(pagoPasarela.pedidoWebId, p.id));
    expect(cobros).toHaveLength(1);
    expect(cobros[0]).toMatchObject({ resultado: "a_revisar", ultimoError: "anonimizado" });
    expect(await leer(p.id)).toMatchObject({ estado: "vencido", clienteId: null, ventaId: null });
    expect(await reservasActivas(p.id)).toEqual([]);

    await resolverPagoARevisar(
      admin,
      cobro!,
      { resolucion: "devuelto", operacion: "123456", motivo: "Devuelto en el panel" },
      null,
    );
    expect(await correosDe(p.id)).toEqual(correosAntes);
    const delCobro = await db().select().from(correo).where(eq(correo.entidadId, cobro!));
    expect(delCobro).toEqual([]);
  });

  it("CA-27: cancelado por abandono: igual, sin pedir la devolución", async () => {
    const p = await anonimizado("abandono");
    const antes = await leer(p.id);
    const cobro = await avisar(p.numero);
    expect(await procesarAvisoPago(cobro!)).toBe("a_revisar");
    expect(await leer(p.id)).toEqual(antes);
    const pagos = await db().select().from(pagoPasarela).where(eq(pagoPasarela.pedidoWebId, p.id));
    expect(pagos.map((x) => x.tipo)).toEqual(["cobro"]);
  });

  it("CA-30: pagado, despachado y anonimizado: el segundo cobro se devuelve completo", async () => {
    const id = await pedirYPagar(await clienta());
    await despachar(id);
    await anonimizarCliente(admin, { clienteId: await fichaDe(id), ...OK });
    const antes = await leer(id);
    const cobro = await avisar(antes.numero);
    expect(await procesarAvisoPago(cobro!)).toBe("doble");
    expect(await leer(id)).toEqual(antes);
    const [dev] = await db()
      .select()
      .from(pagoPasarela)
      .where(and(eq(pagoPasarela.pedidoWebId, id), eq(pagoPasarela.tipo, "devolucion")));
    expect(dev).toMatchObject({ estado: "pendiente", monto: TOTAL });
  });
});

describe("borrado automático (C20 y C26)", () => {
  it("CA-31 a CA-33: a los 29 días no, a los 30 sí; con un cobro devuelto, no; y una sola vez", async () => {
    const c = await clienta();
    const [reciente, cumplido, conCobro] = [
      await pedidoVencido(c, undefined, 29 * DIA),
      await pedidoVencido(c, undefined, 30 * DIA),
      await pedidoVencido(c, undefined, 40 * DIA),
    ];
    const cobro = await avisar(conCobro.numero, undefined, 9000);
    await procesarAvisoPago(cobro!);
    await resolverPagoARevisar(
      admin,
      cobro!,
      { resolucion: "devuelto", operacion: "1", motivo: "Se devolvió" },
      null,
    );
    const contados = await borrarPedidosWebVencidos({ soloContar: true });
    expect(contados.pedidos).toBeGreaterThanOrEqual(1);
    expect((await leer(cumplido.id)).numeroDocumento).toBe(c.dni);

    // Con lotes de uno se prueba también el recorrido.
    await borrarPedidosWebVencidos({ lote: 1 });
    expect(await leer(cumplido.id)).toMatchObject({ ...VACIO, estado: "vencido" });
    expect((await leer(reciente.id)).numeroDocumento).toBe(c.dni);
    expect((await leer(conCobro.id)).numeroDocumento).toBe(c.dni);
    expect(await eventos(await idTienda(cumplido.id), c.cuenta)).toEqual([]);

    const antes = await leer(cumplido.id);
    expect(await borrarPedidosWebVencidos()).toEqual({ pedidos: 0 });
    expect(await leer(cumplido.id)).toEqual(antes);
    const [a] = await db()
      .select({ despues: registroAuditoria.despues, usuario: registroAuditoria.usuarioId })
      .from(registroAuditoria)
      .where(
        and(
          eq(registroAuditoria.accion, "anonimizar"),
          eq(registroAuditoria.entidad, "pedido_web"),
        ),
      )
      .orderBy(desc(registroAuditoria.fecha))
      .limit(1);
    expect(a).toMatchObject({ usuario: null, despues: { automatico: true, pedidos: 1 } });
  });
});

describe("cupones (C22 y C23)", () => {
  it("CA-34 y CA-35: el uso queda sin documento con su descuento, y puede volver a usarlo", async () => {
    const c = await clienta();
    const codigo = `UNOXDNI-${randomBytes(3).toString("hex").toUpperCase()}`;
    await crearCupon(
      admin,
      {
        codigo,
        descripcion: "Uno por DNI",
        tipo: "porcentaje",
        valor: "10.00",
        alcance: "pedido",
        categoriaId: null,
        marcaId: null,
        canalWeb: true,
        canalTienda: true,
        canalChat: true,
        vigenteDesde: null,
        vigenteHasta: null,
        usosMaximos: null,
        usosPorDocumento: 1,
        compraMinima: null,
        topeDescuento: null,
      },
      null,
    );
    const producto = await skuConStock({ precio: "100.00", stock: 5, costo: "40.000000" });
    const { token } = await cajaLista();
    const comprar = (clienteId: string) =>
      registrarVenta(
        vendedora,
        token,
        ventaSimple(producto, 1, "90.00", { clienteId, cupon: codigo }),
        null,
      );
    const ficha = await fichaEnTienda(c.dni);
    const { ventaId } = await comprar(ficha);
    expect(await codigoDe(comprar(ficha))).toBe("CUPON_YA_USADO");
    expect((await previaCancelacion(admin, ficha)).cuponesReutilizables).toEqual([codigo]);
    await anonimizarCliente(admin, { clienteId: ficha, ...OK });
    const [uso] = await db().select().from(cuponUso).where(eq(cuponUso.ventaId, ventaId));
    expect(uso).toMatchObject({
      estado: "consumido",
      tipoDocumento: null,
      numeroDocumento: null,
      descuentoTotal: "10.00",
    });
    await comprar(await fichaEnTienda(c.dni));
  });
});

describe("garantías (C24 a C27)", () => {
  async function venderConGarantia(clienteId: string | null): Promise<string> {
    const producto = await skuConStock({ precio: "100.00", stock: 5, costo: "40.000000" });
    const [s] = await db().select({ p: sku.productoId }).from(sku).where(eq(sku.id, producto));
    await fijarPlazosProducto(
      admin,
      s!.p,
      { garantiaMeses: 12, garantiaProveedorMeses: null },
      null,
    );
    const { token } = await cajaLista();
    const { ventaId } = await registrarVenta(
      vendedora,
      token,
      ventaSimple(producto, 1, "100.00", { clienteId }),
      null,
    );
    const [l] = await db()
      .select({ id: ventaLinea.id })
      .from(ventaLinea)
      .where(eq(ventaLinea.ventaId, ventaId));
    return l!.id;
  }
  const recibir = (ventaLineaId: string, extra: object = {}) =>
    recibirCaso(
      vendedora,
      {
        localId: tienda,
        ventaLineaId,
        cantidad: 1,
        telefono: "987654321",
        falla: "No enciende",
        accesorios: "Caja",
        ...extra,
      },
      null,
    );
  const CONTACTO = { contactoNombre: "Lucía Cancela", consentimientoContacto: true };
  const leerCaso = async (id: string) =>
    (await db().select().from(garantiaCaso).where(eq(garantiaCaso.id, id)))[0]!;
  const SIN_CONTACTO = { contactoNombre: null, contactoTelefono: null };

  it("CA-37, CA-38 y CA-41: abierto frena; cerrado pierde el teléfono; el siguiente se abre sin ficha", async () => {
    const c = await clienta();
    const ficha = await fichaEnTienda(c.dni);
    const linea = await venderConGarantia(ficha);
    const caso = await recibir(linea);
    const anonimizar = () => anonimizarCliente(admin, { clienteId: ficha, ...OK });
    await expect(anonimizar()).rejects.toMatchObject({
      codigo: "CLIENTE_CON_PENDIENTES",
      message: expect.stringContaining(caso.numero) as string,
    });
    await cerrarCaso(encargada, caso.id, { resolucion: "reparado" }, null);
    const antes = await leerCaso(caso.id);
    await anonimizar();
    const despues = await leerCaso(caso.id);
    expect(despues).toEqual({
      ...antes,
      ...SIN_CONTACTO,
      contactoBorradoEn: expect.any(Date) as Date,
      updatedAt: despues.updatedAt,
    });
    expect((await verCaso(admin, caso.id)).clienteTelefono).toBeNull();

    expect(await codigoDe(recibir(linea))).toBe("CONTACTO_REQUERIDO");
    const [fichaAntes] = await db().select().from(cliente).where(eq(cliente.id, ficha));
    const nuevo = await recibir(linea, CONTACTO);
    expect(await leerCaso(nuevo.id)).toMatchObject({
      clienteId: null,
      contactoNombre: "Lucía Cancela",
      contactoTelefono: "987654321",
    });
    const [fichaDespues] = await db().select().from(cliente).where(eq(cliente.id, ficha));
    expect(fichaDespues).toEqual(fichaAntes);
  });

  it("CA-39: compró sin cliente y pide el borrado con el número de su caso", async () => {
    const caso = await recibir(await venderConGarantia(null), CONTACTO);
    const s = await solicitar({ casoNumero: caso.numero.toLowerCase() });
    expect(await codigoDe(atender(s.id))).toBe("CLIENTE_CON_PENDIENTES");
    await cerrarCaso(encargada, caso.id, { resolucion: "reparado" }, null);
    expect(await previaSolicitudSinFicha(admin, s.id)).toMatchObject({ casosGarantia: 1 });
    await atender(s.id);
    expect(await leerCaso(caso.id)).toMatchObject({ ...SIN_CONTACTO, estado: "cerrado" });
    expect(await codigoDe(solicitar({ casoNumero: "GR-999999999" }))).toBe("CASO_NO_EXISTE");
  });

  it("CA-40: a los 29 días de cerrar no se borra, a los 30 sí; un caso abierto, nunca", async () => {
    const hace = (dias: number) => new Date(Date.now() - dias * DIA);
    const abrir = async () => recibir(await venderConGarantia(null), CONTACTO);
    const [reciente, cerrado, anulado, abierto] = [
      await abrir(),
      await abrir(),
      await abrir(),
      await abrir(),
    ];
    await cerrarCaso(encargada, reciente.id, { resolucion: "reparado" }, null, hace(29));
    await cerrarCaso(encargada, cerrado.id, { resolucion: "reparado" }, null, hace(30));
    await anularCaso(admin, anulado.id, "Se registró por error", null, hace(30));
    expect((await borrarContactosVencidos({ soloContar: true })).casos).toBeGreaterThanOrEqual(2);
    expect((await leerCaso(cerrado.id)).contactoTelefono).toBe("987654321");
    await borrarContactosVencidos({ lote: 1 });
    for (const { id } of [cerrado, anulado]) expect(await leerCaso(id)).toMatchObject(SIN_CONTACTO);
    for (const { id } of [reciente, abierto])
      expect((await leerCaso(id)).contactoTelefono).toBe("987654321");
    expect(await borrarContactosVencidos()).toEqual({ casos: 0 });
  });

  it("la base no deja borrar el contacto de un caso abierto ni tocar otra cosa al borrarlo", async () => {
    const caso = await recibir(await venderConGarantia(null), CONTACTO);
    const borrar = (extra: object = {}) =>
      db()
        .update(garantiaCaso)
        .set({ ...SIN_CONTACTO, contactoBorradoEn: new Date(), ...extra })
        .where(eq(garantiaCaso.id, caso.id));
    await expect(borrar()).rejects.toMatchObject({
      cause: { constraint_name: "garantia_caso_contacto" },
    });
    await cerrarCaso(encargada, caso.id, { resolucion: "reparado" }, null);
    await expect(borrar({ falla: "Otra falla" })).rejects.toMatchObject({
      cause: { constraint_name: "garantia_caso_cerrado_no_cambia" },
    });
  });
});

describe("aviso a la tienda (C28 a C30)", () => {
  it.each([["la ficha ya existía"], ["la ficha nació del pedido"]])(
    "CA-42: la cuenta de la hija no se borra, sale el evento del pedido (%s)",
    async (variante) => {
      const mama = await clienta();
      if (variante === "la ficha ya existía") await fichaEnTienda(mama.dni);
      const id = await pedirYPagar(mama);
      await despachar(id);
      const ficha = await fichaDe(id);
      expect(await previaCancelacion(admin, ficha)).toMatchObject({
        cuentasVerificadas: 0,
        cuentasSinVerificar: [{ id: mama.cuenta, tambienOtroDocumento: false }],
      });
      await anonimizarCliente(admin, { clienteId: ficha, ...OK });
      const pedido = await idTienda(id);
      expect(await eventos(mama.cuenta, pedido)).toEqual([`pedido_anonimizado:${pedido}`]);
    },
  );

  it("CA-43: la vinculada siempre, la otra solo si se marca, y nunca la de otra ficha", async () => {
    const c = await clienta();
    const ficha = await fichaEnTienda(c.dni);
    const suya = (await clienta()).cuenta;
    await vincular(ficha, suya);
    // La cuenta de este pedido también compró con otro documento.
    await pedidoVencido(c);
    await pedidoVencido({ dni: await dniLibre(), cuenta: c.cuenta });
    // Y la de este hoy está vinculada a otra persona.
    const ajena = { dni: c.dni, cuenta: (await clienta()).cuenta };
    await vincular(await fichaEnTienda(await dniLibre()), ajena.cuenta);
    await pedidoVencido(ajena);

    const previa = await previaCancelacion(admin, ficha);
    expect(previa.cuentasVerificadas).toBe(1);
    expect(previa.cuentasSinVerificar).toMatchObject([
      { id: c.cuenta, tambienOtroDocumento: true, conPedidoPorMarcar: false },
    ]);
    const anonimizar = (cuentasMarcadas: string[]) =>
      anonimizarCliente(admin, { clienteId: ficha, ...OK, cuentasMarcadas });
    expect(await codigoDe(anonimizar([ajena.cuenta]))).toBe("CUENTA_NO_CORRESPONDE");
    const r = await anonimizar([c.cuenta]);
    expect(r).toMatchObject({ eventosTienda: 2, pedidosTienda: 2 });
    expect(await eventos(suya, c.cuenta, ajena.cuenta)).toEqual(
      [`cliente_anonimizado:${suya}`, `cliente_anonimizado:${c.cuenta}`].sort(),
    );
  });
});
