// El detalle del pedido web con lo que llega con el pago (entrega 5.2b): de dónde sale, el pago,
// el comprobante con sus notas de crédito, el despacho y los plazos del recojo. Solo lecturas.
// El pedido lo crea la API (rol `aspire_api`) y lo paga el worker, como en producción. Se corre
// con `pnpm test:integracion`.
import { solicitudPedido } from "@aspire/contratos";
import { cerrarDb, leerUrlApi, obtenerDb } from "@aspire/db";
import { local, outbox, pedidoWeb, sku } from "@aspire/db/schema";
import { crearSimulador } from "@aspire/pasarela/simulador";
import { and, eq, inArray } from "drizzle-orm";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso/permisos";
import type { ActorConDatos } from "../acceso/servicio";
import { listarCategorias, listarColores, listarGruposTalla } from "../catalogo/maestros";
import { crearProducto } from "../catalogo/productos";
import { publicarEnWeb } from "../catalogo/publicacion-web";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { actorDemo } from "../pruebas/integracion";
import { prepararPos, type ContextoPos } from "../pruebas/pos";
import { cancelacionRecojoEn, recordatorioRecojoEn } from "./pago-web";
import { obtenerPedidoWeb } from "./servicio-bandeja-web";
import { cancelarPedidoWebPagado, despacharPedidoWeb } from "./servicio-despacho-web";
import { procesarAvisoPago, registrarAvisoPasarela } from "./servicio-pago-web";
import { crearPedidoWeb } from "./servicio-pedido-web";
import { crearTokenServicio, desactivarTokenServicio } from "./servicio-tokens";

const urlApp = process.env.DATABASE_URL;
const nombreToken = `detalle-web-${randomBytes(3).toString("hex")}`;
const sim = crearSimulador();
const db = () => obtenerDb();

let pos: ContextoPos;
let operaciones: ActorConDatos;
let contador: ActorConDatos;
let tokenId = "";
let skuId = "";
const usadas = new Set<string>();

async function comoApp() {
  await cerrarDb();
  process.env.DATABASE_URL = urlApp;
}
async function comoApi() {
  await cerrarDb();
  process.env.DATABASE_URL = leerUrlApi();
}

async function productoConStock(): Promise<string> {
  const actor = pos.admin;
  const grupo = (await listarGruposTalla(actor)).find((g) => g.tallas.some((t) => t.activo));
  const color = (await listarColores(actor)).find((c) => c.activo);
  const hoja = (await listarCategorias(actor))
    .filter((c) => c.activo)
    .flatMap((c) => (c.hijas.length > 0 ? c.hijas.filter((h) => h.activo) : [c]))[0];
  if (!grupo || !color || !hoja) throw new Error("Faltan datos base: corre pnpm db:seed:demo.");
  const codigo = `DT${randomBytes(5).toString("hex").toUpperCase()}`;
  const talla = grupo.tallas.find((t) => t.activo);
  const id = await crearProducto(
    actor,
    {
      codigo,
      nombre: `Producto detalle ${codigo}`,
      descripcion: null,
      categoriaId: hoja.id,
      marcaId: null,
      grupoTallaId: grupo.id,
      tallaIds: talla ? [talla.id] : [],
      colorIds: [color.id],
      generarCodigos: true,
      precioBase: "89.90",
    },
    null,
  );
  await publicarEnWeb(actor, id, true, null);
  const [fila] = await db()
    .select({ id: sku.id, codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.productoId, id));
  if (!fila) throw new Error("Falta el SKU.");
  usadas.add(id);
  usadas.add(fila.id);
  for (const codigoLocal of ["CEN", "TDA2"]) {
    await cargarStockDePrueba({
      codigoSku: fila.codigo,
      codigoLocal,
      cantidad: 20,
      costo: "40.00",
      creadoPor: "demo.operaciones",
      aprobadoPor: "demo.admin",
    });
  }
  return fila.id;
}

