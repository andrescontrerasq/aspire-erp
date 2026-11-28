// «Comprobantes» contra PostgreSQL (docs/modulos/facturacion.md, sección 8, E2): quién ve la
// lista, el orden (primero lo que hay que revisar), los filtros, el detalle con sus intentos y el
// reintento manual con su auditoría. El proveedor es el doble programable: nunca llama a Nubefact.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { registroAuditoria } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { crearProveedorDePrueba, falla, sunat } from "../pruebas/proveedor";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  leerComprobante,
  listarComprobantes,
  reintentarComprobante,
} from "./servicio-comprobantes";
import { procesarComprobante } from "./servicio-envio";

let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;
let contador: ActorConDatos;
let encargadaTda1: ActorConDatos;
let token: string;
let skuId: string;

beforeAll(async () => {
  ({ admin, encargada1, vendedora } = await prepararPos("it.cpbt"));
  contador = await actorDemo("demo.contador");
  encargadaTda1 = await actorDemo("demo.encargada");
  ({ token } = await cajaLista());
  skuId = await skuConStock({ precio: "30.00", stock: 50, costo: "10" });
});

afterAll(async () => {
  await cerrarDb();
});

const vender = () => registrarVenta(vendedora, token, ventaSimple(skuId, 1, "30"), null);
/** La serie de boletas de la caja de estas pruebas: acota la lista a lo vendido aquí. */
let serieBoletas = "";
async function venderYAnotar() {
  const v = await vender();
  serieBoletas = v.serie;
  return v;
}
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());

describe("quién ve la lista", () => {
  it("la vendedora no entra: ve el estado en Ventas del turno", async () => {
    expect(await codigoDe(listarComprobantes(vendedora, {}))).toBe("NO_AUTORIZADO");
  });

  it("la encargada ve los de su tienda y no los de otra", async () => {
    const { comprobanteId } = await venderYAnotar();
    const suyos = await listarComprobantes(encargada1, { desde: hoy(), numero: serieBoletas });
    expect(suyos.some((c) => c.id === comprobanteId)).toBe(true);
    const deOtra = await listarComprobantes(encargadaTda1, { desde: hoy(), numero: serieBoletas });
    expect(deOtra.some((c) => c.id === comprobanteId)).toBe(false);
    expect(await codigoDe(leerComprobante(encargadaTda1, comprobanteId))).toBe("NO_AUTORIZADO");
  });

  it("el contador ve todas las tiendas", async () => {
    const { comprobanteId } = await venderYAnotar();
    const todos = await listarComprobantes(contador, { desde: hoy(), numero: serieBoletas });
    expect(todos.some((c) => c.id === comprobanteId)).toBe(true);
  });
});

