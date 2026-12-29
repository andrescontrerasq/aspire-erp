// El pago del pedido web contra PostgreSQL (docs/modulos/pago-web.md, sección 6, casos (int);
// docs/modulos/correo.md, sección 3; migración 0040). El aviso se guarda con el rol `aspire_api`
// (como la ruta de la API) y se procesa con el rol de la app (como el worker). Los avisos los firma
// el simulador de la pasarela. Requiere `API_DATABASE_URL`. Se corre con `pnpm test:integracion`.
import { solicitudPedido } from "@aspire/contratos";
import {
  ErrorPermanente,
  ErrorTemporal,
  type CorreoParaEnviar,
  type ProveedorCorreo,
} from "@aspire/correo";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import {
  registroAuditoria as auditoria,
  caja,
  cliente,
  clienteContactoHistorial,
  comprobante,
  comprobanteLinea,
  correo,
  cuponUso,
  devolucion,
  devolucionLinea,
  local,
  movimientoKardex,
  outbox,
  pagoPasarela,
  pedidoWeb,
  puntosMovimiento,
  reservaStock,
  sku,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { crearSimulador, type OpcionesAviso } from "@aspire/pasarela/simulador";
import { and, asc, eq, inArray } from "drizzle-orm";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ErrorNoAutorizado } from "../acceso/permisos";
import type { ActorConDatos } from "../acceso/servicio";
import { listarCategorias, listarColores, listarGruposTalla } from "../catalogo/maestros";
import { crearProducto } from "../catalogo/productos";
import { publicarEnWeb } from "../catalogo/publicacion-web";
import { anonimizarCliente } from "../clientes/servicio-cancelacion";
import { crearCliente } from "../clientes/servicio-ficha";
import { crearCupon, type EntradaCupon } from "../cupones";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { cambiarEstadoLocal } from "../maestros";
import { esRucValido } from "../maestros/validaciones";
import { actorDemo, almacenDeLocal, codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { crearProveedorDePrueba } from "../pruebas/proveedor";
import { crearTiendaDePrueba } from "../pruebas/tienda";
import { procesarComprobante } from "../facturacion/servicio-envio";
import { inscribirEnPuntos } from "../puntos/servicio";
import { bloquearExistencias, registrarMovimientos } from "../inventario/servicio-kardex";
import { diaEnLima } from "../acceso/vigencia";
import { tomarCorrelativo, tomarCorrelativoDeLocal } from "../ventas/servicio-correlativo";
import { registrarVenta } from "../ventas/servicio-venta";
import { encolarCorreoPedido } from "./servicio-correo";
import { borrarDestinatariosVencidos, enviarCorreosPendientes } from "./servicio-correo";
import {
  confirmarPagoWeb,
  mandarDevolucionesPendientes,
  marcarDevolucionHechaAMano,
  procesarAvisoPago,
  registrarAvisoPasarela,
  resolverPagoARevisar,
} from "./servicio-pago-web";
import { despacharPedidoWeb } from "./servicio-despacho-web";
import { avisosPedidosWeb, pendientesPagosWeb } from "./servicio-avisos-web";
import { cancelarPedidoWeb, crearPedidoWeb, vencerPedidosWeb } from "./servicio-pedido-web";
import { cancelarPedidoWebPagado } from "./servicio-despacho-web";
import { crearTokenServicio, desactivarTokenServicio } from "./servicio-tokens";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const urlApp = process.env.DATABASE_URL;
const sufijo = randomBytes(3).toString("hex").toUpperCase();
const nombreToken = `pago-web-${sufijo.toLowerCase()}`;
const sim = crearSimulador();
let admin: ActorConDatos;
let vendedora: ActorConDatos;
let tokenId = "";
const usadas = new Set<string>();
let A = ""; // 199.90, costo 110.00
let B = ""; // 89.90, costo 40.00
let U = ""; // 49.90, un solo par en el central (PG-09)
let T = ""; // 49.90, para los pagos tardíos con stock (PG-08, PG-11)
let tda2 = "";

const MIN = 60_000;
const en = (base: Date, ms: number) => new Date(base.getTime() + ms);

async function comoApp(): Promise<void> {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
}
async function comoApi(): Promise<void> {
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
}

async function productoConUnSku(precio: string): Promise<string> {
  const grupo = (await listarGruposTalla(admin)).find((g) => g.tallas.some((t) => t.activo));
  const color = (await listarColores(admin)).find((c) => c.activo);
  const hoja = (await listarCategorias(admin))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]))[0];
  if (!grupo || !color || !hoja) throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
  const codigo = `PG${randomBytes(5).toString("hex").toUpperCase()}`;
  const talla = grupo.tallas.find((t) => t.activo);
  const id = await crearProducto(
    admin,
    {
      codigo,
      nombre: `Producto pago ${codigo}`,
      descripcion: null,
      categoriaId: hoja.id,
      marcaId: null,
      grupoTallaId: grupo.id,
      tallaIds: talla ? [talla.id] : [],
      colorIds: [color.id],
      generarCodigos: true,
      precioBase: precio,
    },
    null,
  );
  await publicarEnWeb(admin, id, true, null);
  const [fila] = await obtenerDb().select({ id: sku.id }).from(sku).where(eq(sku.productoId, id));
  if (!fila) throw new Error("Falta el SKU.");
  usadas.add(id);
  usadas.add(fila.id);
  return fila.id;
}

async function stock(skuId: string, codigoLocal: string, cantidad: number, costo: string) {
  const [fila] = await obtenerDb()
    .select({ codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.id, skuId));
  await cargarStockDePrueba({
    codigoSku: fila?.codigo ?? "",
    codigoLocal,
    cantidad,
    costo,
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
}

async function nuevoCupon(cambios: Partial<EntradaCupon>): Promise<string> {
  const codigo = `${cambios.codigo ?? "PG"}${sufijo}${randomInt(100, 999)}`;
  await crearCupon(
    admin,
    {
      descripcion: "",
      tipo: "porcentaje",
      valor: "10.00",
      alcance: "pedido",
      categoriaId: null,
      marcaId: null,
      canalWeb: true,
      canalTienda: false,
      canalChat: false,
      vigenteDesde: null,
      vigenteHasta: null,
      usosMaximos: null,
      usosPorDocumento: 1,
      compraMinima: null,
      topeDescuento: null,
      ...cambios,
      codigo,
    },
    null,
  );
  return codigo;
}

const dni = () => String(randomInt(10_000_000, 99_999_999));
function rucAlAzar(): string {
  for (;;) {
    const ruc = `20${String(randomInt(100_000_000, 999_999_999))}`;
    if (esRucValido(ruc)) return ruc;
  }
}

interface Pedido {
  id: string;
  numero: string;
  total: string;
  centimos: number;
  documento: string;
}

/** Crea el pedido como la API (rol `aspire_api`) y vuelve al rol de la app. */
async function crearPedido(
  lineas: [string, number, string][],
  montos: { envio: string; total: string },
  ahora: Date,
  extra: {
    cupon?: string;
    cliente?: Record<string, unknown>;
    comprobante?: unknown;
    entrega?: unknown;
  } = {},
): Promise<Pedido> {
  const documento = (extra.cliente?.numero_documento as string | undefined) ?? dni();
  const s = solicitudPedido.parse({
    pedido_tienda_id: randomUUID(),
    lineas: lineas.map(([skuId, cantidad, p]) => ({
      sku_id: skuId,
      cantidad,
      precio_unitario_esperado: p,
    })),
    cliente: {
      tipo_documento: "dni",
      numero_documento: documento,
      nombre: "Lucía Prueba",
      correo: "lucia@example.com",
      telefono: "987654321",
      cliente_web_id: randomUUID(),
      consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
      ...extra.cliente,
    },
    comprobante: extra.comprobante ?? { tipo: "boleta" },
    entrega: extra.entrega ?? { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
    costo_envio_esperado: montos.envio,
    total_esperado: montos.total,
    ...(extra.cupon ? { cupon: extra.cupon } : {}),
  });
  await comoApi();
  const r = await crearPedidoWeb(tokenId, randomUUID(), s, { ahora });
  await comoApp();
  if (r.estado !== 201) throw new Error(`No se creó el pedido: ${JSON.stringify(r)}`);
  const [p] = await obtenerDb()
    .select({ id: pedidoWeb.id, total: pedidoWeb.total })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.numero, r.cuerpo.pedido_id));
  if (!p) throw new Error("Falta el pedido.");
  return {
    id: p.id,
    numero: r.cuerpo.pedido_id,
    total: p.total,
    centimos: Math.round(Number(p.total) * 100),
    documento,
  };
}

/** Un aviso firmado por el simulador, verificado y guardado como la API (rol `aspire_api`). */
async function avisar(
  p: Pedido,
  ahora: Date,
  opciones: Partial<OpcionesAviso> = {},
): Promise<{ id: string | null; transaccionId: string; tipo: string }> {
  const transaccionId = opciones.transaccionId ?? randomUUID().replaceAll("-", "");
  const campos = sim.avisoDe(p.numero, {
    origen: "ipn",
    montoCentimos: p.centimos,
    ...opciones,
    transaccionId,
  });
  const verificado = sim.pasarela.verificarAviso(campos, opciones.origen ?? "ipn");
  if (verificado.tipo !== "verificado") throw new Error("Firma inválida en el simulador.");
  await comoApi();
  const r = await registrarAvisoPasarela("simulador", verificado, { ahora });
  await comoApp();
  return { id: r.tipo === "registrado" ? r.id : null, transaccionId, tipo: r.tipo };
}

async function pagar(p: Pedido, ahora: Date, opciones: Partial<OpcionesAviso> = {}) {
  const aviso = await avisar(p, ahora, opciones);
  if (!aviso.id) throw new Error("El aviso no se guardó.");
  return { ...aviso, resultado: await procesarAvisoPago(aviso.id, { ahora }) };
}

/**
 * La tarea que vence reservas, solo para ese pedido: con hora futura vencería también los de los
 * archivos que corren a la vez.
 */
const vencer = (p: Pedido, ahora: Date) => vencerPedidosWeb({ ahora, soloPedidos: [p.id] });

async function leerPedido(id: string) {
  const [p] = await obtenerDb().select().from(pedidoWeb).where(eq(pedidoWeb.id, id));
  if (!p) throw new Error("Falta el pedido.");
  return p;
}

async function cobrosDe(pedidoId: string) {
  return obtenerDb()
    .select()
    .from(pagoPasarela)
    .where(eq(pagoPasarela.pedidoWebId, pedidoId))
    .orderBy(asc(pagoPasarela.createdAt), asc(pagoPasarela.id));
}

async function reservasDe(pedidoId: string) {
  return obtenerDb()
    .select({ estado: reservaStock.estado, cantidad: reservaStock.cantidad })
    .from(reservaStock)
    .where(and(eq(reservaStock.origen, "pedido_web"), eq(reservaStock.origenId, pedidoId)));
}

async function correosDe(pedidoId: string) {
  return obtenerDb()
    .select()
    .from(correo)
    .where(and(eq(correo.entidad, "pedido_web"), eq(correo.entidadId, pedidoId)));
}

/** Los correos de un cobro «a revisar» (sección 12), del más antiguo al más nuevo. */
async function correosDelCobro(cobroId: string) {
  return obtenerDb()
    .select()
    .from(correo)
    .where(and(eq(correo.entidad, "pago_pasarela"), eq(correo.entidadId, cobroId)))
    .orderBy(asc(correo.createdAt), asc(correo.id));
}

const atendido = (motivo: string) => ({ motivo, resolucion: "atendido", operacion: null });
const devuelto = (motivo: string, operacion: string | null) => ({
  motivo,
  resolucion: "devuelto",
  operacion,
});

async function ventaCompleta(ventaId: string) {
  const db = obtenerDb();
  const [v] = await db.select().from(venta).where(eq(venta.id, ventaId));
  const lineas = await db
    .select()
    .from(ventaLinea)
    .where(eq(ventaLinea.ventaId, ventaId))
    .orderBy(asc(ventaLinea.tipo), asc(ventaLinea.total));
  const pagos = await db.select().from(ventaPago).where(eq(ventaPago.ventaId, ventaId));
  const [cpe] = await db.select().from(comprobante).where(eq(comprobante.ventaId, ventaId));
  const ids = lineas.map((l) => l.id);
  const kardex = ids.length
    ? await db.select().from(movimientoKardex).where(inArray(movimientoKardex.ventaLineaId, ids))
    : [];
  return { v, lineas, pagos, cpe, kardex };
}

/** Un proveedor de correo que anota cada llamada (también las que fallan). */
function proveedorQueAnota() {
  const llamadas: CorreoParaEnviar[] = [];
  const fallos: Error[] = [];
  let enviados = 0;
  const proveedor: ProveedorCorreo = {
    enviar(c) {
      llamadas.push(c);
      const fallo = fallos.shift();
      if (fallo) return Promise.reject(fallo);
      enviados++;
      return Promise.resolve({ proveedorId: `anota-${String(llamadas.length)}` });
    },
  };
  return {
    proveedor,
    llamadas,
    enviados: () => enviados,
    fallar: (...e: Error[]) => fallos.push(...e),
  };
}

beforeAll(async () => {
  ({ admin, vendedora } = await prepararPos("it.pago"));
  tokenId = (await crearTokenServicio({ nombre: nombreToken })).id;
  const [f] = await obtenerDb()
    .select({ id: local.id })
    .from(local)
    .where(eq(local.codigo, "TDA2"));
  tda2 = f?.id ?? "";
  A = await productoConUnSku("199.90");
  B = await productoConUnSku("89.90");
  U = await productoConUnSku("49.90");
  T = await productoConUnSku("49.90");
  await stock(A, "CEN", 40, "110.00");
  await stock(B, "CEN", 40, "40.00");
  await stock(B, "TDA2", 5, "40.00");
  await stock(U, "CEN", 1, "20.00");
  await stock(T, "CEN", 10, "20.00");
});

afterAll(async () => {
  await comoApp();
  if (usadas.size > 0) {
    await obtenerDb()
      .update(outbox)
      .set({ estado: "enviado", enviadoEn: new Date() })
      .where(and(inArray(outbox.entidadId, [...usadas]), eq(outbox.estado, "pendiente")));
  }
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
});

describe("registrar el aviso (rol aspire_api)", () => {
  it("PG-04: el mismo aviso otra vez, y el respaldo del navegador, no se guardan dos veces", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const primero = await avisar(p, en(creado, MIN));
    expect(primero.tipo).toBe("registrado");
    const otraVez = await avisar(p, en(creado, MIN), { transaccionId: primero.transaccionId });
    expect(otraVez.tipo).toBe("repetido");
    const navegador = await avisar(p, en(creado, MIN), {
      transaccionId: primero.transaccionId,
      origen: "navegador",
    });
    expect(navegador.tipo).toBe("repetido");
    expect(await procesarAvisoPago(primero.id ?? "", { ahora: en(creado, MIN) })).toBe("pagado");
    expect(await procesarAvisoPago(primero.id ?? "", { ahora: en(creado, 2 * MIN) })).toBe(
      "pagado",
    );
    const cobros = await cobrosDe(p.id);
    expect(cobros).toHaveLength(1);
    const pedido = await leerPedido(p.id);
    const ventas = await obtenerDb()
      .select({ id: venta.id })
      .from(venta)
      .where(eq(venta.id, pedido.ventaId ?? ""));
    expect(ventas).toHaveLength(1);
    expect(
      await obtenerDb()
        .select()
        .from(ventaPago)
        .where(eq(ventaPago.ventaId, pedido.ventaId ?? "")),
    ).toHaveLength(1);
    expect(await correosDe(p.id)).toHaveLength(1);
  });

  it("PG-14: no guarda el correo ni el nombre del titular; de la tarjeta, la marca y 4 dígitos", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const aviso = await avisar(p, en(creado, MIN));
    const [fila] = await cobrosDe(p.id);
    const texto = JSON.stringify(fila);
    expect(texto).not.toMatch(/clienta@ejemplo\.pe|lucia@example\.com|Titular|De Prueba/);
    expect(fila).toMatchObject({
      tipo: "cobro",
      estado: "aprobado",
      monto: "99.90",
      moneda: "PEN",
    });
    expect(fila?.ultimosDigitos ?? "").toMatch(/^(\d{4})?$/);
    expect(aviso.id).toBe(fila?.id);
  });

  it("un aviso de una orden que no existe no guarda nada", async () => {
    const campos = sim.avisoDe("PW-999999", { origen: "ipn", montoCentimos: 100 });
    const v = sim.pasarela.verificarAviso(campos, "ipn");
    if (v.tipo !== "verificado") throw new Error("Firma inválida en el simulador.");
    await comoApi();
    const r = await registrarAvisoPasarela("simulador", v);
    await comoApp();
    expect(r).toEqual({ tipo: "pedido_no_existe" });
  });
});

