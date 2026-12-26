// Cola pausada y avisos del encabezado contra PostgreSQL (docs/modulos/facturacion.md, sección 8,
// puntos 4 y 5; entrega E2b). El proveedor es el doble programable: nunca llama a Nubefact.
//
// La cola es una sola fila para toda la base: estas pruebas la dejan siempre reanudada al terminar,
// para no frenar al worker de un `pnpm dev` ni a otras pruebas.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { registroAuditoria } from "@aspire/db/schema";
import { desc, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { AHORA, falloGuia, proveedorDeGuias, transferenciaA, trasladoHoy } from "../pruebas/guias";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { crearProveedorDePrueba, falla, sunat } from "../pruebas/proveedor";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  leerComprobante,
  listarComprobantes,
  reintentarComprobante,
} from "./servicio-comprobantes";
import { avisosFacturacion, leerEstadoCola, pausarCola, reanudarCola } from "./servicio-cola";
import { emitirEnCaja, listarPorConciliar, procesarComprobante } from "./servicio-envio";
import { procesarGuia } from "./servicio-envio-guia";
import { emitirGuia } from "./servicio-guias";

let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;
let contador: ActorConDatos;
let encargadaTda1: ActorConDatos;
let token: string;
let skuId: string;
const inicio = new Date();

beforeAll(async () => {
  ({ admin, encargada1, vendedora } = await prepararPos("it.cola"));
  contador = await actorDemo("demo.contador");
  encargadaTda1 = await actorDemo("demo.encargada");
  ({ token } = await cajaLista());
  skuId = await skuConStock({ precio: "30.00", stock: 50, costo: "10" });
});

afterEach(async () => {
  await reanudarCola(admin, {});
});

afterAll(async () => {
  await reanudarCola(admin, {});
  await cerrarDb();
});

const vender = () => registrarVenta(vendedora, token, ventaSimple(skuId, 1, "30"), null);
const enDias = (dias: number) => new Date(Date.now() + dias * 24 * 3600 * 1000);

/** Una venta cuyo envío Nubefact rechaza por la cuenta (código 10: token): `pausar_cola`. */
async function detenidoPorLaCuenta() {
  const p = crearProveedorDePrueba();
  const v = await vender();
  p.programar("emitir", falla({ tipo: "nubefact", codigo: 10 }));
  const r = await procesarComprobante(v.comprobanteId, {
    proveedor: p.proveedor,
    origen: "worker",
  });
  expect(r.siguiente).toEqual({ tipo: "detenido", motivo: "pausar_cola" });
  return v;
}

async function auditoriaDeLaCola() {
  return obtenerDb()
    .select()
    .from(registroAuditoria)
    .where(eq(registroAuditoria.entidad, "cola_facturacion"))
    .orderBy(desc(registroAuditoria.fecha));
}

describe("pausar y reanudar", () => {
  it("pausar guarda el motivo, el comprobante y la hora, y queda en la auditoría", async () => {
    const { comprobanteId } = await detenidoPorLaCuenta();
    const antes = new Date();
    expect(await pausarCola({ comprobanteId, motivo: "pausar_cola" })).toBe(true);

    const estado = await leerEstadoCola();
    expect(estado).toMatchObject({ pausada: true, motivo: "pausar_cola", comprobanteId });
    expect(estado.pausadaEn?.getTime()).toBeGreaterThanOrEqual(antes.getTime() - 1000);

    const [ultima] = await auditoriaDeLaCola();
    expect(ultima).toMatchObject({ usuarioId: null, accion: "modificar" });
    expect(ultima?.despues).toMatchObject({ pausada: true, motivo: "pausar_cola" });
  });

  it("pausar dos veces no pisa el primer motivo ni la primera hora", async () => {
    const primero = await detenidoPorLaCuenta();
    const segundo = await detenidoPorLaCuenta();
    expect(await pausarCola({ comprobanteId: primero.comprobanteId, motivo: "pausar_cola" })).toBe(
      true,
    );
    const { pausadaEn } = await leerEstadoCola();
    expect(await pausarCola({ comprobanteId: segundo.comprobanteId, motivo: "pausar_cola" })).toBe(
      false,
    );
    expect(await leerEstadoCola()).toMatchObject({
      pausada: true,
      comprobanteId: primero.comprobanteId,
      pausadaEn,
    });
  });

  it("solo el admin reanuda; queda quién y cuándo, y en la auditoría", async () => {
    const { comprobanteId } = await detenidoPorLaCuenta();
    await pausarCola({ comprobanteId, motivo: "pausar_cola" });
    for (const actor of [contador, encargada1, vendedora]) {
      expect(await codigoDe(reanudarCola(actor, {}))).toBe("NO_AUTORIZADO");
    }
    expect((await leerEstadoCola()).pausada).toBe(true);

    expect(await reanudarCola(admin, { ip: "10.0.0.7" })).toBe(true);
    const estado = await leerEstadoCola();
    expect(estado).toMatchObject({ pausada: false, motivo: "pausar_cola", reanudadaPor: admin.id });
    expect(estado.reanudadaEn).not.toBeNull();

    const [ultima] = await auditoriaDeLaCola();
    expect(ultima).toMatchObject({ usuarioId: admin.id, accion: "modificar", ip: "10.0.0.7" });
    expect(ultima?.antes).toMatchObject({ pausada: true });
    expect(ultima?.despues).toMatchObject({ pausada: false });
  });

  it("reanudar una cola que no está pausada no hace nada", async () => {
    const antes = (await auditoriaDeLaCola()).length;
    expect(await reanudarCola(admin, {})).toBe(false);
    expect(await auditoriaDeLaCola()).toHaveLength(antes);
  });
});