describe("orden y filtros", () => {
  it("primero detenidos y rechazados, luego en proceso del más viejo, al final los demás", async () => {
    const p = crearProveedorDePrueba();
    const enProceso1 = await venderYAnotar();
    const enProceso2 = await venderYAnotar();
    const aceptado = await venderYAnotar();
    await procesarComprobante(aceptado.comprobanteId, { proveedor: p.proveedor, origen: "worker" });
    const rechazado = await venderYAnotar();
    p.programar("emitir", sunat("rechazado"));
    await procesarComprobante(rechazado.comprobanteId, {
      proveedor: p.proveedor,
      origen: "worker",
    });
    const detenido = await venderYAnotar();
    p.programar("emitir", falla({ tipo: "nubefact", codigo: 20 }));
    await procesarComprobante(detenido.comprobanteId, { proveedor: p.proveedor, origen: "worker" });

    const ids = [enProceso1, enProceso2, aceptado, rechazado, detenido].map((v) => v.comprobanteId);
    const lista = (await listarComprobantes(admin, { desde: hoy(), numero: serieBoletas })).filter(
      (c) => ids.includes(c.id),
    );
    const orden = lista.map((c) => c.id);
    // Los dos por revisar (en cualquier orden entre ellos) van antes que todo lo demás.
    expect(new Set(orden.slice(0, 2))).toEqual(
      new Set([rechazado.comprobanteId, detenido.comprobanteId]),
    );
    expect(orden.slice(2)).toEqual([
      enProceso1.comprobanteId,
      enProceso2.comprobanteId,
      aceptado.comprobanteId,
    ]);
    const filaDetenida = lista.find((c) => c.id === detenido.comprobanteId);
    expect(filaDetenida).toMatchObject({ estado: "en_proceso", detenido: "corregir" });
    expect(filaDetenida?.ultimoMensaje).toBeTruthy();

    const porRevisar = await listarComprobantes(admin, {
      desde: hoy(),
      estado: "por_revisar",
      numero: serieBoletas,
    });
    expect(porRevisar.map((c) => c.id)).toEqual(
      expect.arrayContaining([rechazado.comprobanteId, detenido.comprobanteId]),
    );
    expect(porRevisar.some((c) => c.id === aceptado.comprobanteId)).toBe(false);
    const aceptados = await listarComprobantes(admin, {
      desde: hoy(),
      estado: "aceptado",
      numero: serieBoletas,
    });
    expect(aceptados.some((c) => c.id === aceptado.comprobanteId)).toBe(true);
    expect(aceptados.some((c) => c.id === enProceso1.comprobanteId)).toBe(false);
  });

  it("filtra por tipo, fecha de emisión y número", async () => {
    const { comprobanteId, serie, correlativo } = await venderYAnotar();
    const exacto = await listarComprobantes(admin, { numero: `${serie}-${String(correlativo)}` });
    expect(exacto.map((c) => c.id)).toEqual([comprobanteId]);
    expect(
      (await listarComprobantes(admin, { tipo: "01", desde: hoy() })).some(
        (c) => c.id === comprobanteId,
      ),
    ).toBe(false);
    expect(
      (await listarComprobantes(admin, { hasta: "2020-01-01" })).some(
        (c) => c.id === comprobanteId,
      ),
    ).toBe(false);
  });
});

describe("detalle y reintento manual", () => {
  it("muestra cada intento y solo admin o contador pueden reintentar", async () => {
    const p = crearProveedorDePrueba();
    const { comprobanteId } = await venderYAnotar();
    p.programar("emitir", falla({ tipo: "nubefact", codigo: 20 }));
    await procesarComprobante(comprobanteId, { proveedor: p.proveedor, origen: "worker" });

    const visto = await leerComprobante(encargada1, comprobanteId);
    expect(visto.detenido).toBe("corregir");
    expect(visto.intentos).toHaveLength(1);
    expect(visto.intentos[0]).toMatchObject({
      operacion: "emitir",
      origen: "worker",
      exito: false,
    });
    expect(visto.puedeReintentar).toBe(false);
    expect(
      await codigoDe(reintentarComprobante(encargada1, comprobanteId, { proveedor: p.proveedor })),
    ).toBe("NO_AUTORIZADO");

    expect((await leerComprobante(contador, comprobanteId)).puedeReintentar).toBe(true);
    const r = await reintentarComprobante(admin, comprobanteId, { proveedor: p.proveedor });
    expect(r.estado).toBe("aceptado");

    const despues = await leerComprobante(admin, comprobanteId);
    expect(despues.estado).toBe("aceptado");
    expect(despues.detenido).toBeNull();
    expect(despues.puedeReintentar).toBe(false);
    expect(despues.intentos[0]).toMatchObject({
      origen: "manual",
      solicitadoPor: admin.nombre,
      exito: true,
    });
    const auditoria = await obtenerDb()
      .select()
      .from(registroAuditoria)
      .where(
        and(
          eq(registroAuditoria.entidad, "comprobante"),
          eq(registroAuditoria.entidadId, comprobanteId),
        ),
      );
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({ usuarioId: admin.id, accion: "modificar" });
  });

  it("un comprobante terminado no se reintenta", async () => {
    const p = crearProveedorDePrueba();
    const { comprobanteId } = await venderYAnotar();
    await procesarComprobante(comprobanteId, { proveedor: p.proveedor, origen: "worker" });
    expect(
      await codigoDe(reintentarComprobante(admin, comprobanteId, { proveedor: p.proveedor })),
    ).toBe("COMPROBANTE_TERMINADO");
  });
});