describe("pagar (PG-03, CW-01, CW-05, CW-06, CO-01)", () => {
  let p: Pedido;
  let ventaId = "";

  it("PG-03: aviso aprobado con la reserva vigente: pedido pagado con su venta web", async () => {
    const creado = new Date();
    p = await crearPedido(
      [
        [A, 1, "199.90"],
        [B, 1, "89.90"],
      ],
      { envio: "0.00", total: "289.80" },
      creado,
    );
    const r = await pagar(p, en(creado, 5 * MIN));
    expect(r.resultado).toBe("pagado");
    const pedido = await leerPedido(p.id);
    expect(pedido).toMatchObject({ estado: "pagado", motivoCancelacion: null });
    expect(pedido.pagadoEn?.getTime()).toBe(en(creado, 5 * MIN).getTime());
    ventaId = pedido.ventaId ?? "";
    const { v, pagos, cpe, kardex } = await ventaCompleta(ventaId);
    const [web] = await obtenerDb()
      .select({ id: local.id })
      .from(local)
      .where(eq(local.codigo, "WEB"));
    expect(v).toMatchObject({
      canal: "web",
      localId: web?.id,
      almacenId: pedido.almacenOrigenId,
      vendedoraId: null,
      createdBy: null,
      cajaId: null,
      turnoCajaId: null,
      clienteId: pedido.clienteId,
    });
    expect(cpe).toMatchObject({ serie: "B004", tipoDocumento: "03", estadoSunat: "pendiente" });
    expect(pagos).toEqual([
      expect.objectContaining({
        medioPago: "pasarela",
        monto: "289.80",
        numeroOperacion: r.transaccionId,
        createdBy: null,
      }),
    ]);
    expect(kardex).toHaveLength(2);
    expect(
      kardex.every((k) => k.tipo === "salida_venta" && k.almacenId === pedido.almacenOrigenId),
    ).toBe(true);
    expect(kardex.map((k) => k.cantidad).sort()).toEqual([-1, -1]);
    const reservas = await reservasDe(p.id);
    expect(reservas.map((x) => x.estado)).toEqual(["consumida", "consumida"]);
    const [cobro] = await cobrosDe(p.id);
    expect(cobro).toMatchObject({ resultado: "pagado" });
  });

  it("CW-01: boleta sin línea de envío; gravada 245.60, IGV 44.20, total 289.80", async () => {
    const { v, lineas, cpe } = await ventaCompleta(ventaId);
    expect(v).toMatchObject({ baseImponible: "245.60", igv: "44.20", total: "289.80" });
    expect(cpe).toMatchObject({ baseImponible: "245.60", igv: "44.20", total: "289.80" });
    expect(lineas.map((l) => [l.tipo, l.baseImponible, l.igv, l.total])).toEqual([
      ["producto", "76.19", "13.71", "89.90"],
      ["producto", "169.41", "30.49", "199.90"],
    ]);
  });

  it("CW-05: cada línea guarda el costo promedio del almacén de salida", async () => {
    const { lineas } = await ventaCompleta(ventaId);
    expect(lineas.map((l) => [l.skuId, l.costoUnitario])).toEqual([
      [B, "40.000000"],
      [A, "110.000000"],
    ]);
  });

  it("CW-06: DNI sin ficha: ficha nueva con canal web, cliente_web_id y el despacho; sin historial", async () => {
    const pedido = await leerPedido(p.id);
    const [ficha] = await obtenerDb()
      .select()
      .from(cliente)
      .where(eq(cliente.id, pedido.clienteId ?? ""));
    expect(ficha).toMatchObject({
      numeroDocumento: p.documento,
      canalOrigen: "web",
      clienteWebId: pedido.clienteWebId,
      email: "lucia@example.com",
      telefono: "987654321",
      direccion: "Av. Larco 123",
      ubigeo: "150122",
      createdBy: null,
    });
    const historial = await obtenerDb()
      .select()
      .from(clienteContactoHistorial)
      .where(eq(clienteContactoHistorial.clienteId, ficha?.id ?? ""));
    expect(historial).toHaveLength(0);
  });

  it("CO-01: una fila pedido_confirmado pendiente con el correo del pedido, creada con la venta", async () => {
    const correos = await correosDe(p.id);
    const { v } = await ventaCompleta(ventaId);
    expect(correos).toEqual([
      expect.objectContaining({
        tipo: "pedido_confirmado",
        estado: "pendiente",
        para: "lucia@example.com",
        intentos: 0,
      }),
    ]);
    expect(correos[0]?.createdAt.getTime()).toBe(v?.fecha.getTime());
  });

  it("PG-12: segundo aviso aprobado de otra transacción: devolución completa; la venta no cambia", async () => {
    const r = await pagar(p, en(new Date(), 6 * MIN));
    expect(r.resultado).toBe("doble");
    const cobros = await cobrosDe(p.id);
    const devolucion = cobros.find((c) => c.tipo === "devolucion");
    expect(devolucion).toMatchObject({
      estado: "pendiente",
      monto: "289.80",
      transaccionId: r.transaccionId,
    });
    const pedido = await leerPedido(p.id);
    expect(pedido).toMatchObject({ estado: "pagado", ventaId });
    const ventas = await obtenerDb()
      .select({ id: venta.id })
      .from(venta)
      .where(eq(venta.clienteId, pedido.clienteId ?? ""));
    expect(ventas).toHaveLength(1);
    const [aud] = await obtenerDb()
      .select({ usuarioId: auditoria.usuarioId })
      .from(auditoria)
      .where(and(eq(auditoria.entidad, "pago_pasarela"), eq(auditoria.entidadId, r.id ?? "")));
    expect(aud).toEqual({ usuarioId: null });
  });
});

describe("rechazos y montos que no cuadran", () => {
  it("PG-06: rechazado deja el pedido esperando con su reserva; otro intento aprobado lo paga", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const r = await pagar(p, en(creado, 2 * MIN), { estado: "UNPAID" });
    expect(r.resultado).toBe("rechazado");
    expect((await cobrosDe(p.id))[0]).toMatchObject({
      estado: "rechazado",
      resultado: "rechazado",
    });
    expect(await leerPedido(p.id)).toMatchObject({ estado: "esperando_pago", ventaId: null });
    expect((await reservasDe(p.id)).map((x) => x.estado)).toEqual(["activa"]);
    expect((await pagar(p, en(creado, 3 * MIN))).resultado).toBe("pagado");
  });

  it("PG-07: 28970 céntimos o 28980 en USD: ni se confirma ni se devuelve (a revisar)", async () => {
    const creado = new Date();
    const p = await crearPedido(
      [
        [A, 1, "199.90"],
        [B, 1, "89.90"],
      ],
      { envio: "0.00", total: "289.80" },
      creado,
    );
    expect((await pagar(p, en(creado, MIN), { montoCentimos: 28970 })).resultado).toBe("a_revisar");
    expect((await pagar(p, en(creado, MIN), { moneda: "USD" })).resultado).toBe("a_revisar");
    const cobros = await cobrosDe(p.id);
    expect(cobros.map((c) => [c.tipo, c.resultado])).toEqual([
      ["cobro", "a_revisar"],
      ["cobro", "a_revisar"],
    ]);
    expect(cobros.every((c) => (c.ultimoError ?? "").length > 0)).toBe(true);
    expect(await leerPedido(p.id)).toMatchObject({ estado: "esperando_pago", ventaId: null });
  });
});