describe("la caja y el reintento manual también pausan (revisión 2026-12-23, casos 1 a 6)", () => {
  const BAJA_DE_OFICIO = "Su estado y condición en la SUNAT son 'BAJA DE OFICIO'";

  it("1: la caja cobra y Nubefact responde 21 del emisor: se detiene y la cola se pausa", async () => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", falla({ tipo: "nubefact", codigo: 21, detalle: BAJA_DE_OFICIO }));
    const v = await vender();
    const r = await emitirEnCaja(v.comprobanteId, { proveedor: p.proveedor, timeoutMs: 5_000 });
    expect(r.siguiente).toEqual({ tipo: "detenido", motivo: "pausar_cola" });
    expect(await leerEstadoCola()).toMatchObject({
      pausada: true,
      motivo: "pausar_cola",
      comprobanteId: v.comprobanteId,
    });
  });

  it("2: la caja cobra y SUNAT rechaza con 2010: queda rechazado y la cola se pausa", async () => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", sunat("rechazado_cuenta"));
    const v = await vender();
    const r = await emitirEnCaja(v.comprobanteId, { proveedor: p.proveedor });
    expect(r).toMatchObject({
      estado: "rechazado",
      siguiente: { tipo: "detenido", motivo: "pausar_cola" },
    });
    expect(await leerEstadoCola()).toMatchObject({ pausada: true, comprobanteId: v.comprobanteId });
  });

  it("3: con la cola pausada la caja no llama; al reanudar, el worker lo envía", async () => {
    const pausa = await detenidoPorLaCuenta();
    await pausarCola({ comprobanteId: pausa.comprobanteId, motivo: "pausar_cola" });
    const p = crearProveedorDePrueba();
    const v = await vender();
    const r = await emitirEnCaja(v.comprobanteId, { proveedor: p.proveedor });
    expect(r).toMatchObject({ estado: "pendiente", siguiente: { tipo: "cola_pausada" } });
    expect(p.llamadas).toHaveLength(0);

    await reanudarCola(admin, {});
    const despues = await procesarComprobante(v.comprobanteId, {
      proveedor: p.proveedor,
      origen: "worker",
    });
    expect(despues.estado).toBe("aceptado");
  });

  it("4: con la cola pausada el reintento manual sí llama, y la cola sigue pausada", async () => {
    const pausa = await detenidoPorLaCuenta();
    await pausarCola({ comprobanteId: pausa.comprobanteId, motivo: "pausar_cola" });
    const p = crearProveedorDePrueba();
    const r = await reintentarComprobante(admin, pausa.comprobanteId, { proveedor: p.proveedor });
    expect(r.estado).toBe("aceptado");
    expect(p.llamadas).toHaveLength(1);
    expect((await leerEstadoCola()).pausada).toBe(true);
  });

  it("5: la caja cobra y el problema es del documento (20): se detiene y la cola sigue", async () => {
    const p = crearProveedorDePrueba();
    p.programar("emitir", falla({ tipo: "nubefact", codigo: 20 }));
    const v = await vender();
    const r = await emitirEnCaja(v.comprobanteId, { proveedor: p.proveedor });
    expect(r.siguiente).toEqual({ tipo: "detenido", motivo: "corregir" });
    expect((await leerEstadoCola()).pausada).toBe(false);
  });

  it("6: ya pausada, otro problema de la cuenta conserva el primer motivo, comprobante y hora", async () => {
    const primero = await detenidoPorLaCuenta();
    await pausarCola({ comprobanteId: primero.comprobanteId, motivo: "pausar_cola" });
    const { pausadaEn } = await leerEstadoCola();
    const segundo = await vender();
    const p = crearProveedorDePrueba();
    p.programar("emitir", falla({ tipo: "nubefact", codigo: 10 }));
    const r = await reintentarComprobante(admin, segundo.comprobanteId, { proveedor: p.proveedor });
    expect(r.siguiente).toEqual({ tipo: "detenido", motivo: "pausar_cola" });
    expect(await leerEstadoCola()).toMatchObject({
      pausada: true,
      comprobanteId: primero.comprobanteId,
      pausadaEn,
    });
  });
});

