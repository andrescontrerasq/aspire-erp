// Despacho, recojo y cancelación del pedido web pagado contra PostgreSQL (docs/modulos/pago-web.md,
// sección 5.3, DW-01 a DW-12; correo.md CO-08; entrega 5.2a). El pedido lo crea la API (rol
// `aspire_api`) y el pago lo procesa el worker (rol de la app), como en producción.
//
// Los cobros se guardan con el proveedor `izipay` (firmados igual por el simulador): así las
// devoluciones `pendiente` de este archivo no las toma `mandarDevolucionesPendientes` del simulador
// que corre en paralelo en `pago-web.integracion.test.ts`. Se corre con `pnpm test:integracion`.
import { solicitudPedido } from "@aspire/contratos";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import {
  comprobante,
  correo,
  devolucion,
  devolucionLinea,
  existencia,
  local,
  movimientoKardex,
  outbox,
  pagoPasarela,
  pedidoWeb,
  sku,
  ventaLinea,
} from "@aspire/db/schema";
import { crearSimulador } from "@aspire/pasarela/simulador";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso/permisos";
import { prepararUsuarioDePrueba, obtenerActor, type ActorConDatos } from "../acceso/servicio";
import { listarCategorias, listarColores, listarGruposTalla } from "../catalogo/maestros";
import { crearProducto } from "../catalogo/productos";
import { publicarEnWeb } from "../catalogo/publicacion-web";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { actorDemo, almacenDeLocal, codigoDe, esperar } from "../pruebas/integracion";
import { cajaLista, prepararPos, type ContextoPos } from "../pruebas/pos";
import { buscarVentaParaDevolver, registrarDevolucion } from "../ventas/servicio-devolucion";
import { cancelacionRecojoEn, recordatorioRecojoEn } from "./pago-web";
import { avisosPedidosWeb } from "./servicio-avisos-web";
import { leerPedidoParaCorreo } from "./servicio-correo";
import {
  cancelarPedidoWebPagado,
  cancelarRecojosVencidos,
  despacharPedidoWeb,
  entregarRecojoWeb,
  recordarRecojosWeb,
} from "./servicio-despacho-web";
import { procesarAvisoPago, registrarAvisoPasarela } from "./servicio-pago-web";
import { crearPedidoWeb } from "./servicio-pedido-web";
import { crearTokenServicio, desactivarTokenServicio } from "./servicio-tokens";

const urlApp = process.env.DATABASE_URL;
const sufijo = randomBytes(3).toString("hex");
const nombreToken = `despacho-web-${sufijo}`;
const sim = crearSimulador();
const MIN = 60_000;
const en = (base: Date, ms: number) => new Date(base.getTime() + ms);
const db = () => obtenerDb();

let pos: ContextoPos;
let operaciones: ActorConDatos;
let gerente: ActorConDatos;
let contador: ActorConDatos;
/** Encargada y vendedora de TDA1 (demo): la otra tienda. */
let encargadaTda1: ActorConDatos;
let vendedoraTda1: ActorConDatos;
let tokenId = "";
let tda1 = "";
let almacenTda1 = "";
const usadas = new Set<string>();
/** Del central: 199.90 a costo 110 y 89.90 a costo 40. */
let A = "";
let B = "";
/** Solo en TDA1 (despacho desde la tienda, DW-02). */
let S = "";
/** En TDA2, para los recojos (DW-04 a DW-07). */
let R = "";

async function comoApp() {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
}
async function comoApi() {
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
}