/** El código de PostgreSQL de un error (o de su causa). */
async function codigoPg(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    const causa = (error as { cause?: { code?: string } }).cause ?? (error as { code?: string });
    return causa.code;
  }
}

// Migración 0041, ajuste 3 (pago-web.md, sección 11, 2026-12-12): el admin cierra un cobro «a
// revisar» con un motivo obligatorio. Desde la 0062, también con cómo terminó.
describe("cerrar un pago «a revisar» (0041 y 0062)", () => {
  it("el admin lo cierra con motivo: quién, cuándo y por qué, auditoría, y deja de avisar", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const r = await pagar(p, en(creado, MIN), { montoCentimos: 9980 });
    expect(r.resultado).toBe("a_revisar");
    const cobroId = r.id ?? "";
    const antes = (await avisosPedidosWeb(admin))?.pagosARevisar ?? 0;
    expect(antes).toBeGreaterThanOrEqual(1);
    // La lista del admin lo muestra con el número del pedido, el monto, la fecha y el motivo, y
    // tantos como cuenta el aviso.
    const lista = await pendientesPagosWeb(admin);
    expect(lista.pagosARevisar).toHaveLength(antes);
    expect(lista.pagosARevisar.find((x) => x.cobroId === cobroId)).toEqual({
      cobroId,
      pedidoId: p.id,
      pedidoNumero: p.numero,
      monto: "99.80",
      moneda: "PEN",
      proveedor: "simulador",
      transaccionId: expect.any(String) as string,
      recibidoEn: expect.any(Date) as Date,
      motivo: "monto",
    });

    const gerente = await actorDemo("demo.gerente");
    await expect(
      resolverPagoARevisar(gerente, cobroId, atendido("Conciliado a mano"), null),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    for (const motivo of ["", "   ", "x".repeat(301)]) {
      expect(
        await codigoDe(resolverPagoARevisar(admin, cobroId, atendido(motivo), null)),
        motivo,
      ).toBe("MOTIVO_RESOLUCION_INVALIDO");
    }

    const ahora = en(creado, 5 * MIN);
    await resolverPagoARevisar(
      admin,
      cobroId,
      atendido("  Era un cobro válido conciliado a mano  "),
      "127.0.0.1",
      { ahora },
    );
    const cobros = await cobrosDe(p.id);
    // El cobro no cambia (monto, estado, resultado); no se pide devolución.
    expect(cobros).toEqual([
      expect.objectContaining({
        id: cobroId,
        tipo: "cobro",
        estado: "aprobado",
        resultado: "a_revisar",
        monto: "99.80",
        resueltoPor: admin.id,
        resueltoEn: ahora,
        motivoResolucion: "Era un cobro válido conciliado a mano",
        resolucion: "atendido",
        operacionDevolucion: null,
      }),
    ]);
    const auditorias = await obtenerDb()
      .select({ usuarioId: auditoria.usuarioId, accion: auditoria.accion })
      .from(auditoria)
      .where(and(eq(auditoria.entidad, "pago_pasarela"), eq(auditoria.entidadId, cobroId)));
    expect(auditorias).toContainEqual({ usuarioId: admin.id, accion: "modificar" });
    expect((await avisosPedidosWeb(admin))?.pagosARevisar ?? 0).toBe(antes - 1);
    expect((await pendientesPagosWeb(admin)).pagosARevisar.some((x) => x.cobroId === cobroId)).toBe(
      false,
    );

    expect(await codigoDe(resolverPagoARevisar(admin, cobroId, atendido("Otra vez"), null))).toBe(
      "COBRO_YA_RESUELTO",
    );
  });

  it("solo un cobro «a revisar»: ni uno pagado, ni una devolución", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const pagado = await pagar(p, en(creado, MIN));
    expect(pagado.resultado).toBe("pagado");
    expect(
      await codigoDe(resolverPagoARevisar(admin, pagado.id ?? "", atendido("No va"), null)),
    ).toBe("COBRO_NO_A_REVISAR");
    expect((await pagar(p, en(creado, 2 * MIN))).resultado).toBe("doble");
    const devolucionDoble = (await cobrosDe(p.id)).find((c) => c.tipo === "devolucion");
    expect(
      await codigoDe(
        resolverPagoARevisar(admin, devolucionDoble?.id ?? "", atendido("No va"), null),
      ),
    ).toBe("COBRO_NO_EXISTE");
    expect(await codigoDe(resolverPagoARevisar(admin, randomUUID(), atendido("No va"), null))).toBe(
      "COBRO_NO_EXISTE",
    );
  });

  it("la base no admite quién resolvió en un cobro que no está «a revisar», ni sin motivo o fecha", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const pagado = await pagar(p, en(creado, MIN));
    const revisar = await pagar(p, en(creado, 2 * MIN), { montoCentimos: 100 });
    expect(revisar.resultado).toBe("a_revisar");
    const CHECK = "23514";
    expect(
      await codigoPg(
        obtenerDb()
          .update(pagoPasarela)
          .set({ resueltoPor: admin.id, resueltoEn: new Date(), motivoResolucion: "x" })
          .where(eq(pagoPasarela.id, pagado.id ?? "")),
      ),
    ).toBe(CHECK);
    const cierre = { resueltoPor: admin.id, resueltoEn: new Date(), motivoResolucion: "Cierre" };
    for (const cambios of [
      { resueltoPor: admin.id, resueltoEn: new Date() },
      { resueltoPor: admin.id, motivoResolucion: "Sin fecha" },
      { resueltoPor: admin.id, resueltoEn: new Date(), motivoResolucion: "  " },
      // 0062: el resultado va con quién lo cerró; «devuelto», con su número, y solo «devuelto».
      { resolucion: "atendido" as const },
      { ...cierre, resolucion: "devuelto" as const },
      { ...cierre, resolucion: "devuelto" as const, operacionDevolucion: "9".repeat(61) },
      { ...cierre, resolucion: "atendido" as const, operacionDevolucion: "123456" },
      { ...cierre, operacionDevolucion: "123456" },
    ]) {
      expect(
        await codigoPg(
          obtenerDb()
            .update(pagoPasarela)
            .set(cambios)
            .where(eq(pagoPasarela.id, revisar.id ?? "")),
        ),
        JSON.stringify(cambios),
      ).toBe(CHECK);
    }
    // La app no cambia el monto de un cobro (solo quién, cuándo y por qué).
    expect(
      await codigoPg(
        obtenerDb()
          .update(pagoPasarela)
          .set({ monto: "1.00" })
          .where(eq(pagoPasarela.id, revisar.id ?? "")),
      ),
    ).toBe("42501");
  });
});