describe("al reanudar, los detenidos por la cuenta vuelven solos (Andrés, 2026-11-28)", () => {
  it("vuelven a la revisión del worker y salen de «Por revisar»; los demás detenidos no", async () => {
    const porLaCuenta = await detenidoPorLaCuenta();
    const p = crearProveedorDePrueba();
    const porElDocumento = await vender();
    p.programar("emitir", falla({ tipo: "nubefact", codigo: 20 }));
    await procesarComprobante(porElDocumento.comprobanteId, {
      proveedor: p.proveedor,
      origen: "worker",
    });

    const revisar = async () =>
      (await listarPorConciliar({ ahora: enDias(1), minutos: 0, creadosDesde: inicio })).map(
        (c) => c.comprobanteId,
      );
    expect(await revisar()).not.toContain(porLaCuenta.comprobanteId);

    await pausarCola({ comprobanteId: porLaCuenta.comprobanteId, motivo: "pausar_cola" });
    await reanudarCola(admin, {});

    const despues = await revisar();
    expect(despues).toContain(porLaCuenta.comprobanteId);
    expect(despues).not.toContain(porElDocumento.comprobanteId);

    const porRevisar = await listarComprobantes(admin, {
      estado: "por_revisar",
      numero: porLaCuenta.serie,
    });
    expect(porRevisar.map((c) => c.id)).not.toContain(porLaCuenta.comprobanteId);
    expect(porRevisar.map((c) => c.id)).toContain(porElDocumento.comprobanteId);
    expect((await leerComprobante(admin, porLaCuenta.comprobanteId)).detenido).toBeNull();
    expect((await leerComprobante(admin, porElDocumento.comprobanteId)).detenido).toBe("corregir");
  });

  it("si la cuenta sigue mal y vuelve a fallar después de reanudar, queda detenido otra vez", async () => {
    const v = await detenidoPorLaCuenta();
    await pausarCola({ comprobanteId: v.comprobanteId, motivo: "pausar_cola" });
    await reanudarCola(admin, {});
    const p = crearProveedorDePrueba();
    p.programar("emitir", falla({ tipo: "nubefact", codigo: 10 }));
    await procesarComprobante(v.comprobanteId, { proveedor: p.proveedor, origen: "worker" });
    expect((await leerComprobante(admin, v.comprobanteId)).detenido).toBe("pausar_cola");
  });
});

describe("avisos del encabezado", () => {
  it("la vendedora no tiene avisos", async () => {
    expect(await avisosFacturacion(vendedora)).toBeNull();
  });

  it("cuenta los por revisar de los últimos 30 días según la tienda de quien mira", async () => {
    const antesTda1 = (await avisosFacturacion(encargadaTda1))?.porRevisar;
    await detenidoPorLaCuenta();

    const deAdmin = await avisosFacturacion(admin);
    const deContador = await avisosFacturacion(contador);
    const deEncargada = await avisosFacturacion(encargada1);
    expect(deAdmin?.porRevisar).toBeGreaterThanOrEqual(1);
    expect(deContador?.porRevisar).toBeGreaterThanOrEqual(1);
    expect(deEncargada?.porRevisar).toBeGreaterThanOrEqual(1);
    // Las pruebas venden solo en TDA2: la encargada de TDA1 no ve el detenido.
    expect((await avisosFacturacion(encargadaTda1))?.porRevisar).toBe(antesTda1);

    expect((await avisosFacturacion(admin, { ahora: enDias(29) }))?.porRevisar).toBeGreaterThan(0);
    expect((await avisosFacturacion(admin, { ahora: enDias(31) }))?.porRevisar).toBe(0);
  });

  it("muestra la cola pausada a quien ve los avisos; solo el admin puede reanudar", async () => {
    expect((await avisosFacturacion(admin))?.colaPausada).toBeNull();
    const v = await detenidoPorLaCuenta();
    await pausarCola({ comprobanteId: v.comprobanteId, motivo: "pausar_cola" });

    const deAdmin = await avisosFacturacion(admin);
    expect(deAdmin?.colaPausada).toMatchObject({ motivo: "pausar_cola" });
    expect(deAdmin?.puedeReanudar).toBe(true);
    for (const actor of [contador, encargada1]) {
      const avisos = await avisosFacturacion(actor);
      expect(avisos?.colaPausada).not.toBeNull();
      expect(avisos?.puedeReanudar).toBe(false);
    }
  });
});