/** Crea el pedido como la API y lo paga como el worker (cobro con proveedor `izipay`). */
async function pedidoPagado(entrega: unknown, envio: string, total: string) {
  const creado = new Date();
  const pagadoEn = new Date(creado.getTime() + 60_000);
  const s = solicitudPedido.parse({
    pedido_tienda_id: randomUUID(),
    lineas: [{ sku_id: skuId, cantidad: 1, precio_unitario_esperado: "89.90" }],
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
    costo_envio_esperado: envio,
    total_esperado: total,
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
  const campos = sim.avisoDe(r.cuerpo.pedido_id, {
    origen: "ipn",
    montoCentimos: Math.round(Number(p.total) * 100),
    transaccionId: randomUUID().replaceAll("-", ""),
  });
  const v = sim.pasarela.verificarAviso(campos, "ipn");
  if (v.tipo !== "verificado") throw new Error("Firma inválida en el simulador.");
  await comoApi();
  const aviso = await registrarAvisoPasarela("izipay", v, { ahora: pagadoEn });
  await comoApp();
  if (aviso.tipo !== "registrado") throw new Error("El aviso no se guardó.");
  expect(await procesarAvisoPago(aviso.id, { ahora: pagadoEn })).toBe("pagado");
  return { id: p.id, pagadoEn };
}

beforeAll(async () => {
  pos = await prepararPos("it.detweb");
  operaciones = await actorDemo("demo.operaciones");
  contador = await actorDemo("demo.contador");
  tokenId = (await crearTokenServicio({ nombre: nombreToken })).id;
  skuId = await productoConStock();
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

describe("detalle del pedido web pagado (5.2b)", () => {
  it("un despacho pagado: origen central, pago, comprobante sin notas y sin despacho ni recojo", async () => {
    const p = await pedidoPagado(
      { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
      "10.00",
      "99.90",
    );
    const d = await obtenerPedidoWeb(operaciones, p.id);
    expect(d.estado).toBe("pagado");
    expect(d.origen.tipoLocal).toBe("almacen");
    expect(d.origen.localId).not.toBeNull();
    expect(d.localRecojoId).toBeNull();
    expect(d.pago?.pagadoEn.getTime()).toBe(p.pagadoEn.getTime());
    expect(d.comprobante).toMatchObject({
      tipo: "03",
      estadoSunat: "pendiente",
      porDarDeBaja: false,
      notasDeCredito: [],
    });
    expect(d.comprobante?.numero).toMatch(/^[A-Z0-9]{4}-\d+$/);
    expect(d.despacho).toBeNull();
    expect(d.recojo).toBeNull();
  });

  it("despachado trae courier, guía y quién; cancelado trae la nota de crédito", async () => {
    const p = await pedidoPagado(
      { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
      "10.00",
      "99.90",
    );
    await despacharPedidoWeb(operaciones, p.id, { courier: "Olva", guia: "OL-1" }, null);
    const d = await obtenerPedidoWeb(operaciones, p.id);
    expect(d.estado).toBe("despachado");
    expect(d.despacho).toMatchObject({
      courier: "Olva",
      guia: "OL-1",
      despachadoPorNombre: operaciones.nombre,
    });

    const q = await pedidoPagado(
      { tipo: "despacho", direccion: "Av. Larco 123", ubigeo: "150122" },
      "10.00",
      "99.90",
    );
    await cancelarPedidoWebPagado(pos.admin, q.id, { motivo: "Prueba" }, null);
    const c = await obtenerPedidoWeb(pos.admin, q.id);
    expect(c.estado).toBe("cancelado");
    expect(c.comprobante?.notasDeCredito).toHaveLength(1);
    expect(c.comprobante?.notasDeCredito[0]?.numero).toMatch(/^[A-Z0-9]{4}-\d+$/);
  });

  it("un recojo pagado trae el local de recojo y los plazos de los días 5 y 7", async () => {
    const p = await pedidoPagado({ tipo: "recojo", local_id: pos.tienda2 }, "0.00", "89.90");
    const d = await obtenerPedidoWeb(operaciones, p.id);
    expect(d.localRecojoId).toBe(pos.tienda2);
    expect(d.recojo).toEqual({
      cancelaEn: cancelacionRecojoEn(p.pagadoEn),
      recordatorioEn: recordatorioRecojoEn(p.pagadoEn),
      recordatorioEnviadoEn: null,
    });
    const [t] = await db()
      .select({ tipo: local.tipo })
      .from(local)
      .where(eq(local.id, pos.tienda2));
    expect(t?.tipo).toBe("tienda");
  });

  it("el contador no ve el detalle", async () => {
    const p = await pedidoPagado({ tipo: "recojo", local_id: pos.tienda2 }, "0.00", "89.90");
    await expect(obtenerPedidoWeb(contador, p.id)).rejects.toBeInstanceOf(ErrorNoAutorizado);
  });
});