// Sección 12 (aprobada el 2026-12-29): la clienta se entera de un cobro «a revisar».
describe("cobro a revisar: correos y cierre con resultado (RV, 0062)", () => {
  /** El pedido de Rosa, de S/ 289.80. */
  const pedidoDeRosa = (creado: Date) =>
    crearPedido(
      [
        [A, 1, "199.90"],
        [B, 1, "89.90"],
      ],
      { envio: "0.00", total: "289.80" },
      creado,
      { cliente: { nombre: "Rosa", correo: "rosa@example.com" } },
    );
  async function cobroARevisar(creado: Date, opciones: Partial<OpcionesAviso> = {}) {
    const p = await pedidoDeRosa(creado);
    const r = await pagar(p, en(creado, 5 * MIN), { montoCentimos: 28970, ...opciones });
    expect(r.resultado).toBe("a_revisar");
    return { p, cobroId: r.id ?? "", transaccionId: r.transaccionId };
  }
  /** Manda solo esos correos y devuelve lo que recibió el proveedor. */
  async function mandar(cobroId: string, ahora: Date) {
    const anota = proveedorQueAnota();
    const r = await enviarCorreosPendientes(anota.proveedor, {
      ahora,
      soloCorreos: (await correosDelCobro(cobroId)).map((c) => c.id),
    });
    return { r, llamadas: anota.llamadas };
  }

  it("RV-07: el formulario que quedó abierto confirma el pedido; el primer cobro sigue a revisar", async () => {
    const creado = new Date();
    const { p, cobroId } = await cobroARevisar(creado);
    expect((await pagar(p, en(creado, 6 * MIN))).resultado).toBe("pagado");
    expect(await leerPedido(p.id)).toMatchObject({ estado: "pagado" });
    expect((await cobrosDe(p.id)).find((c) => c.id === cobroId)).toMatchObject({
      resultado: "a_revisar",
      resueltoPor: null,
    });
  });

  it("RV-08 y RV-09: un correo pendiente a la clienta, con el cierre del cobro, y uno solo", async () => {
    const creado = new Date();
    const { p, cobroId, transaccionId } = await cobroARevisar(creado);
    const correos = await correosDelCobro(cobroId);
    expect(correos).toEqual([
      expect.objectContaining({
        tipo: "pago_en_revision",
        estado: "pendiente",
        para: "rosa@example.com",
      }),
    ]);
    const [cobro] = await cobrosDe(p.id);
    expect(correos[0]?.createdAt).toEqual(cobro?.procesadoEn);

    expect(
      (await avisar(p, en(creado, 7 * MIN), { transaccionId, montoCentimos: 28970 })).tipo,
    ).toBe("repetido");
    expect(await procesarAvisoPago(cobroId, { ahora: en(creado, 7 * MIN) })).toBe("a_revisar");
    expect(await correosDelCobro(cobroId)).toHaveLength(1);

    const { r, llamadas } = await mandar(cobroId, en(creado, 8 * MIN));
    expect(r.enviados).toBe(1);
    expect(llamadas[0]?.texto).toContain("S/ 289.70");
    expect(llamadas[0]?.texto).toContain("no pagues otra vez");
    expect(JSON.stringify(llamadas)).not.toMatch(new RegExp(`289\\.80|${transaccionId}|VISA`));
  });

  it("si el pago se revierte después de encolar, no queda el correo (como CO-02)", async () => {
    const creado = new Date();
    const p = await pedidoDeRosa(creado);
    const aviso = await avisar(p, en(creado, MIN), { montoCentimos: 28970 });
    const base = obtenerDb();
    const transaccion = base.transaction.bind(base);
    const espia = vi.spyOn(base, "transaction").mockImplementationOnce((trabajo, config) =>
      transaccion(async (tx) => {
        await trabajo(tx);
        throw new Error("se cae antes de confirmar");
      }, config),
    );
    try {
      await expect(procesarAvisoPago(aviso.id ?? "", { ahora: en(creado, MIN) })).rejects.toThrow(
        "se cae antes",
      );
    } finally {
      espia.mockRestore();
    }
    expect(await correosDelCobro(aviso.id ?? "")).toHaveLength(0);
    expect((await cobrosDe(p.id))[0]).toMatchObject({ resultado: null });
  });

  it("RV-10: la clienta está desactivada: sin venta ni confirmación, y el correo sale", async () => {
    const creado = new Date();
    const primero = await crearPedido(
      [[B, 1, "89.90"]],
      { envio: "10.00", total: "99.90" },
      creado,
    );
    expect((await pagar(primero, en(creado, MIN))).resultado).toBe("pagado");
    const ficha = (await leerPedido(primero.id)).clienteId ?? "";
    await obtenerDb().update(cliente).set({ activo: false }).where(eq(cliente.id, ficha));
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado, {
      cliente: { numero_documento: primero.documento },
    });
    const r = await pagar(p, en(creado, 2 * MIN));
    expect(r.resultado).toBe("a_revisar");
    expect(await leerPedido(p.id)).toMatchObject({ estado: "esperando_pago", ventaId: null });
    expect(await correosDe(p.id)).toHaveLength(0);
    expect((await correosDelCobro(r.id ?? "")).map((c) => c.tipo)).toEqual(["pago_en_revision"]);
  });

  it("RV-11: dos cobros a revisar son dos correos, cada uno con su monto", async () => {
    const creado = new Date();
    const { p, cobroId } = await cobroARevisar(creado);
    const otro = await pagar(p, en(creado, 6 * MIN), { moneda: "USD" });
    expect(otro.resultado).toBe("a_revisar");
    const ahora = en(creado, 7 * MIN);
    expect((await mandar(cobroId, ahora)).llamadas[0]?.texto).toContain("S/ 289.70");
    expect((await mandar(otro.id ?? "", ahora)).llamadas[0]?.texto).toContain("USD 289.80");
  });

  it("RV-14 y RV-21: devuelto con su número: correo con el monto y 15 días, y auditoría", async () => {
    const creado = new Date();
    const { p, cobroId } = await cobroARevisar(creado);
    await mandar(cobroId, en(creado, 6 * MIN));
    const ahora = en(creado, 20 * MIN);
    await resolverPagoARevisar(
      admin,
      cobroId,
      devuelto("Motivo interno del caso", " 123456 "),
      "127.0.0.1",
      { ahora },
    );
    expect((await cobrosDe(p.id))[0]).toMatchObject({
      resolucion: "devuelto",
      operacionDevolucion: "123456",
      motivoResolucion: "Motivo interno del caso",
      resueltoPor: admin.id,
      resueltoEn: ahora,
    });
    expect((await correosDelCobro(cobroId)).map((c) => [c.tipo, c.estado])).toEqual([
      ["pago_en_revision", "enviado"],
      ["pago_resuelto", "pendiente"],
    ]);
    const { llamadas } = await mandar(cobroId, ahora);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]?.texto).toContain("Te devolvimos S/ 289.70");
    expect(llamadas[0]?.texto).toContain("hasta 15 días");
    expect(JSON.stringify(llamadas)).not.toMatch(/Motivo interno|123456/);

    const [aud] = await obtenerDb()
      .select()
      .from(auditoria)
      .where(and(eq(auditoria.entidad, "pago_pasarela"), eq(auditoria.entidadId, cobroId)));
    expect(aud).toMatchObject({
      usuarioId: admin.id,
      despues: { resolucion: "devuelto", operacion: "123456", motivo: "Motivo interno del caso" },
    });
    expect(JSON.stringify(aud)).not.toMatch(/Rosa|rosa@example\.com/);
  });

  it("RV-15: atendido: su correo no dice que se devolvió dinero", async () => {
    const creado = new Date();
    const { cobroId } = await cobroARevisar(creado);
    await mandar(cobroId, en(creado, 6 * MIN));
    const ahora = en(creado, 20 * MIN);
    await resolverPagoARevisar(admin, cobroId, atendido("Recogió en tienda"), null, { ahora });
    const { llamadas } = await mandar(cobroId, ahora);
    expect(llamadas.map((c) => c.tipo)).toEqual(["pago_resuelto"]);
    expect(JSON.stringify(llamadas)).not.toMatch(/devol|devuel|Recogió/i);
  });

  it("un «en revisión» que no llegó a salir ya no se manda si el cobro se resolvió", async () => {
    const creado = new Date();
    const { cobroId } = await cobroARevisar(creado);
    const ahora = en(creado, 20 * MIN);
    await resolverPagoARevisar(admin, cobroId, devuelto("Devuelto", "77"), null, { ahora });
    const { llamadas } = await mandar(cobroId, ahora);
    expect(llamadas.map((c) => c.tipo)).toEqual(["pago_resuelto"]);
    expect((await correosDelCobro(cobroId)).map((c) => [c.tipo, c.estado])).toEqual([
      ["pago_en_revision", "fallido"],
      ["pago_resuelto", "enviado"],
    ]);
  });

  it("RV-16: con los datos ya anonimizados queda a revisar y se resuelve, sin correos ni error", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    expect((await pagar(p, en(creado, MIN))).resultado).toBe("pagado");
    await cancelarPedidoWebPagado(admin, p.id, { motivo: "Prueba RV-16" }, null);
    const clienteId = (await leerPedido(p.id)).clienteId ?? "";
    const anonimizar = () =>
      anonimizarCliente(
        admin,
        { clienteId, confirmacion: "ANONIMIZAR", saldoInformado: true },
        null,
      );
    // Con la devolución sin enviar no se anonimiza (clientes.md 14.8, C18).
    expect(await codigoDe(anonimizar())).toBe("CLIENTE_CON_PENDIENTES");
    await obtenerDb()
      .update(pagoPasarela)
      .set({ estado: "enviada", operacionDevolucion: "DEV-RV16", procesadoEn: new Date() })
      .where(and(eq(pagoPasarela.pedidoWebId, p.id), eq(pagoPasarela.tipo, "devolucion")));
    await anonimizar();
    expect((await leerPedido(p.id)).correo).toBe("—");
    const r = await pagar(p, en(creado, 9 * MIN));
    expect(r.resultado).toBe("a_revisar");
    await resolverPagoARevisar(admin, r.id ?? "", devuelto("Devuelto", "88"), null);
    expect(await correosDelCobro(r.id ?? "")).toEqual([]);
  });

  it("RV-17 y RV-18: sin número, con 61 caracteres o sin resultado, el cobro sigue abierto", async () => {
    const creado = new Date();
    const { p, cobroId } = await cobroARevisar(creado);
    for (const operacion of [null, "  ", "9".repeat(61)]) {
      expect(
        await codigoDe(resolverPagoARevisar(admin, cobroId, devuelto("Motivo", operacion), null)),
      ).toBe("OPERACION_INVALIDA");
    }
    for (const resolucion of [null, "conciliado"]) {
      await expect(
        resolverPagoARevisar(admin, cobroId, { motivo: "x", resolucion, operacion: null }, null),
      ).rejects.toThrow();
    }
    expect((await cobrosDe(p.id))[0]).toMatchObject({ resueltoPor: null, resolucion: null });
    expect((await correosDelCobro(cobroId)).map((c) => c.tipo)).toEqual(["pago_en_revision"]);
  });

  it("RV-19: gerente, encargada y operaciones no resuelven", async () => {
    const { p, cobroId } = await cobroARevisar(new Date());
    for (const usuario of ["demo.gerente", "demo.encargada", "demo.operaciones"]) {
      await expect(
        resolverPagoARevisar(await actorDemo(usuario), cobroId, devuelto("x", "1"), null),
        usuario,
      ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    }
    expect((await cobrosDe(p.id))[0]?.resueltoPor).toBeNull();
  });

  it("RV-20: dos admin a la vez: uno gana y sale un solo correo", async () => {
    const { cobroId } = await cobroARevisar(new Date());
    const codigos = await Promise.all([
      codigoDe(resolverPagoARevisar(admin, cobroId, devuelto("Uno", "1"), null)),
      codigoDe(resolverPagoARevisar(admin, cobroId, atendido("Dos"), null)),
    ]);
    expect(codigos.filter((c) => c === "COBRO_YA_RESUELTO")).toHaveLength(1);
    const resueltos = (await correosDelCobro(cobroId)).filter((c) => c.tipo === "pago_resuelto");
    expect(resueltos).toHaveLength(1);
  });
});

describe("pagos tardíos (PG-08, PG-09, PG-10, PG-11, PG-16)", () => {
  it("PG-08: reserva vencida y el stock sigue libre: se reserva de nuevo y se confirma", async () => {
    const creado = new Date();
    const p = await crearPedido([[T, 1, "49.90"]], { envio: "10.00", total: "59.90" }, creado);
    await vencer(p, en(creado, 30 * MIN));
    expect(await leerPedido(p.id)).toMatchObject({ estado: "vencido" });
    const r = await pagar(p, en(creado, 30 * MIN + 5_000));
    expect(r.resultado).toBe("pagado");
    const pedido = await leerPedido(p.id);
    expect(pedido).toMatchObject({ estado: "pagado" });
    expect((await reservasDe(p.id)).map((x) => x.estado).sort()).toEqual(["consumida", "vencida"]);
    const { kardex } = await ventaCompleta(pedido.ventaId ?? "");
    expect(kardex).toHaveLength(1);
  });

  it("PG-11: cancelado por la tienda con abandono y pagado después: igual que PG-08", async () => {
    const creado = new Date();
    const p = await crearPedido([[T, 1, "49.90"]], { envio: "10.00", total: "59.90" }, creado);
    await comoApi();
    await cancelarPedidoWeb(p.numero, "abandono", { ahora: en(creado, 2 * MIN) });
    await comoApp();
    expect(await leerPedido(p.id)).toMatchObject({
      estado: "cancelado",
      motivoCancelacion: "abandono",
    });
    expect((await pagar(p, en(creado, 3 * MIN))).resultado).toBe("pagado");
    expect(await leerPedido(p.id)).toMatchObject({
      estado: "pagado",
      motivoCancelacion: null,
      canceladoEn: null,
    });
  });

  let sinStock: Pedido;
  it("PG-09: otra clienta se llevó el último par: devolución, cancelado y correo de cancelación", async () => {
    const creado = new Date();
    sinStock = await crearPedido([[U, 1, "49.90"]], { envio: "10.00", total: "59.90" }, creado);
    await vencer(sinStock, en(creado, 30 * MIN));
    // La otra clienta reserva el último par a las 10:30:02.
    await crearPedido(
      [[U, 1, "49.90"]],
      { envio: "10.00", total: "59.90" },
      en(creado, 30 * MIN + 2_000),
    );
    const r = await pagar(sinStock, en(creado, 30 * MIN + 5_000));
    expect(r.resultado).toBe("tardio_sin_stock");
    expect(await leerPedido(sinStock.id)).toMatchObject({
      estado: "cancelado",
      motivoCancelacion: "pago_tardio_sin_stock",
      ventaId: null,
    });
    const cobros = await cobrosDe(sinStock.id);
    expect(cobros.find((c) => c.tipo === "devolucion")).toMatchObject({
      estado: "pendiente",
      monto: "59.90",
      transaccionId: r.transaccionId,
    });
    expect((await correosDe(sinStock.id)).map((c) => c.tipo)).toEqual(["pedido_cancelado"]);
  });

  it("PG-16: otro aviso aprobado para el pedido cancelado y devuelto: a revisar, sin mover dinero", async () => {
    const r = await pagar(sinStock, en(new Date(), 40 * MIN));
    expect(r.resultado).toBe("a_revisar");
    const devoluciones = (await cobrosDe(sinStock.id)).filter((c) => c.tipo === "devolucion");
    expect(devoluciones).toHaveLength(1);
  });

  it("PG-10: pagado tarde con el cupón ya sin usos libres: se confirma con su descuento (P7)", async () => {
    const codigo = await nuevoCupon({ codigo: "VERANO", usosMaximos: 1 });
    const creado = new Date();
    const p = await crearPedido([[A, 1, "199.90"]], { envio: "10.00", total: "189.91" }, creado, {
      cupon: codigo,
    });
    await vencer(p, en(creado, 30 * MIN));
    // Otra clienta toma el único uso.
    const otra = await crearPedido(
      [[A, 1, "199.90"]],
      { envio: "10.00", total: "189.91" },
      en(creado, 31 * MIN),
      { cupon: codigo },
    );
    expect((await pagar(p, en(creado, 32 * MIN))).resultado).toBe("pagado");
    const pedido = await leerPedido(p.id);
    const { v } = await ventaCompleta(pedido.ventaId ?? "");
    expect(v).toMatchObject({ total: "189.91" });
    const usos = await obtenerDb()
      .select({ pedido: cuponUso.pedidoWebId, estado: cuponUso.estado, venta: cuponUso.ventaId })
      .from(cuponUso)
      .where(inArray(cuponUso.pedidoWebId, [p.id, otra.id]));
    expect(usos).toEqual(
      expect.arrayContaining([
        { pedido: p.id, estado: "consumido", venta: pedido.ventaId },
        { pedido: otra.id, estado: "reservado", venta: null },
      ]),
    );
  });
});