describe("la misma cola para las guías de remisión (13.8)", () => {
  beforeAll(() => {
    process.env.GUIA_REMISION_DESDE = "2026-01-01";
  });
  afterAll(() => {
    delete process.env.GUIA_REMISION_DESDE;
  });
  const emitir = (transferenciaId: string, doble: ReturnType<typeof proveedorDeGuias>) =>
    emitirGuia(
      admin,
      { transferenciaId, traslado: trasladoHoy() },
      { proveedor: doble.proveedor, ip: null, ahora: AHORA },
    );

  it("GR-32: el problema de la cuenta en una guía pausa la cola y tampoco salen comprobantes", async () => {
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias({
      emitir: [falloGuia(21, "Su estado y condición en la SUNAT son 'BAJA DE OFICIO'")],
    });
    const r = await emitir(tr.id, doble);
    expect(r.siguiente).toEqual({ tipo: "detenido", motivo: "pausar_cola" });
    expect(await leerEstadoCola()).toMatchObject({
      pausada: true,
      motivo: "pausar_cola",
      comprobanteId: null,
      guiaRemisionId: r.guiaId,
    });
    expect((await avisosFacturacion(admin))?.colaPausada?.comprobante).toBe(r.numero);
    const p = crearProveedorDePrueba();
    const v = await vender();
    expect((await emitirEnCaja(v.comprobanteId, { proveedor: p.proveedor })).siguiente).toEqual({
      tipo: "cola_pausada",
    });

    // Al reanudar, la guía vuelve sola a la lista del worker, como los comprobantes.
    await reanudarCola(admin, {});
    const despues = await procesarGuia(r.guiaId, {
      proveedor: doble.proveedor,
      origen: "worker",
      ahora: AHORA,
    });
    expect(despues.estado).toBe("enviado");
  });

  it("GR-32: el rechazo 2010 de SUNAT cierra la guía y también pausa", async () => {
    const tr = await transferenciaA(admin);
    const r = await emitir(tr.id, proveedorDeGuias({ emitir: [{ sunat_responsecode: "2010" }] }));
    expect(r.estado).toBe("rechazado");
    expect((await leerEstadoCola()).pausada).toBe(true);
  });

  it("GR-21: con la cola pausada no se gasta correlativo ni se llama a Nubefact", async () => {
    const v = await detenidoPorLaCuenta();
    await pausarCola({ comprobanteId: v.comprobanteId, motivo: "pausar_cola" });
    const tr = await transferenciaA(admin);
    const doble = proveedorDeGuias();
    expect(await codigoDe(emitir(tr.id, doble))).toBe("COLA_PAUSADA");
    expect(doble.llamadas).toEqual([]);
    await reanudarCola(admin, {});
    expect((await emitir(tr.id, doble)).numero).toBe(`${tr.origen.serie}-1`);
  });
});

describe("la tabla de la cola", () => {
  it("tiene una sola fila", async () => {
    const v = await detenidoPorLaCuenta();
    await pausarCola({ comprobanteId: v.comprobanteId, motivo: "pausar_cola" });
    await reanudarCola(admin, {});
    await pausarCola({ comprobanteId: v.comprobanteId, motivo: "pausar_cola" });
    // Pausar, reanudar y pausar otra vez reutiliza la misma fila (candado de la migración 0022).
    const filas = await obtenerDb().execute<{ n: number }>(
      sql`select count(*)::int as n from erp.cola_facturacion`,
    );
    expect(filas[0]?.n).toBe(1);
  });
});