async function productoConUnSku(precio: string, actor: ActorConDatos): Promise<string> {
  const grupo = (await listarGruposTalla(actor)).find((g) => g.tallas.some((t) => t.activo));
  const color = (await listarColores(actor)).find((c) => c.activo);
  const hoja = (await listarCategorias(actor))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]))[0];
  if (!grupo || !color || !hoja) throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
  const codigo = `DW${randomBytes(5).toString("hex").toUpperCase()}`;
  const talla = grupo.tallas.find((t) => t.activo);
  const id = await crearProducto(
    actor,
    {
      codigo,
      nombre: `Producto despacho ${codigo}`,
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
  await publicarEnWeb(actor, id, true, null);
  const [fila] = await db().select({ id: sku.id }).from(sku).where(eq(sku.productoId, id));
  if (!fila) throw new Error("Falta el SKU.");
  usadas.add(id);
  usadas.add(fila.id);
  return fila.id;
}

async function stock(skuId: string, codigoLocal: string, cantidad: number, costo: string) {
  const [fila] = await db().select({ codigo: sku.codigoSku }).from(sku).where(eq(sku.id, skuId));
  await cargarStockDePrueba({
    codigoSku: fila?.codigo ?? "",
    codigoLocal,
    cantidad,
    costo,
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
}

async function existenciaDe(skuId: string, almacenId: string): Promise<number> {
  const [e] = await db()
    .select({ cantidad: existencia.cantidad })
    .from(existencia)
    .where(and(eq(existencia.skuId, skuId), eq(existencia.almacenId, almacenId)));
  return e?.cantidad ?? 0;
}

interface Pagado {
  id: string;
  numero: string;
  transaccionId: string;
  pagadoEn: Date;
}

/** Crea el pedido como la API y lo paga como el worker (cobro con proveedor `izipay`). */
async function pedidoPagado(
  lineas: [string, number, string][],
  montos: { envio: string; total: string },
  entrega: unknown = { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
  pagadoEn: Date = en(new Date(), MIN),
): Promise<Pagado> {
  // Ahora, no antes: en la CI la tarifa de demo puede tener segundos de vigencia.
  const creado = new Date();
  if (pagadoEn < creado) throw new Error("El pago no puede ser antes del pedido.");
  const s = solicitudPedido.parse({
    pedido_tienda_id: randomUUID(),
    lineas: lineas.map(([skuId, cantidad, p]) => ({
      sku_id: skuId,
      cantidad,
      precio_unitario_esperado: p,
    })),
    cliente: {
      tipo_documento: "dni",
      numero_documento: String(randomInt(10_000_000, 99_999_999)),
      nombre: "Rosa Prueba",
      correo: "rosa@example.com",
      telefono: "987654321",
      cliente_web_id: randomUUID(),
      consentimiento: { aceptado: true, en: "2026-12-01T15:00:00.000Z" },
    },
    comprobante: { tipo: "boleta" },
    entrega,
    costo_envio_esperado: montos.envio,
    total_esperado: montos.total,
  });
  await comoApi();
  const r = await crearPedidoWeb(tokenId, randomUUID(), s, { ahora: creado });
  await comoApp();
  if (r.estado !== 201) throw new Error(`No se creó el pedido: ${JSON.stringify(r)}`);
  const [p] = await db()
    .select({ id: pedidoWeb.id, total: pedidoWeb.total })
    .from(pedidoWeb)
    .where(eq(pedidoWeb.numero, r.cuerpo.pedido_id));
  if (!p) throw new Error("Falta el pedido.");
  const transaccionId = randomUUID().replaceAll("-", "");
  const campos = sim.avisoDe(r.cuerpo.pedido_id, {
    origen: "ipn",
    montoCentimos: Math.round(Number(p.total) * 100),
    transaccionId,
  });
  const v = sim.pasarela.verificarAviso(campos, "ipn");
  if (v.tipo !== "verificado") throw new Error("Firma inválida en el simulador.");
  await comoApi();
  const aviso = await registrarAvisoPasarela("izipay", v, { ahora: pagadoEn });
  await comoApp();
  if (aviso.tipo !== "registrado") throw new Error("El aviso no se guardó.");
  expect(await procesarAvisoPago(aviso.id, { ahora: pagadoEn })).toBe("pagado");
  return { id: p.id, numero: r.cuerpo.pedido_id, transaccionId, pagadoEn };
}

async function leerPedido(id: string) {
  const [p] = await db().select().from(pedidoWeb).where(eq(pedidoWeb.id, id));
  if (!p) throw new Error("Falta el pedido.");
  return p;
}

async function correosDe(pedidoId: string) {
  return db()
    .select({ tipo: correo.tipo, para: correo.para })
    .from(correo)
    .where(and(eq(correo.entidad, "pedido_web"), eq(correo.entidadId, pedidoId)))
    .orderBy(asc(correo.createdAt));
}

async function devolucionesPasarela(pedidoId: string) {
  return db()
    .select()
    .from(pagoPasarela)
    .where(and(eq(pagoPasarela.pedidoWebId, pedidoId), eq(pagoPasarela.tipo, "devolucion")));
}

/** La restricción de PostgreSQL que rechazó la operación (de un error o de su causa). */
async function restriccionDe(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    const causa =
      (error as { cause?: { constraint_name?: string } }).cause ??
      (error as { constraint_name?: string });
    return causa.constraint_name ?? String(error);
  }
}

const recojoTda2 = () => ({ tipo: "recojo", local_id: pos.tienda2 });

beforeAll(async () => {
  pos = await prepararPos("it.despweb");
  operaciones = await actorDemo("demo.operaciones");
  gerente = await actorDemo("demo.gerente");
  contador = await actorDemo("demo.contador");
  encargadaTda1 = await actorDemo("demo.encargada");
  const idVendedora = await prepararUsuarioDePrueba({
    nombre: "IT despacho vendedora TDA1",
    usuario: "it.despweb.vendedora1",
    rol: "vendedora",
    locales: [],
    localesPorCodigo: ["TDA1"],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const v1 = await obtenerActor(idVendedora);
  if (!v1) throw new Error("Falta la vendedora de TDA1.");
  vendedoraTda1 = v1;
  tokenId = (await crearTokenServicio({ nombre: nombreToken })).id;
  const [t1] = await db().select({ id: local.id }).from(local).where(eq(local.codigo, "TDA1"));
  tda1 = t1?.id ?? "";
  almacenTda1 = await almacenDeLocal("TDA1");
  A = await productoConUnSku("199.90", pos.admin);
  B = await productoConUnSku("89.90", pos.admin);
  S = await productoConUnSku("59.90", pos.admin);
  R = await productoConUnSku("49.90", pos.admin);
  await stock(A, "CEN", 30, "110.00");
  await stock(B, "CEN", 30, "40.00");
  await stock(S, "TDA1", 10, "25.00");
  await stock(R, "TDA2", 20, "20.00");
});

afterAll(async () => {
  await comoApp();
  if (usadas.size > 0) {
    await db()
      .update(outbox)
      .set({ estado: "enviado", enviadoEn: new Date() })
      .where(and(inArray(outbox.entidadId, [...usadas]), eq(outbox.estado, "pendiente")));
  }
  await desactivarTokenServicio(nombreToken);
  await cerrarDb();
});

describe("despachar (DW-01, DW-02, DW-12)", () => {
  it("DW-01: operaciones despacha desde el central con courier y guía; correo de despacho", async () => {
    const p = await pedidoPagado([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" });
    const kardexAntes = await db()
      .select({ id: movimientoKardex.id })
      .from(movimientoKardex)
      .where(eq(movimientoKardex.skuId, B));
    // La encargada no despacha el central; sin courier o guía no sale.
    expect(
      await codigoDe(despacharPedidoWeb(encargadaTda1, p.id, { courier: "X", guia: "1" }, null)),
    ).toBe("NO_AUTORIZADO");
    expect(
      await codigoDe(despacharPedidoWeb(operaciones, p.id, { courier: " ", guia: "G1" }, null)),
    ).toBe("COURIER_REQUERIDO");
    expect(
      await codigoDe(despacharPedidoWeb(operaciones, p.id, { courier: "Olva", guia: "" }, null)),
    ).toBe("GUIA_REQUERIDA");
    // No se puede «entregar» como recojo un despacho.
    expect(await codigoDe(entregarRecojoWeb(pos.admin, p.id, null))).toBe("ENTREGA_NO_ES_RECOJO");

    const ahora = new Date();
    await despacharPedidoWeb(
      operaciones,
      p.id,
      { courier: "  Olva Courier ", guia: " OL-778 " },
      "127.0.0.1",
      { ahora },
    );
    const pedido = await leerPedido(p.id);
    expect(pedido).toMatchObject({
      estado: "despachado",
      courier: "Olva Courier",
      guiaCourier: "OL-778",
      despachadoPor: operaciones.id,
    });
    expect(pedido.despachadoEn?.getTime()).toBe(ahora.getTime());
    // Sin kardex nuevo: la salida fue al pagar.
    const kardexDespues = await db()
      .select({ id: movimientoKardex.id })
      .from(movimientoKardex)
      .where(eq(movimientoKardex.skuId, B));
    expect(kardexDespues).toHaveLength(kardexAntes.length);
    expect((await correosDe(p.id)).map((c) => c.tipo).sort()).toEqual([
      "pedido_confirmado",
      "pedido_despachado",
    ]);
    // El correo se arma con courier, guía y un plazo (sin costos).
    const datos = await db().transaction((tx) => leerPedidoParaCorreo(tx, p.id));
    expect(datos.despacho).toMatchObject({ courier: "Olva Courier", guia: "OL-778" });
    expect(datos.despacho?.plazo).not.toBe("");
    // Despachar dos veces no se puede.
    expect(
      await codigoDe(despacharPedidoWeb(operaciones, p.id, { courier: "O", guia: "2" }, null)),
    ).toBe("PEDIDO_YA_SALIO");
  });

  it("DW-02: de TDA1 lo despacha su vendedora; operaciones y la encargada de TDA2, no", async () => {
    const p = await pedidoPagado([[S, 1, "59.90"]], { envio: "10.00", total: "69.90" });
    expect((await leerPedido(p.id)).almacenOrigenId).toBe(almacenTda1);
    const datos = { courier: "Motorizado Juan", guia: "M-1" };
    for (const actor of [operaciones, pos.encargada1, pos.vendedora]) {
      await expect(despacharPedidoWeb(actor, p.id, datos, null)).rejects.toBeInstanceOf(
        ErrorNoAutorizado,
      );
    }
    await despacharPedidoWeb(vendedoraTda1, p.id, datos, null);
    expect(await leerPedido(p.id)).toMatchObject({
      estado: "despachado",
      despachadoPor: vendedoraTda1.id,
    });
  });

  it("DW-12: contador y compras no despachan ni entregan", async () => {
    const compras = await actorDemo("demo.compras");
    for (const actor of [contador, compras]) {
      expect(
        await codigoDe(despacharPedidoWeb(actor, randomUUID(), { courier: "X", guia: "1" }, null)),
      ).toBe("NO_AUTORIZADO");
      expect(await codigoDe(entregarRecojoWeb(actor, randomUUID(), null))).toBe("NO_AUTORIZADO");
    }
  });
});

describe("recojo en tienda (DW-04, DW-05, DW-07, CO-08)", () => {
  it("DW-04: la vendedora de TDA2 entrega el recojo; la encargada de TDA1, no", async () => {
    const p = await pedidoPagado(
      [[R, 1, "49.90"]],
      { envio: "0.00", total: "49.90" },
      recojoTda2(),
    );
    expect((await correosDe(p.id)).map((c) => c.tipo)).toEqual(["listo_para_recoger"]);
    await expect(entregarRecojoWeb(encargadaTda1, p.id, null)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
    expect(
      await codigoDe(despacharPedidoWeb(pos.vendedora, p.id, { courier: "X", guia: "1" }, null)),
    ).toBe("ENTREGA_NO_ES_DESPACHO");
    await entregarRecojoWeb(pos.vendedora, p.id, null);
    expect(await leerPedido(p.id)).toMatchObject({
      estado: "despachado",
      despachadoPor: pos.vendedora.id,
      courier: null,
    });
  });

  it("DW-05 y CO-08: recordatorio el día 5 a las 10:00, una sola vez; no si ya se entregó", async () => {
    const pagadoEn = en(new Date(), MIN);
    const p = await pedidoPagado(
      [[R, 1, "49.90"]],
      { envio: "0.00", total: "49.90" },
      recojoTda2(),
      pagadoEn,
    );
    const entregado = await pedidoPagado(
      [[R, 1, "49.90"]],
      { envio: "0.00", total: "49.90" },
      recojoTda2(),
      pagadoEn,
    );
    await entregarRecojoWeb(pos.encargada1, entregado.id, null);
    const soloPedidos = [p.id, entregado.id];
    const hora = recordatorioRecojoEn(pagadoEn);
    expect(await recordarRecojosWeb({ ahora: en(hora, -1), soloPedidos })).toEqual({
      recordados: 0,
    });
    expect(await recordarRecojosWeb({ ahora: hora, soloPedidos })).toEqual({ recordados: 1 });
    expect(await recordarRecojosWeb({ ahora: en(hora, MIN), soloPedidos })).toEqual({
      recordados: 0,
    });
    expect((await correosDe(p.id)).map((c) => c.tipo)).toEqual([
      "listo_para_recoger",
      "recordatorio_recojo",
    ]);
    expect((await leerPedido(p.id)).recordatorioRecojoEn?.getTime()).toBe(hora.getTime());
    expect((await correosDe(entregado.id)).map((c) => c.tipo)).toEqual(["listo_para_recoger"]);
  });

  it("DW-07: entregado a las 21:59 del día 7 no se cancela a las 22:00", async () => {
    const pagadoEn = en(new Date(), MIN);
    const p = await pedidoPagado(
      [[R, 1, "49.90"]],
      { envio: "0.00", total: "49.90" },
      recojoTda2(),
      pagadoEn,
    );
    const limite = cancelacionRecojoEn(pagadoEn);
    await entregarRecojoWeb(pos.vendedora, p.id, null, { ahora: en(limite, -MIN) });
    expect(await cancelarRecojosVencidos({ ahora: limite, soloPedidos: [p.id] })).toEqual({
      cancelados: 0,
      errores: 0,
    });
    expect(await leerPedido(p.id)).toMatchObject({ estado: "despachado", devolucionId: null });
  });
});

describe("cancelación automática del recojo (DW-06, ADR 0021)", () => {
  it("DW-06: el día 7 a las 22:00 se cancela sola con nota 01, stock de vuelta y devolución", async () => {
    const pagadoEn = en(new Date(), MIN);
    const almacenTda2 = pos.almacenTda2;
    const antes = await existenciaDe(R, almacenTda2);
    const p = await pedidoPagado(
      [[R, 2, "49.90"]],
      { envio: "0.00", total: "99.80" },
      recojoTda2(),
      pagadoEn,
    );
    expect(await existenciaDe(R, almacenTda2)).toBe(antes - 2);
    const limite = cancelacionRecojoEn(pagadoEn);
    const soloPedidos = [p.id];
    expect(await cancelarRecojosVencidos({ ahora: en(limite, -1), soloPedidos })).toEqual({
      cancelados: 0,
      errores: 0,
    });
    const registro: string[] = [];
    expect(
      await cancelarRecojosVencidos({
        ahora: limite,
        soloPedidos,
        registro: (l) => registro.push(l),
      }),
    ).toEqual({ cancelados: 1, errores: 0 });
    // El registro no lleva datos de la clienta.
    expect(registro.join("\n")).not.toMatch(/Rosa|rosa@|987654321/);

    const pedido = await leerPedido(p.id);
    expect(pedido).toMatchObject({
      estado: "cancelado",
      motivoCancelacion: "recojo_vencido",
      canceladoPor: null,
    });
    expect(pedido.canceladoEn?.getTime()).toBe(limite.getTime());
    // devolucion_id apunta a una devolución recojo_vencido, sin usuario y por la pasarela.
    const [d] = await db()
      .select()
      .from(devolucion)
      .where(eq(devolucion.id, pedido.devolucionId ?? ""));
    expect(d).toMatchObject({
      ventaId: pedido.ventaId,
      motivo: "recojo_vencido",
      tipo: "total",
      createdBy: null,
      almacenId: almacenTda2,
      total: "99.80",
      reembolsoMedioPago: "pasarela",
      reembolsoMonto: "99.80",
      reembolsoNumeroOperacion: p.transaccionId,
      turnoCajaId: null,
      saldoVenceEn: null,
    });
    const [nota] = await db()
      .select()
      .from(comprobante)
      .where(eq(comprobante.devolucionId, d?.id ?? ""));
    expect(nota).toMatchObject({
      tipoDocumento: "07",
      motivoNota: "01",
      total: "99.80",
      createdBy: null,
      estadoSunat: "pendiente",
    });
    expect(nota?.serie.startsWith("B")).toBe(true);
    // Reingreso al almacén del recojo, al costo de la venta, sin usuario.
    const reingresos = await db()
      .select({ k: movimientoKardex, costoVenta: ventaLinea.costoUnitario })
      .from(movimientoKardex)
      .innerJoin(devolucionLinea, eq(devolucionLinea.id, movimientoKardex.devolucionLineaId))
      .innerJoin(ventaLinea, eq(ventaLinea.id, devolucionLinea.ventaLineaId))
      .where(eq(devolucionLinea.devolucionId, d?.id ?? ""));
    expect(reingresos).toHaveLength(1);
    expect(reingresos[0]?.k).toMatchObject({
      tipo: "ingreso_devolucion",
      cantidad: 2,
      almacenId: almacenTda2,
      createdBy: null,
      costoUnitario: reingresos[0]?.costoVenta,
    });
    expect(await existenciaDe(R, almacenTda2)).toBe(antes);
    // La devolución por la pasarela, pendiente, por el total de la transacción del cobro.
    expect(await devolucionesPasarela(p.id)).toEqual([
      expect.objectContaining({
        estado: "pendiente",
        monto: "99.80",
        transaccionId: p.transaccionId,
        proveedor: "izipay",
      }),
    ]);
    expect((await correosDe(p.id)).map((c) => c.tipo)).toContain("pedido_cancelado");
    // Otra vuelta de la tarea no hace nada; tampoco hay recordatorio de un recojo cancelado.
    expect(await cancelarRecojosVencidos({ ahora: en(limite, MIN), soloPedidos })).toEqual({
      cancelados: 0,
      errores: 0,
    });
    expect(await recordarRecojosWeb({ ahora: en(limite, MIN), soloPedidos })).toEqual({
      recordados: 0,
    });
  });
});

describe("cancelar desde el ERP (DW-08, DW-10)", () => {
  it("DW-08: el gerente cancela un pagado que no salió; la encargada recibe «no autorizado»", async () => {
    const almacenCentral = await almacenDeLocal("CEN");
    const antesB = await existenciaDe(B, almacenCentral);
    const p = await pedidoPagado([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" });
    await expect(
      cancelarPedidoWebPagado(encargadaTda1, p.id, { motivo: "Sin stock real" }, null),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    await expect(
      cancelarPedidoWebPagado(operaciones, p.id, { motivo: "Sin stock real" }, null),
    ).rejects.toBeInstanceOf(ErrorNoAutorizado);
    expect(await codigoDe(cancelarPedidoWebPagado(gerente, p.id, { motivo: "  " }, null))).toBe(
      "MOTIVO_REQUERIDO",
    );

    const r = await cancelarPedidoWebPagado(
      gerente,
      p.id,
      { motivo: "Prenda dañada en almacén" },
      "127.0.0.1",
    );
    expect(r.total).toBe("99.90");
    const pedido = await leerPedido(p.id);
    expect(pedido).toMatchObject({
      estado: "cancelado",
      motivoCancelacion: "cancelado_erp",
      canceladoPor: gerente.id,
      devolucionId: r.devolucionId,
    });
    const [d] = await db().select().from(devolucion).where(eq(devolucion.id, r.devolucionId));
    expect(d).toMatchObject({
      motivo: "cancelacion",
      tipo: "total",
      createdBy: gerente.id,
      reembolsoMedioPago: "pasarela",
      reembolsoMonto: "99.90",
      reembolsoNumeroOperacion: p.transaccionId,
    });
    const [nota] = await db().select().from(comprobante).where(eq(comprobante.id, r.notaCreditoId));
    // El envío vuelve entero: el pedido no salió.
    expect(nota).toMatchObject({ motivoNota: "01", total: "99.90", createdBy: gerente.id });
    expect(await existenciaDe(B, almacenCentral)).toBe(antesB);
    expect(await devolucionesPasarela(p.id)).toEqual([
      expect.objectContaining({
        estado: "pendiente",
        monto: "99.90",
        id: r.pagoDevolucionId,
        devolucionId: r.devolucionId,
      }),
    ]);
    expect((await correosDe(p.id)).map((c) => c.tipo)).toContain("pedido_cancelado");
    // Cancelar otra vez no hace una segunda nota.
    expect(
      await codigoDe(cancelarPedidoWebPagado(gerente, p.id, { motivo: "Otra vez" }, null)),
    ).toBe("PEDIDO_NO_PAGADO");
  });

  it("DW-10: un pedido despachado no se cancela por aquí", async () => {
    const p = await pedidoPagado([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" });
    await despacharPedidoWeb(operaciones, p.id, { courier: "Olva", guia: "OL-1" }, null);
    expect(await codigoDe(cancelarPedidoWebPagado(pos.admin, p.id, { motivo: "X" }, null))).toBe(
      "PEDIDO_YA_SALIO",
    );
    expect(await devolucionesPasarela(p.id)).toEqual([]);
  });
});

describe("DW-11: devolución en tienda de una venta web (P15)", () => {
  let token = "";
  let p: Pagado;
  let serieVenta = "";
  let correlativoVenta = 0;
  let ventaId = "";
  let lineaA = "";
  let lineaB = "";
  /** La devolución (nota de crédito) de 1 B por la pasarela (DW-11). */
  let devolucionB = "";

  beforeAll(async () => {
    ({ token } = await cajaLista());
    p = await pedidoPagado(
      [
        [A, 1, "199.90"],
        [B, 1, "89.90"],
      ],
      { envio: "0.00", total: "289.80" },
    );
    const pedido = await leerPedido(p.id);
    ventaId = pedido.ventaId ?? "";
    const [cpe] = await db().select().from(comprobante).where(eq(comprobante.ventaId, ventaId));
    serieVenta = cpe?.serie ?? "";
    correlativoVenta = cpe?.correlativo ?? 0;
    const lineas = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, ventaId));
    lineaA = lineas.find((l) => l.skuId === A)?.id ?? "";
    lineaB = lineas.find((l) => l.skuId === B)?.id ?? "";
  });

  it("un pedido web que no salió no se devuelve en tienda", async () => {
    expect(
      await codigoDe(
        registrarDevolucion(
          pos.encargada1,
          token,
          {
            ventaId,
            lineas: [{ ventaLineaId: lineaB, cantidad: 1 }],
            motivo: "cambio",
            condicionesConfirmadas: true,
            reembolso: { medio: "pasarela" },
          },
          null,
        ),
      ),
    ).toBe("PEDIDO_NO_DESPACHADO");
  });

  it("DW-11: 1 B en TDA2 por la pasarela: nota 07 por 89.90, stock a TDA2, devolución de 8990", async () => {
    await despacharPedidoWeb(operaciones, p.id, { courier: "Olva", guia: "OL-11" }, null);
    const encontrada = await buscarVentaParaDevolver(pos.encargada1, {
      serie: serieVenta,
      correlativo: correlativoVenta,
    });
    expect(encontrada).toMatchObject({ canal: "web", reembolsoPasarela: true, medios: [] });
    expect(encontrada.pedido?.estado).toBe("despachado");
    // Una venta web no vuelve en efectivo ni por Yape.
    expect(
      await codigoDe(
        registrarDevolucion(
          pos.encargada1,
          token,
          {
            ventaId,
            lineas: [{ ventaLineaId: lineaB, cantidad: 1 }],
            motivo: "falla",
            condicionesConfirmadas: true,
            reembolso: { medio: "efectivo" },
          },
          null,
        ),
      ),
    ).toBe("MEDIO_REEMBOLSO_INVALIDO");

    const antes = await existenciaDe(B, pos.almacenTda2);
    const r = await registrarDevolucion(
      pos.encargada1,
      token,
      {
        ventaId,
        lineas: [{ ventaLineaId: lineaB, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
        // Lo que mande la pantalla como número no cuenta: va la transacción del cobro.
        reembolso: { medio: "pasarela", numeroOperacion: "CUALQUIERA" },
      },
      null,
    );
    expect(r).toMatchObject({ tipo: "parcial", total: "89.90", saldoVenceEn: null });
    devolucionB = r.devolucionId;
    const [d] = await db().select().from(devolucion).where(eq(devolucion.id, r.devolucionId));
    expect(d).toMatchObject({
      motivo: "cambio",
      almacenId: pos.almacenTda2,
      createdBy: pos.encargada1.id,
      reembolsoMedioPago: "pasarela",
      reembolsoMonto: "89.90",
      reembolsoNumeroOperacion: p.transaccionId,
      turnoCajaId: null,
    });
    const [nota] = await db().select().from(comprobante).where(eq(comprobante.id, r.notaCreditoId));
    expect(nota).toMatchObject({ tipoDocumento: "07", motivoNota: "07", total: "89.90" });
    expect(await existenciaDe(B, pos.almacenTda2)).toBe(antes + 1);
    expect(await devolucionesPasarela(p.id)).toEqual([
      expect.objectContaining({
        estado: "pendiente",
        monto: "89.90",
        transaccionId: p.transaccionId,
        devolucionId: r.devolucionId,
      }),
    ]);
    // Queda por devolver 199.90 del cobro: la pasarela sigue disponible (0041).
    const despues = await buscarVentaParaDevolver(pos.encargada1, {
      serie: serieVenta,
      correlativo: correlativoVenta,
    });
    expect(despues.reembolsoPasarela).toBe(true);
  });

  // Migración 0041, ajuste 2 (pago-web.md, sección 11, 2026-12-12).
  it("0041: luego 1 A (199.90) por la pasarela: dos devoluciones del mismo cobro, suma 289.80", async () => {
    const r = await registrarDevolucion(
      pos.encargada1,
      token,
      {
        ventaId,
        lineas: [{ ventaLineaId: lineaA, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
        reembolso: { medio: "pasarela" },
      },
      null,
    );
    expect(r).toMatchObject({ tipo: "parcial", total: "199.90", saldoVenceEn: null });
    const filas = await devolucionesPasarela(p.id);
    expect(
      filas
        .map((f) => [f.devolucionId, f.monto, f.transaccionId, f.estado])
        .sort((x, y) => String(x[1]).localeCompare(String(y[1]))),
    ).toEqual([
      [r.devolucionId, "199.90", p.transaccionId, "pendiente"],
      [devolucionB, "89.90", p.transaccionId, "pendiente"],
    ]);
    const [suma] = await db()
      .select({ total: sql<string>`sum(${pagoPasarela.monto})::text` })
      .from(pagoPasarela)
      .where(and(eq(pagoPasarela.pedidoWebId, p.id), eq(pagoPasarela.tipo, "devolucion")));
    expect(suma?.total).toBe("289.80");
    // Ya se devolvió todo lo cobrado: la pasarela ya no se ofrece.
    const despues = await buscarVentaParaDevolver(pos.encargada1, {
      serie: serieVenta,
      correlativo: correlativoVenta,
    });
    expect(despues.reembolsoPasarela).toBe(false);
  });

  it("0041: una tercera devolución que pase lo cobrado se rechaza (tope en la base)", async () => {
    const restriccion = await restriccionDe(
      db().insert(pagoPasarela).values({
        proveedor: "izipay",
        pedidoWebId: p.id,
        tipo: "devolucion",
        transaccionId: p.transaccionId,
        estado: "pendiente",
        monto: "0.01",
        moneda: "PEN",
      }),
    );
    expect(restriccion).toBe("pago_pasarela_devolucion_tope");
    expect(await devolucionesPasarela(p.id)).toHaveLength(2);
  });
});

describe("0041: devoluciones por la pasarela del mismo cobro, a la vez y con su origen", () => {
  let token = "";
  let p: Pagado;
  let ventaId = "";
  let lineaB = "";

  beforeAll(async () => {
    ({ token } = await cajaLista());
    p = await pedidoPagado(
      [
        [A, 1, "199.90"],
        [B, 1, "89.90"],
      ],
      { envio: "0.00", total: "289.80" },
    );
    await despacharPedidoWeb(operaciones, p.id, { courier: "Olva", guia: "OL-41" }, null);
    ventaId = (await leerPedido(p.id)).ventaId ?? "";
    const lineas = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, ventaId));
    lineaB = lineas.find((l) => l.skuId === B)?.id ?? "";
  });

  it("una devolución completa retiene el cobro; la devolución en tienda que llega a la vez espera y se rechaza", async () => {
    // Primera transacción: pide la devolución completa (289.80) y tarda en confirmar.
    const primera = db().transaction(async (tx) => {
      await tx.insert(pagoPasarela).values({
        proveedor: "izipay",
        pedidoWebId: p.id,
        tipo: "devolucion",
        transaccionId: p.transaccionId,
        estado: "pendiente",
        monto: "289.80",
        moneda: "PEN",
      });
      await tx.execute(sql`select pg_sleep(1)`);
    });
    await esperar(300);
    // Segunda, mientras la primera sigue abierta: 1 B por la pasarela (89.90). Sin el candado del
    // cobro no vería la primera y la suma llegaría a 379.70.
    const segunda = codigoDe(
      registrarDevolucion(
        pos.encargada1,
        token,
        {
          ventaId,
          lineas: [{ ventaLineaId: lineaB, cantidad: 1 }],
          motivo: "cambio",
          condicionesConfirmadas: true,
          reembolso: { medio: "pasarela" },
        },
        null,
      ),
    );
    await primera;
    expect(await segunda).toBe("REEMBOLSO_PASARELA_EXCEDE_COBRO");
    expect((await devolucionesPasarela(p.id)).map((d) => d.monto)).toEqual(["289.80"]);
    // La devolución en tienda no quedó a medias: ni nota ni reingreso.
    expect(await db().select().from(devolucion).where(eq(devolucion.ventaId, ventaId))).toEqual([]);
  });

  it("la devolución completa sin origen es una sola por cobro (el worker la pide sin duplicar)", async () => {
    expect(
      await restriccionDe(
        db().insert(pagoPasarela).values({
          proveedor: "izipay",
          pedidoWebId: p.id,
          tipo: "devolucion",
          transaccionId: p.transaccionId,
          estado: "pendiente",
          monto: "289.80",
          moneda: "PEN",
        }),
      ),
    ).toBe("pago_pasarela_devolucion_completa_unica");
  });

  it("una devolución con origen debe coincidir con él: reembolso por la pasarela, monto y transacción", async () => {
    // 1 A vuelve como saldo de nota (sin pasarela): esa devolución no sirve de origen de una
    // devolución por la pasarela, aunque el monto y la transacción coincidan.
    const lineaA =
      (await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, ventaId))).find(
        (l) => l.skuId === A,
      )?.id ?? "";
    const conSaldo = await registrarDevolucion(
      pos.encargada1,
      token,
      {
        ventaId,
        lineas: [{ ventaLineaId: lineaA, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    expect(conSaldo.saldoVenceEn).not.toBeNull();
    const deCaja = { id: conSaldo.devolucionId };
    expect(deCaja).toBeDefined();
    expect(
      await restriccionDe(
        db().insert(pagoPasarela).values({
          proveedor: "izipay",
          pedidoWebId: p.id,
          tipo: "devolucion",
          transaccionId: p.transaccionId,
          estado: "pendiente",
          monto: "199.90",
          moneda: "PEN",
          devolucionId: deCaja.id,
        }),
      ),
    ).toBe("pago_pasarela_devolucion_origen");
  });
});

describe("avisos del encabezado (DW-01, DW-02, DW-04)", () => {
  it("cada quien ve lo que puede despachar o entregar; el admin, los pagos a revisar", async () => {
    await pedidoPagado([[B, 1, "89.90"]], { envio: "10.00", total: "99.90" });
    await pedidoPagado([[S, 1, "59.90"]], { envio: "10.00", total: "69.90" });
    await pedidoPagado([[R, 1, "49.90"]], { envio: "0.00", total: "49.90" }, recojoTda2());

    const deOperaciones = await avisosPedidosWeb(operaciones);
    expect(deOperaciones?.porDespachar.some((x) => x.tipo === "despacho")).toBe(true);
    // Solo el central: nada de tiendas ni recojos.
    const [central] = await db()
      .select({ id: local.id })
      .from(local)
      .where(eq(local.codigo, "CEN"));
    expect(deOperaciones?.porDespachar.every((x) => x.localId === central?.id)).toBe(true);
    expect(deOperaciones?.pagosARevisar).toBeNull();

    const deVendedoraTda1 = await avisosPedidosWeb(vendedoraTda1);
    expect(deVendedoraTda1?.porDespachar.every((x) => x.localId === tda1)).toBe(true);
    expect(deVendedoraTda1?.porDespachar.some((x) => x.tipo === "despacho")).toBe(true);

    const deVendedoraTda2 = await avisosPedidosWeb(pos.vendedora);
    expect(
      deVendedoraTda2?.porDespachar.some((x) => x.tipo === "recojo" && x.localId === pos.tienda2),
    ).toBe(true);
    expect(deVendedoraTda2?.porDespachar.every((x) => x.localId === pos.tienda2)).toBe(true);

    const delAdmin = await avisosPedidosWeb(pos.admin);
    expect(delAdmin?.pagosARevisar).toEqual(expect.any(Number));
    expect(delAdmin?.devolucionesFallidas).toEqual(expect.any(Number));

    expect(await avisosPedidosWeb(contador)).toBeNull();
  });
});