describe("la tienda de donde sale el pedido se desactiva (RC-27, RC-28)", () => {
  /** Un pedido que sale de una tienda propia, la única que tiene el par. */
  async function pedidoDeTiendaPropia(creado: Date) {
    const tienda = await crearTiendaDePrueba(admin);
    const skuId = await productoConUnSku("49.90");
    await stock(skuId, tienda.codigo, 5, "20.00");
    const p = await crearPedido([[skuId, 1, "49.90"]], { envio: "10.00", total: "59.90" }, creado);
    return { p, tienda, almacenId: await almacenDeLocal(tienda.codigo) };
  }

  it("RC-27: con la reserva vigente se paga y se despacha desde esa tienda", async () => {
    const creado = new Date();
    const { p, tienda, almacenId } = await pedidoDeTiendaPropia(creado);
    await cambiarEstadoLocal(admin, tienda.id, false, null);
    expect((await pagar(p, en(creado, MIN))).resultado).toBe("pagado");
    const pedido = await leerPedido(p.id);
    expect(pedido).toMatchObject({ estado: "pagado", almacenOrigenId: almacenId });
    const { kardex } = await ventaCompleta(pedido.ventaId ?? "");
    expect(kardex.map((k) => k.almacenId)).toEqual([almacenId]);
    await despacharPedidoWeb(admin, p.id, { courier: "Olva", guia: "RC-27" }, null);
    expect(await leerPedido(p.id)).toMatchObject({ estado: "despachado" });
  });

  it("RC-28: con la reserva vencida se cancela y se devuelve todo, aunque el par siga ahí", async () => {
    const creado = new Date();
    const { p, tienda } = await pedidoDeTiendaPropia(creado);
    await vencer(p, en(creado, 30 * MIN));
    await cambiarEstadoLocal(admin, tienda.id, false, null);
    const r = await pagar(p, en(creado, 30 * MIN + 5_000));
    expect(r.resultado).toBe("tardio_sin_stock");
    expect(await leerPedido(p.id)).toMatchObject({
      estado: "cancelado",
      motivoCancelacion: "pago_tardio_sin_stock",
      ventaId: null,
    });
    expect((await cobrosDe(p.id)).find((c) => c.tipo === "devolucion")).toMatchObject({
      estado: "pendiente",
      monto: "59.90",
      transaccionId: r.transaccionId,
    });
    expect((await reservasDe(p.id)).map((x) => x.estado)).toEqual(["vencida"]);
    expect((await correosDe(p.id)).map((c) => c.tipo)).toEqual(["pedido_cancelado"]);
  });
});

describe("comprobante y ficha (CW-02, CW-04, CW-07, CW-08, CW-09, CW-10)", () => {
  it("CW-02: VERANO10 con envío: A 152.47 + 27.44, envío 8.47 + 1.53; total 189.91", async () => {
    const codigo = await nuevoCupon({ codigo: "VERANO" });
    const creado = new Date();
    const p = await crearPedido([[A, 1, "199.90"]], { envio: "10.00", total: "189.91" }, creado, {
      cupon: codigo,
    });
    expect((await pagar(p, en(creado, MIN))).resultado).toBe("pagado");
    const pedido = await leerPedido(p.id);
    const { v, lineas, cpe } = await ventaCompleta(pedido.ventaId ?? "");
    expect(v).toMatchObject({ baseImponible: "160.94", igv: "28.97", total: "189.91" });
    expect(cpe).toMatchObject({ baseImponible: "160.94", igv: "28.97", total: "189.91" });
    expect(lineas.map((l) => [l.tipo, l.descuento, l.baseImponible, l.igv, l.total])).toEqual([
      ["producto", "19.99", "152.47", "27.44", "179.91"],
      ["servicio", "0.00", "8.47", "1.53", "10.00"],
    ]);
    const [uso] = await obtenerDb()
      .select({ estado: cuponUso.estado, venta: cuponUso.ventaId })
      .from(cuponUso)
      .where(eq(cuponUso.pedidoWebId, p.id));
    expect(uso).toEqual({ estado: "consumido", venta: pedido.ventaId });
    // La línea de envío (sin SKU) también llega al documento de Nubefact y cuadra.
    const nubefact = crearProveedorDePrueba();
    await procesarComprobante(cpe?.id ?? "", { proveedor: nubefact.proveedor, origen: "worker" });
    const [documento] = [...nubefact.emitidos.values()];
    expect(documento?.items).toHaveLength(2);
    expect(documento).toMatchObject({
      total_gravada: "160.94",
      total_igv: "28.97",
      total: "189.91",
    });
  });

  it("CW-04: factura F004 a nombre de la razón social del pedido", async () => {
    const creado = new Date();
    const ruc = rucAlAzar();
    const p = await crearPedido(
      [
        [A, 1, "199.90"],
        [B, 1, "89.90"],
      ],
      { envio: "0.00", total: "289.80" },
      creado,
      {
        cliente: { tipo_documento: "ruc", numero_documento: ruc, nombre: "Juan Compras" },
        comprobante: { tipo: "factura", razon_social: "Deportes Prueba SAC" },
      },
    );
    expect((await pagar(p, en(creado, MIN))).resultado).toBe("pagado");
    const pedido = await leerPedido(p.id);
    const { cpe } = await ventaCompleta(pedido.ventaId ?? "");
    expect(cpe).toMatchObject({
      tipoDocumento: "01",
      serie: "F004",
      clienteTipoDocumento: "6",
      clienteNumeroDocumento: ruc,
      clienteNombre: "Deportes Prueba SAC",
      clienteDireccion: "Av. Larco 123",
    });
  });

  let documento = "";
  let fichaId = "";
  it("CW-07: ficha de caja con otro teléfono: cambia solo el teléfono, con historial sin usuario", async () => {
    documento = dni();
    const creada = await crearCliente(admin, {
      tipoDocumento: "1",
      numeroDocumento: documento,
      nombre: "Rosa Caja",
      direccion: "Jr. Caja 456",
      telefono: "911111111",
      email: "lucia@example.com",
      aceptaMarketing: false,
    });
    fichaId = creada.id;
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "0.00", total: "89.90" }, creado, {
      cliente: { numero_documento: documento, nombre: "ROSA ESCRITA DISTINTO" },
      entrega: { tipo: "recojo", local_id: tda2 },
    });
    expect((await pagar(p, en(creado, MIN))).resultado).toBe("pagado");
    const [ficha] = await obtenerDb().select().from(cliente).where(eq(cliente.id, fichaId));
    expect(ficha).toMatchObject({
      nombre: "Rosa Caja",
      telefono: "987654321",
      email: "lucia@example.com",
      // CW-09: el recojo no cambia la dirección.
      direccion: "Jr. Caja 456",
    });
    const historial = await obtenerDb()
      .select()
      .from(clienteContactoHistorial)
      .where(eq(clienteContactoHistorial.clienteId, fichaId));
    expect(historial).toEqual([
      expect.objectContaining({
        campo: "telefono",
        valorAnterior: "911111111",
        valorNuevo: "987654321",
        origen: "web",
        cambiadoPor: null,
        pedidoWebId: p.id,
      }),
    ]);
    const auditorias = await obtenerDb()
      .select({ usuarioId: auditoria.usuarioId, despues: auditoria.despues })
      .from(auditoria)
      .where(
        and(
          eq(auditoria.entidad, "cliente"),
          eq(auditoria.entidadId, fichaId),
          eq(auditoria.accion, "modificar"),
        ),
      );
    expect(auditorias).toHaveLength(1);
    expect(JSON.stringify(auditorias[0]?.despues)).not.toMatch(/987654321|911111111/);
    // CO-08 (parte de pago): el recojo encola «listo para recoger».
    expect((await correosDe(p.id)).map((c) => c.tipo)).toEqual(["listo_para_recoger"]);
  });

  it("CW-08: misma ficha, todo igual: sin historial ni auditoría nuevos", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "0.00", total: "89.90" }, creado, {
      cliente: { numero_documento: documento },
      entrega: { tipo: "recojo", local_id: tda2 },
    });
    expect((await pagar(p, en(creado, MIN))).resultado).toBe("pagado");
    const historial = await obtenerDb()
      .select({ id: clienteContactoHistorial.id })
      .from(clienteContactoHistorial)
      .where(eq(clienteContactoHistorial.clienteId, fichaId));
    expect(historial).toHaveLength(1);
    const auditorias = await obtenerDb()
      .select({ id: auditoria.id })
      .from(auditoria)
      .where(
        and(
          eq(auditoria.entidad, "cliente"),
          eq(auditoria.entidadId, fichaId),
          eq(auditoria.accion, "modificar"),
        ),
      );
    expect(auditorias).toHaveLength(1);
  });

  it("CW-10: sin local «Tienda web» activo: el cobro queda a revisar y nada se confirma", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const aviso = await avisar(p, en(creado, MIN));
    // El local «WEB» es de todas las pruebas: se apaga y se vuelve a encender dentro de la misma
    // transacción que procesa el cobro, para que los archivos que corren a la vez no lo vean apagado.
    const base = obtenerDb();
    const transaccion = base.transaction.bind(base);
    const espia = vi.spyOn(base, "transaction").mockImplementationOnce((trabajo, config) =>
      transaccion(async (tx) => {
        await tx.update(local).set({ activo: false }).where(eq(local.codigo, "WEB"));
        const resultado = await trabajo(tx);
        await tx.update(local).set({ activo: true }).where(eq(local.codigo, "WEB"));
        return resultado;
      }, config),
    );
    try {
      expect(await procesarAvisoPago(aviso.id ?? "", { ahora: en(creado, MIN) })).toBe("a_revisar");
    } finally {
      espia.mockRestore();
    }
    const [cobro] = await cobrosDe(p.id);
    expect(cobro).toMatchObject({ resultado: "a_revisar", ultimoError: "SIN_SERIE" });
    expect(await leerPedido(p.id)).toMatchObject({ estado: "esperando_pago", ventaId: null });
    expect((await reservasDe(p.id)).map((x) => x.estado)).toEqual(["activa"]);
    expect(await correosDe(p.id)).toHaveLength(0);
  });
});

describe("carrera con la tarea que vence reservas", () => {
  it("PG-13: aviso y vencimiento a la vez: pagado con su venta, sin reservas activas", async () => {
    const creado = new Date();
    const p = await crearPedido([[T, 1, "49.90"]], { envio: "10.00", total: "59.90" }, creado);
    const aviso = await avisar(p, en(creado, 30 * MIN - 1_000));
    const [resultado] = await Promise.all([
      procesarAvisoPago(aviso.id ?? "", { ahora: en(creado, 30 * MIN - 1_000) }),
      vencer(p, en(creado, 30 * MIN)),
    ]);
    expect(resultado).toBe("pagado");
    const pedido = await leerPedido(p.id);
    expect(pedido.estado).toBe("pagado");
    const reservas = await reservasDe(p.id);
    expect(reservas.filter((x) => x.estado === "activa")).toHaveLength(0);
    expect(reservas.filter((x) => x.estado === "consumida")).toHaveLength(1);
    const { kardex } = await ventaCompleta(pedido.ventaId ?? "");
    expect(kardex).toHaveLength(1);
  });
});

describe("cola de correo (CO-02, CO-04, CO-05, CO-06, CO-11, CO-12)", () => {
  it("CO-02: si la transacción del pago se revierte después de encolar, no queda el correo", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const aviso = await avisar(p, en(creado, MIN));
    await expect(
      obtenerDb().transaction(async (tx) => {
        const [pedido] = await tx
          .select()
          .from(pedidoWeb)
          .where(eq(pedidoWeb.id, p.id))
          .for("update");
        const [cobro] = await tx
          .select()
          .from(pagoPasarela)
          .where(eq(pagoPasarela.id, aviso.id ?? ""));
        if (!pedido || !cobro) throw new Error("Faltan datos.");
        await confirmarPagoWeb(tx, { pedido, cobro, ahora: en(creado, MIN) });
        throw new Error("falla después de encolar");
      }),
    ).rejects.toThrow("falla después de encolar");
    expect(await correosDe(p.id)).toHaveLength(0);
    expect(await leerPedido(p.id)).toMatchObject({ estado: "esperando_pago", ventaId: null });
  });

  it("CO-06: pedido_despachado dos veces para el mismo pedido deja una sola fila", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const datos = {
      tipo: "pedido_despachado" as const,
      pedidoWebId: p.id,
      para: "lucia@example.com",
      ahora: creado,
    };
    const primero = await obtenerDb().transaction((tx) => encolarCorreoPedido(tx, datos));
    const segundo = await obtenerDb().transaction((tx) => encolarCorreoPedido(tx, datos));
    expect([primero, segundo]).toEqual([true, false]);
    const filas = await correosDe(p.id);
    expect(filas).toHaveLength(1);
    // No se arma todavía (llega con el despacho, 5.2): se cierra para no estorbar a la cola.
    await obtenerDb()
      .update(correo)
      .set({ estado: "fallido", ultimoError: "prueba" })
      .where(eq(correo.id, filas[0]?.id ?? ""));
  });

  it("CO-04 y CO-11: dos errores temporales y luego bien: 3 llamadas con la misma clave", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    await pagar(p, en(creado, MIN));
    const [fila] = await correosDe(p.id);
    const anota = proveedorQueAnota();
    // Con hora futura la tarea mandaría también los correos de los archivos que corren a la vez.
    const soloCorreos = [fila?.id ?? ""];
    anota.fallar(new ErrorTemporal("HTTP 500"), new ErrorTemporal("HTTP 500"));
    const registro: string[] = [];
    const t0 = en(creado, 2 * MIN);
    const anotar = { registro: (l: string) => registro.push(l), soloCorreos };
    await enviarCorreosPendientes(anota.proveedor, { ahora: t0, ...anotar });
    expect(anota.llamadas).toHaveLength(1);
    expect((await correosDe(p.id))[0]).toMatchObject({ estado: "pendiente", intentos: 1 });
    // Antes de la hora del reintento (1 minuto) no se manda.
    await enviarCorreosPendientes(anota.proveedor, { ahora: en(t0, 30_000), soloCorreos });
    expect(anota.llamadas).toHaveLength(1);
    await enviarCorreosPendientes(anota.proveedor, { ahora: en(t0, MIN), ...anotar });
    expect(anota.llamadas).toHaveLength(2);
    // El segundo reintento, a los 5 minutos.
    await enviarCorreosPendientes(anota.proveedor, { ahora: en(t0, 6 * MIN), ...anotar });
    expect(anota.enviados()).toBe(1);
    expect(anota.llamadas.map((c) => c.id)).toEqual([fila?.id, fila?.id, fila?.id]);
    const [despues] = await correosDe(p.id);
    expect(despues).toMatchObject({ estado: "enviado", intentos: 3, proveedorId: "anota-3" });
    // CO-11: el registro lleva id y tipo; ni el correo, ni el nombre, ni el DNI.
    expect(registro.join("\n")).toContain(fila?.id ?? "-");
    expect(registro.join("\n")).toContain("pedido_confirmado");
    const texto = registro.join("\n");
    expect(texto).not.toContain("lucia@example.com");
    expect(texto).not.toContain("Lucía");
    expect(texto).not.toContain(p.documento);
    // El cuerpo armado no lleva costos ni almacén (CO-03).
    const cuerpo = `${anota.llamadas[2]?.html ?? ""}${anota.llamadas[2]?.texto ?? ""}`;
    expect(cuerpo).toContain(p.numero);
    expect(cuerpo).not.toMatch(/costo|almac/i);
  });

  it("CO-05: error permanente (422): fallido al primer intento", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    await pagar(p, en(creado, MIN));
    const [pendiente] = await correosDe(p.id);
    const anota = proveedorQueAnota();
    anota.fallar(new ErrorPermanente("HTTP 422"));
    await enviarCorreosPendientes(anota.proveedor, {
      ahora: en(creado, 2 * MIN),
      soloCorreos: [pendiente?.id ?? ""],
    });
    expect(anota.llamadas).toHaveLength(1);
    const [fila] = await correosDe(p.id);
    expect(fila).toMatchObject({ estado: "fallido", intentos: 1 });
    expect(fila?.ultimoError ?? "").not.toContain("lucia@example.com");
  });

  it("CO-12: enviado hace 180 días y 1 minuto pierde el destinatario; el de 180 días menos 1 minuto, no", async () => {
    const ahora = new Date();
    // Dos correos propios enviados: los de otros archivos no se tocan.
    const enviado = async () => {
      const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, ahora);
      await pagar(p, en(ahora, MIN));
      const [fila] = await correosDe(p.id);
      const soloCorreos = [fila?.id ?? ""];
      await enviarCorreosPendientes(proveedorQueAnota().proveedor, {
        ahora: en(ahora, 2 * MIN),
        soloCorreos,
      });
      return fila;
    };
    const viejo = await enviado();
    const reciente = await enviado();
    const dia = 24 * 3600_000;
    await obtenerDb()
      .update(correo)
      .set({ enviadoEn: new Date(ahora.getTime() - 180 * dia - MIN) })
      .where(eq(correo.id, viejo?.id ?? ""));
    await obtenerDb()
      .update(correo)
      .set({ enviadoEn: new Date(ahora.getTime() - 180 * dia + MIN) })
      .where(eq(correo.id, reciente?.id ?? ""));
    expect((await borrarDestinatariosVencidos({ ahora })).correos).toBeGreaterThanOrEqual(1);
    const despues = await obtenerDb()
      .select({ id: correo.id, para: correo.para, tipo: correo.tipo, entidadId: correo.entidadId })
      .from(correo)
      .where(inArray(correo.id, [viejo?.id ?? "", reciente?.id ?? ""]));
    const v = despues.find((d) => d.id === viejo?.id);
    const r = despues.find((d) => d.id === reciente?.id);
    expect(v?.para).toBeNull();
    expect(v?.tipo).toBeTruthy();
    expect(v?.entidadId).toBeTruthy();
    expect(r?.para).not.toBeNull();
  });
});

describe("devoluciones por la pasarela (DW-09, P14)", () => {
  it("las devoluciones pendientes se piden a la pasarela con la transacción y el monto en céntimos", async () => {
    sim.fijarModo("aprobar");
    const antes = sim.devoluciones.length;
    const r = await mandarDevolucionesPendientes(sim.pasarela, { limite: 100 });
    expect(r.enviadas).toBeGreaterThanOrEqual(2);
    expect(sim.devoluciones.length - antes).toBe(r.enviadas);
    expect(sim.devoluciones.some((d) => d.montoCentimos === 5990)).toBe(true);
    expect(sim.devoluciones.some((d) => d.montoCentimos === 28980)).toBe(true);
  });

  it("DW-09: la pasarela falla tres veces: fallida; el admin la marca hecha a mano con su número", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    await pagar(p, en(creado, MIN));
    expect((await pagar(p, en(creado, 2 * MIN))).resultado).toBe("doble");
    const devolucion = (await cobrosDe(p.id)).find((c) => c.tipo === "devolucion");
    sim.fijarModo("error_5xx");
    const registro: string[] = [];
    try {
      for (let i = 0; i < 3; i++) {
        await mandarDevolucionesPendientes(sim.pasarela, {
          ahora: en(creado, (3 + i) * MIN),
          registro: (l) => registro.push(l),
        });
      }
    } finally {
      sim.fijarModo("aprobar");
    }
    const [fallida] = await obtenerDb()
      .select()
      .from(pagoPasarela)
      .where(eq(pagoPasarela.id, devolucion?.id ?? ""));
    expect(fallida).toMatchObject({ estado: "fallida", intentos: 3, ultimoError: "http HTTP 503" });
    expect(registro.at(-1)).toBe(`[pasarela] devolución ${devolucion?.id ?? ""} fallida`);
    // La lista del admin la muestra con el pedido, el monto, la fecha y el resultado; tantas como
    // cuenta el aviso.
    const lista = await pendientesPagosWeb(admin);
    expect(lista.devolucionesFallidas).toHaveLength(
      (await avisosPedidosWeb(admin))?.devolucionesFallidas ?? 0,
    );
    expect(lista.devolucionesFallidas.find((x) => x.devolucionId === devolucion?.id)).toEqual({
      devolucionId: devolucion?.id,
      pedidoId: p.id,
      pedidoNumero: p.numero,
      monto: "99.90",
      moneda: "PEN",
      proveedor: "simulador",
      transaccionId: devolucion?.transaccionId,
      intentos: 3,
      fallidaEn: en(creado, 5 * MIN),
      resultado: "http HTTP 503",
    });
    // Ya no se intenta otra vez sola.
    expect((await mandarDevolucionesPendientes(sim.pasarela, { limite: 100 })).enviadas).toBe(0);

    const gerente = await actorDemo("demo.gerente");
    await expect(
      marcarDevolucionHechaAMano(gerente, devolucion?.id ?? "", "OP-1", null),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    await marcarDevolucionHechaAMano(admin, devolucion?.id ?? "", "  OP-778899 ", "127.0.0.1");
    expect(
      (await pendientesPagosWeb(admin)).devolucionesFallidas.some(
        (x) => x.devolucionId === devolucion?.id,
      ),
    ).toBe(false);
    const [hecha] = await obtenerDb()
      .select()
      .from(pagoPasarela)
      .where(eq(pagoPasarela.id, devolucion?.id ?? ""));
    expect(hecha).toMatchObject({
      estado: "hecha_a_mano",
      operacionDevolucion: "OP-778899",
      resueltoPor: admin.id,
      resueltoEn: expect.any(Date) as Date,
      motivoResolucion: null,
    });
    await expect(
      marcarDevolucionHechaAMano(admin, devolucion?.id ?? "", "OP-2", null),
    ).rejects.toMatchObject({ codigo: "DEVOLUCION_YA_RESUELTA" });
    // La venta del primer cobro no cambia.
    expect(await leerPedido(p.id)).toMatchObject({ estado: "pagado" });
  });
});

describe("lista de pagos a revisar y devoluciones fallidas (5.2b)", () => {
  it("solo quien tiene pagos_web.resolver (admin) la lee, verificado en el servidor", async () => {
    for (const usuario of [
      "demo.gerente",
      "demo.contador",
      "demo.operaciones",
      "demo.encargada",
      "demo.vendedora",
      "demo.ventas_online",
      "demo.compras",
    ]) {
      await expect(pendientesPagosWeb(await actorDemo(usuario)), usuario).rejects.toBeInstanceOf(
        ErrorNoAutorizado,
      );
    }
    await expect(pendientesPagosWeb(admin)).resolves.toBeDefined();
  });

  it("sin datos personales ni de tarjeta, aunque el cobro los tenga", async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado);
    const r = await pagar(p, en(creado, MIN), { moneda: "USD" });
    expect(r.resultado).toBe("a_revisar");
    const fila = (await pendientesPagosWeb(admin)).pagosARevisar.find((x) => x.cobroId === r.id);
    expect(fila).toBeDefined();
    expect(Object.keys(fila ?? {}).sort()).toEqual(
      [
        "cobroId",
        "monto",
        "moneda",
        "motivo",
        "pedidoId",
        "pedidoNumero",
        "proveedor",
        "recibidoEn",
        "transaccionId",
      ].sort(),
    );
    const texto = JSON.stringify(fila);
    const [pedido] = await obtenerDb()
      .select({ correo: pedidoWeb.correo })
      .from(pedidoWeb)
      .where(eq(pedidoWeb.id, p.id));
    expect(texto).not.toContain(pedido?.correo ?? "@");
    expect(fila?.motivo).toBe("moneda");
  });
});

// ADR 0021, extendida el 2026-12-12 a la cancelación automática del recojo (DW-06): la base deja
// sin usuario la devolución, su nota de crédito y el reingreso solo si la devolución es
// `recojo_vencido` de una venta web. El servicio que la hace es de la 5.2a; aquí se inserta igual
// que lo hace `cancelarPedidoPagado` (pedidos-mensaje.md, sección 14).
describe("ADR 0021: devolución, nota y reingreso sin usuario solo en el recojo vencido", () => {
  type Tx = Parameters<Parameters<ReturnType<typeof obtenerDb>["transaction"]>[0]>[0];
  let ventaWeb = "";
  let transaccionWeb = "";
  let ventaCaja = "";

  /** La restricción o el trigger que rechazó la operación (o `undefined` si pasó). */
  async function rechazo(promesa: Promise<unknown>): Promise<string | undefined> {
    try {
      await promesa;
      return undefined;
    } catch (error) {
      let actual: unknown = error;
      while (actual instanceof Error) {
        const datos = actual as { constraint_name?: string; code?: string; message: string };
        if (datos.constraint_name) return datos.constraint_name;
        if (datos.code === "42501") return datos.message;
        actual = actual.cause;
      }
      return String(error);
    }
  }

  /** Cabecera de una devolución total de la venta, como la arma core. */
  async function insertarDevolucion(
    tx: Tx,
    ventaId: string,
    datos: Pick<typeof devolucion.$inferInsert, "motivo" | "createdBy"> &
      Partial<typeof devolucion.$inferInsert>,
  ): Promise<string> {
    const [v] = await tx.select().from(venta).where(eq(venta.id, ventaId));
    if (!v) throw new Error("Falta la venta.");
    const id = randomUUID();
    await tx.insert(devolucion).values({
      id,
      ventaId,
      almacenId: v.almacenId,
      tipo: "total",
      condicionesConfirmadas: false,
      baseImponible: v.baseImponible,
      igv: v.igv,
      total: v.total,
      ...datos,
    });
    return id;
  }

  /** Las líneas de la devolución (todas las de la venta); devuelve sus ids por línea de venta. */
  async function insertarLineas(tx: Tx, ventaId: string, devolucionId: string) {
    const lineas = await tx.select().from(ventaLinea).where(eq(ventaLinea.ventaId, ventaId));
    const ids = lineas.map(() => randomUUID());
    await tx.insert(devolucionLinea).values(
      lineas.map((l, i) => ({
        id: ids[i],
        devolucionId,
        ventaLineaId: l.id,
        cantidad: l.cantidad,
        costoUnitario: l.costoUnitario,
        baseImponible: l.baseImponible,
        igv: l.igv,
        total: l.total,
      })),
    );
    return lineas.map((l, i) => ({ linea: l, devolucionLineaId: ids[i] ?? "" }));
  }

  /** La nota de crédito 01 por el total de la venta, con la serie de la caja o del local. */
  async function insertarNota(
    tx: Tx,
    ventaId: string,
    devolucionId: string,
    createdBy: string | null,
  ): Promise<string> {
    const [v] = await tx.select().from(venta).where(eq(venta.id, ventaId));
    const [original] = await tx.select().from(comprobante).where(eq(comprobante.ventaId, ventaId));
    if (!v || !original) throw new Error("Falta la venta o su comprobante.");
    const ahora = new Date();
    const numero = v.cajaId
      ? await tomarCorrelativo(tx, { cajaId: v.cajaId, tipo: "07", letra: "B", ahora })
      : await tomarCorrelativoDeLocal(tx, { localId: v.localId, tipo: "07", letra: "B", ahora });
    const id = randomUUID();
    await tx.insert(comprobante).values({
      id,
      tipoDocumento: "07",
      serieId: numero.serieId,
      serie: numero.serie,
      correlativo: numero.correlativo,
      fechaEmision: diaEnLima(ahora),
      devolucionId,
      comprobanteReferenciaId: original.id,
      motivoNota: "01",
      clienteTipoDocumento: original.clienteTipoDocumento,
      clienteNumeroDocumento: original.clienteNumeroDocumento,
      clienteNombre: original.clienteNombre,
      clienteDireccion: original.clienteDireccion,
      baseImponible: v.baseImponible,
      igv: v.igv,
      total: v.total,
      createdBy,
    });
    const lineas = await tx
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, original.id));
    await tx.insert(comprobanteLinea).values(
      lineas.map((l) => ({
        comprobanteId: id,
        skuId: l.skuId,
        descripcion: l.descripcion,
        unidadMedida: l.unidadMedida,
        cantidad: l.cantidad,
        valorUnitario: l.valorUnitario,
        precioUnitario: l.precioUnitario,
        afectacionIgv: l.afectacionIgv,
        baseImponible: l.baseImponible,
        igv: l.igv,
        total: l.total,
      })),
    );
    return id;
  }

  /** El stock de vuelta al costo de la venta, con quien lo registra (nulo: el worker). */
  async function reingresar(
    tx: Tx,
    ventaId: string,
    lineas: Awaited<ReturnType<typeof insertarLineas>>,
    actorId: string | null,
  ) {
    const [v] = await tx.select().from(venta).where(eq(venta.id, ventaId));
    if (!v) throw new Error("Falta la venta.");
    const conSku = lineas.flatMap(({ linea, devolucionLineaId }) =>
      linea.skuId ? [{ skuId: linea.skuId, linea, devolucionLineaId }] : [],
    );
    const existencias = await bloquearExistencias(
      tx,
      conSku.map((l) => ({ almacenId: v.almacenId, skuId: l.skuId })),
    );
    await registrarMovimientos(tx, {
      actorId,
      existencias,
      movimientos: conSku.map((l) => ({
        almacenId: v.almacenId,
        skuId: l.skuId,
        pedido: {
          tipo: "ingreso_devolucion" as const,
          cantidad: l.linea.cantidad,
          costoUnitario: l.linea.costoUnitario,
        },
        origen: { devolucionLineaId: l.devolucionLineaId },
      })),
    });
  }

  /** La devolución `recojo_vencido` de la venta web, como la registrará el worker. */
  const recojoVencido = {
    motivo: "recojo_vencido",
    createdBy: null,
    reembolsoMedioPago: "pasarela",
    turnoCajaId: null,
    saldoVenceEn: null,
  } as const;

  beforeAll(async () => {
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "0.00", total: "89.90" }, creado, {
      entrega: { tipo: "recojo", local_id: tda2 },
    });
    const r = await pagar(p, en(creado, MIN));
    expect(r.resultado).toBe("pagado");
    ventaWeb = (await leerPedido(p.id)).ventaId ?? "";
    transaccionWeb = r.transaccionId;

    const { token } = await cajaLista();
    const skuCaja = await skuConStock({ precio: "59.90", stock: 5, costo: "20.00" });
    ventaCaja = (await registrarVenta(vendedora, token, ventaSimple(skuCaja, 1, "59.90"), null))
      .ventaId;
  });

  it("devolución de caja sin usuario: la rechaza la base", async () => {
    const db = obtenerDb();
    // Un cambio con saldo (el caso normal de caja) sin quién lo registró.
    expect(
      await rechazo(
        db.transaction((tx) =>
          insertarDevolucion(tx, ventaCaja, {
            motivo: "cambio",
            createdBy: null,
            condicionesConfirmadas: true,
            saldoVenceEn: en(new Date(), 15 * 24 * 60 * MIN),
          }),
        ),
      ),
    ).toBe("devolucion_creado_por_segun_motivo");
    // Una venta de caja no se cancela como recojo vencido ni se reembolsa por la pasarela.
    expect(
      await rechazo(
        db.transaction((tx) =>
          insertarDevolucion(tx, ventaCaja, {
            ...recojoVencido,
            reembolsoMonto: "59.90",
            reembolsoNumeroOperacion: "TX-CAJA",
          }),
        ),
      ),
    ).toBe("devolucion_pasarela_solo_web");
  });

  it("nota de crédito y reingreso de una devolución de caja sin usuario: los rechaza la base", async () => {
    const db = obtenerDb();
    const cambio = (tx: Tx) =>
      insertarDevolucion(tx, ventaCaja, {
        motivo: "cambio",
        createdBy: vendedora.id,
        condicionesConfirmadas: true,
        saldoVenceEn: en(new Date(), 15 * 24 * 60 * MIN),
      });
    expect(
      await rechazo(
        db.transaction(async (tx) => {
          const id = await cambio(tx);
          await insertarLineas(tx, ventaCaja, id);
          await insertarNota(tx, ventaCaja, id, null);
        }),
      ),
    ).toBe("comprobante_creado_por");
    expect(
      await rechazo(
        db.transaction(async (tx) => {
          const id = await cambio(tx);
          const lineas = await insertarLineas(tx, ventaCaja, id);
          await insertarNota(tx, ventaCaja, id, vendedora.id);
          await reingresar(tx, ventaCaja, lineas, null);
        }),
      ),
    ).toBe("kardex_creado_por");
    // Con su usuario, la misma devolución pasa (la prueba no deja nada: se deshace).
    const deshacer = new Error("deshacer");
    await expect(
      db.transaction(async (tx) => {
        const id = await cambio(tx);
        const lineas = await insertarLineas(tx, ventaCaja, id);
        await insertarNota(tx, ventaCaja, id, vendedora.id);
        await reingresar(tx, ventaCaja, lineas, vendedora.id);
        throw deshacer;
      }),
    ).rejects.toBe(deshacer);
  });

  it("DW-08: la cancelación manual de un pedido web siempre lleva su usuario", async () => {
    const db = obtenerDb();
    expect(
      await rechazo(
        db.transaction((tx) =>
          insertarDevolucion(tx, ventaWeb, {
            ...recojoVencido,
            motivo: "cancelacion",
            reembolsoMonto: "89.90",
            reembolsoNumeroOperacion: transaccionWeb,
          }),
        ),
      ),
    ).toBe("devolucion_creado_por_segun_motivo");
    // Y el recojo vencido nunca lleva usuario: es del worker.
    expect(
      await rechazo(
        db.transaction((tx) =>
          insertarDevolucion(tx, ventaWeb, {
            ...recojoVencido,
            createdBy: admin.id,
            reembolsoMonto: "89.90",
            reembolsoNumeroOperacion: transaccionWeb,
          }),
        ),
      ),
    ).toBe("devolucion_creado_por_segun_motivo");
    // El recojo vencido se devuelve por la pasarela, no por Yape.
    expect(
      await rechazo(
        db.transaction((tx) =>
          insertarDevolucion(tx, ventaWeb, {
            ...recojoVencido,
            reembolsoMedioPago: "yape",
            reembolsoMonto: "89.90",
            reembolsoNumeroOperacion: "YP-1",
          }),
        ),
      ),
    ).toBe("devolucion_recojo_vencido_por_pasarela");
  });

  it("DW-06: la cancelación automática del recojo pasa sin usuario: devolución, nota y reingreso", async () => {
    const db = obtenerDb();
    const [antes] = await db
      .select({ almacenId: venta.almacenId })
      .from(venta)
      .where(eq(venta.id, ventaWeb));
    const devolucionId = await db.transaction(async (tx) => {
      const id = await insertarDevolucion(tx, ventaWeb, {
        ...recojoVencido,
        reembolsoMonto: "89.90",
        reembolsoNumeroOperacion: transaccionWeb,
      });
      const lineas = await insertarLineas(tx, ventaWeb, id);
      await insertarNota(tx, ventaWeb, id, null);
      await reingresar(tx, ventaWeb, lineas, null);
      return id;
    });
    const [d] = await db.select().from(devolucion).where(eq(devolucion.id, devolucionId));
    expect(d).toMatchObject({
      motivo: "recojo_vencido",
      createdBy: null,
      reembolsoMedioPago: "pasarela",
      reembolsoMonto: "89.90",
      turnoCajaId: null,
    });
    const [nota] = await db
      .select()
      .from(comprobante)
      .where(eq(comprobante.devolucionId, devolucionId));
    expect(nota).toMatchObject({ tipoDocumento: "07", serie: "B004", createdBy: null });
    const reingresos = await db
      .select()
      .from(movimientoKardex)
      .innerJoin(devolucionLinea, eq(devolucionLinea.id, movimientoKardex.devolucionLineaId))
      .where(eq(devolucionLinea.devolucionId, devolucionId));
    expect(reingresos.map((r) => r.movimiento_kardex)).toEqual([
      expect.objectContaining({
        tipo: "ingreso_devolucion",
        cantidad: 1,
        almacenId: antes?.almacenId,
        createdBy: null,
      }),
    ]);
    // Quién la registró y su motivo no cambian después: la app no edita devoluciones.
    expect(
      await rechazo(
        db.update(devolucion).set({ createdBy: admin.id }).where(eq(devolucion.id, devolucionId)),
      ),
    ).toMatch(/permission denied/);
  });

  describe("DW-11 y P15: devolución en tienda de una venta web, por la pasarela o con saldo", () => {
    let ventaDespachada = "";
    let transaccionDespachada = "";
    let almacenTda1 = "";
    let cajaTda1 = "";

    /** Devolución parcial de 1 B en TDA1, como la B2d-2: con su usuario, sin turno en la fila. */
    async function devolverB(
      tx: Tx,
      ventaId: string,
      reembolso: Partial<typeof devolucion.$inferInsert>,
    ) {
      const [lineaB] = await tx
        .select()
        .from(ventaLinea)
        .where(and(eq(ventaLinea.ventaId, ventaId), eq(ventaLinea.skuId, B)));
      if (!lineaB) throw new Error("Falta la línea de B.");
      const id = await insertarDevolucion(tx, ventaId, {
        motivo: "cambio",
        createdBy: vendedora.id,
        almacenId: almacenTda1,
        tipo: "parcial",
        condicionesConfirmadas: true,
        baseImponible: lineaB.baseImponible,
        igv: lineaB.igv,
        total: lineaB.total,
        ...reembolso,
      });
      return { id, lineaB };
    }

    beforeAll(async () => {
      const creado = new Date();
      const p = await crearPedido(
        [
          [A, 1, "199.90"],
          [B, 1, "89.90"],
        ],
        { envio: "0.00", total: "289.80" },
        creado,
      );
      const r = await pagar(p, en(creado, MIN));
      expect(r.resultado).toBe("pagado");
      ventaDespachada = (await leerPedido(p.id)).ventaId ?? "";
      transaccionDespachada = r.transaccionId;
      almacenTda1 = await almacenDeLocal("TDA1");
      const [c] = await obtenerDb()
        .select({ id: caja.id })
        .from(caja)
        .innerJoin(local, eq(local.id, caja.localId))
        .where(eq(local.codigo, "TDA1"))
        .limit(1);
      cajaTda1 = c?.id ?? "";
      expect(cajaTda1).not.toBe("");
    });

    it("DW-11: 1 B en TDA1 con reembolso de 89.90 por la pasarela: la base lo acepta", async () => {
      const db = obtenerDb();
      const devolucionId = await db.transaction(async (tx) => {
        const { id, lineaB } = await devolverB(tx, ventaDespachada, {
          reembolsoMedioPago: "pasarela",
          reembolsoMonto: "89.90",
          reembolsoNumeroOperacion: transaccionDespachada,
          turnoCajaId: null,
          saldoVenceEn: null,
        });
        const devolucionLineaId = randomUUID();
        await tx.insert(devolucionLinea).values({
          id: devolucionLineaId,
          devolucionId: id,
          ventaLineaId: lineaB.id,
          cantidad: 1,
          costoUnitario: lineaB.costoUnitario,
          baseImponible: lineaB.baseImponible,
          igv: lineaB.igv,
          total: lineaB.total,
        });
        // La nota 07 con la serie de la caja de TDA1, como la B2d-2.
        const [original] = await tx
          .select()
          .from(comprobante)
          .where(eq(comprobante.ventaId, ventaDespachada));
        if (!original) throw new Error("Falta el comprobante.");
        const numero = await tomarCorrelativo(tx, {
          cajaId: cajaTda1,
          tipo: "07",
          letra: "B",
          ahora: new Date(),
        });
        await tx.insert(comprobante).values({
          tipoDocumento: "07",
          serieId: numero.serieId,
          serie: numero.serie,
          correlativo: numero.correlativo,
          fechaEmision: diaEnLima(new Date()),
          devolucionId: id,
          comprobanteReferenciaId: original.id,
          motivoNota: "07",
          clienteTipoDocumento: original.clienteTipoDocumento,
          clienteNumeroDocumento: original.clienteNumeroDocumento,
          clienteNombre: original.clienteNombre,
          clienteDireccion: original.clienteDireccion,
          baseImponible: lineaB.baseImponible,
          igv: lineaB.igv,
          total: lineaB.total,
          createdBy: vendedora.id,
        });
        // La prenda entra al almacén de TDA1, al costo de la venta.
        const existencias = await bloquearExistencias(tx, [{ almacenId: almacenTda1, skuId: B }]);
        await registrarMovimientos(tx, {
          actorId: vendedora.id,
          existencias,
          movimientos: [
            {
              almacenId: almacenTda1,
              skuId: B,
              pedido: {
                tipo: "ingreso_devolucion" as const,
                cantidad: 1,
                costoUnitario: lineaB.costoUnitario,
              },
              origen: { devolucionLineaId },
            },
          ],
        });
        return id;
      });
      const [d] = await db.select().from(devolucion).where(eq(devolucion.id, devolucionId));
      expect(d).toMatchObject({
        motivo: "cambio",
        tipo: "parcial",
        almacenId: almacenTda1,
        total: "89.90",
        reembolsoMedioPago: "pasarela",
        reembolsoMonto: "89.90",
        reembolsoNumeroOperacion: transaccionDespachada,
        turnoCajaId: null,
        saldoVenceEn: null,
        createdBy: vendedora.id,
      });
      const [nota] = await db
        .select()
        .from(comprobante)
        .where(eq(comprobante.devolucionId, devolucionId));
      expect(nota).toMatchObject({ tipoDocumento: "07", serie: "B001", motivoNota: "07" });
    });

    it("el reembolso por la pasarela no sale de un turno ni es otro monto que el devuelto", async () => {
      const db = obtenerDb();
      // El turno en que se cobró la venta de caja: uno real y abierto.
      const [conTurno] = await db
        .select({ turnoCajaId: venta.turnoCajaId })
        .from(venta)
        .where(eq(venta.id, ventaCaja));
      const base = {
        reembolsoMedioPago: "pasarela",
        reembolsoNumeroOperacion: transaccionDespachada,
        saldoVenceEn: null,
      } as const;
      expect(conTurno?.turnoCajaId).toBeTruthy();
      expect(
        await rechazo(
          db.transaction((tx) =>
            devolverB(tx, ventaDespachada, {
              ...base,
              reembolsoMonto: "89.90",
              turnoCajaId: conTurno?.turnoCajaId ?? null,
            }),
          ),
        ),
      ).toBe("devolucion_pasarela_sin_turno");
      expect(
        await rechazo(
          db.transaction((tx) =>
            devolverB(tx, ventaDespachada, { ...base, reembolsoMonto: "50.00", turnoCajaId: null }),
          ),
        ),
      ).toBe("devolucion_reembolso_o_saldo");
      // Un cambio de una venta web no se devuelve por Yape: solo la pasarela es a elección.
      expect(
        await rechazo(
          db.transaction((tx) =>
            devolverB(tx, ventaDespachada, {
              reembolsoMedioPago: "yape",
              reembolsoMonto: "89.90",
              reembolsoNumeroOperacion: "YP-1",
              turnoCajaId: null,
              saldoVenceEn: null,
            }),
          ),
        ),
      ).toBe("devolucion_reembolso_solo_falla");
    });

    it("la misma devolución por la pasarela sobre una venta de caja: la rechaza la base", async () => {
      const [v] = await obtenerDb().select().from(venta).where(eq(venta.id, ventaCaja));
      if (!v) throw new Error("Falta la venta de caja.");
      expect(
        await rechazo(
          obtenerDb().transaction((tx) =>
            insertarDevolucion(tx, ventaCaja, {
              motivo: "cambio",
              createdBy: vendedora.id,
              almacenId: almacenTda1,
              tipo: "parcial",
              condicionesConfirmadas: true,
              baseImponible: v.baseImponible,
              igv: v.igv,
              total: v.total,
              reembolsoMedioPago: "pasarela",
              reembolsoMonto: v.total,
              reembolsoNumeroOperacion: "TX-CAJA",
              turnoCajaId: null,
              saldoVenceEn: null,
            }),
          ),
        ),
      ).toBe("devolucion_pasarela_solo_web");
    });

    it("la de la venta web con saldo de nota: aceptada como siempre", async () => {
      // Solo la cabecera: se revisa y se deshace (la devolución de B ya se hizo por la pasarela).
      const deshacer = new Error("deshacer");
      await expect(
        obtenerDb().transaction(async (tx) => {
          const { id } = await devolverB(tx, ventaDespachada, {
            saldoVenceEn: en(new Date(), 15 * 24 * 60 * MIN),
          });
          const [d] = await tx.select().from(devolucion).where(eq(devolucion.id, id));
          expect(d).toMatchObject({
            motivo: "cambio",
            reembolsoMedioPago: null,
            reembolsoMonto: null,
            turnoCajaId: null,
          });
          expect(d?.saldoVenceEn).not.toBeNull();
          throw deshacer;
        }),
      ).rejects.toBe(deshacer);
    });
  });
});

describe("puntos de la venta web (puntos.md, reglas 5 a 9; PT-03)", () => {
  it("el inscrito gana por los productos al pagarse, sin el envío y sin usuario", async () => {
    const documento = dni();
    const ficha = await crearCliente(admin, {
      tipoDocumento: "1",
      numeroDocumento: documento,
      nombre: "LUCIA PRUEBA PUNTOS WEB",
      telefono: null,
      email: null,
      direccion: null,
      aceptaMarketing: false,
    });
    await inscribirEnPuntos(admin, { clienteId: ficha.id, aceptaTerminos: true, canal: "tienda" });
    const creado = new Date();
    const p = await crearPedido([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" }, creado, {
      cliente: { numero_documento: documento },
    });
    expect((await pagar(p, en(creado, MIN))).resultado).toBe("pagado");
    const { ventaId } = await leerPedido(p.id);
    const movs = await obtenerDb()
      .select()
      .from(puntosMovimiento)
      .where(eq(puntosMovimiento.ventaId, ventaId ?? ""));
    expect(movs).toEqual([
      expect.objectContaining({
        tipo: "gana",
        puntos: 89,
        createdBy: null,
        disponibleDesde: new Date(en(creado, MIN).getTime() + 7 * 24 * 60 * MIN),
      }),
    ]);
  });
});
