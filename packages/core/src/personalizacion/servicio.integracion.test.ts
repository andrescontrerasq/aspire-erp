// Servicios de personalización contra PostgreSQL (docs/modulos/personalizacion.md, entrega
// 10.1c2): registrar con adelanto, taller, entrega con regularización, cancelación y abandono.
// Usa la tienda TDA2 con usuarios propios (it.pz.*). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  almacen,
  cliente,
  comprobante,
  devolucion,
  existencia,
  movimientoKardex,
  pedidoPersonalizacion,
  pedidoPersonalizacionEvento,
  proveedor,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import type { DocumentoNubefact } from "../facturacion/documento";
import { procesarComprobante } from "../facturacion/servicio-envio";
import { crearProveedorDePrueba } from "../pruebas/proveedor";
import { ventasDelTurnoParaArqueo } from "../ventas/turno-ventas";
import { actorDemo, codigoDe, rucAlAzar } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, stockDe } from "../pruebas/pos";

import { listarPedidosPersonalizacion, verPedidoPersonalizacion } from "./consultas";
import { reportePersonalizacion } from "./servicio-lectura";
import {
  abandonarPedidoPersonalizacion,
  cancelarPedidoPersonalizacion,
  corregirCostoSublimado,
  crearTarifa,
  editarTarifa,
  entregarPedidoPersonalizacion,
  enviarAlTaller,
  recibirDelTaller,
  registrarPedidoPersonalizacion,
  rehacerEnTaller,
  type DatosRegistroPedido,
} from "./servicio";

const db = () => obtenerDb();
const sufijo = () => randomBytes(3).toString("hex").toUpperCase();
const DIA = 24 * 60 * 60 * 1000;

let admin: ActorConDatos;
let encargada: ActorConDatos;
let vendedora: ActorConDatos;
let tienda2: string;
let tarifaId: string;
let tallerId: string;

async function clienteDePrueba(telefono: string | null = "987654321"): Promise<string> {
  const dni = String(Math.floor(10_000_000 + Math.random() * 89_999_999));
  const [fila] = await db()
    .insert(cliente)
    .values({
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: `Cliente PZ ${dni}`,
      telefono,
      createdBy: admin.id,
    })
    .returning({ id: cliente.id });
  if (!fila) throw new Error("No se creó el cliente.");
  return fila.id;
}

/** Polo S/ 59.90 (costo S/ 20) + sublimado S/ 25.00 = S/ 84.90; mínimo de adelanto S/ 42.50. */
function pedido(
  clienteId: string,
  skuId: string,
  adelanto = "45.00",
  pagos: DatosRegistroPedido["pagos"] = [{ medio: "efectivo", monto: "50.00" }],
): DatosRegistroPedido {
  return {
    clienteId,
    tipoComprobante: "03",
    vendedoraId: null,
    lineas: [
      { tipo: "prenda_stock", skuId, cantidad: 1, detalle: "Nombre «Ana» en la espalda" },
      { tipo: "servicio", tarifaId, cantidad: 1 },
    ],
    adelanto,
    pagos,
  };
}

async function stockPersonalizacion(skuId: string): Promise<number> {
  const [fila] = await db()
    .select({ cantidad: existencia.cantidad })
    .from(existencia)
    .innerJoin(almacen, eq(almacen.id, existencia.almacenId))
    .where(
      and(
        eq(existencia.skuId, skuId),
        eq(almacen.localId, tienda2),
        eq(almacen.tipo, "personalizacion"),
      ),
    );
  return fila?.cantidad ?? 0;
}

async function leerPedido(id: string) {
  const [p] = await db()
    .select()
    .from(pedidoPersonalizacion)
    .where(eq(pedidoPersonalizacion.id, id));
  if (!p) throw new Error("No hay pedido.");
  return p;
}

beforeAll(async () => {
  let tienda: string;
  ({ admin, encargada1: encargada, vendedora, tienda2: tienda } = await prepararPos("it.pz"));
  tienda2 = tienda;
  tarifaId = await crearTarifa(
    admin,
    { nombre: `Sublimado IT ${sufijo()}`, precio: "25.00" },
    null,
  );
  const [taller] = await db()
    .insert(proveedor)
    .values({ numeroDocumento: rucAlAzar(), razonSocial: `Taller IT ${sufijo()}` })
    .returning({ id: proveedor.id });
  tallerId = taller?.id ?? "";
});

afterAll(async () => {
  await cerrarDb();
});

describe("tarifas (PZ-P5)", () => {
  it("solo el admin las crea; el nombre no se repite y el precio va en décimos", async () => {
    const nombre = `Estampado IT ${sufijo()}`;
    expect(await codigoDe(crearTarifa(encargada, { nombre, precio: "10" }, null))).toBe(
      "NO_AUTORIZADO",
    );
    const id = await crearTarifa(admin, { nombre, precio: "10.00" }, null);
    expect(await codigoDe(crearTarifa(admin, { nombre, precio: "12.00" }, null))).toBe(
      "TARIFA_DUPLICADA",
    );
    expect(
      await codigoDe(editarTarifa(admin, id, { nombre, precio: "10.05", activo: true }, null)),
    ).toBe("PRECIO_INVALIDO");
    await editarTarifa(admin, id, { nombre, precio: "12.00", activo: false }, null);
  });
});

describe("registrar con adelanto", () => {
  it("cobra el adelanto con comprobante de anticipo y lleva la prenda al almacén Personalización", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 3, costo: "20" });
    const clienteId = await clienteDePrueba();

    const r = await registrarPedidoPersonalizacion(
      vendedora,
      token,
      pedido(clienteId, skuId),
      null,
    );
    expect(r).toMatchObject({ total: "84.90", adelanto: "45.00", saldo: "39.90", vuelto: "5.00" });
    expect(r.numero).toMatch(/^PZ-/);

    // PZ-21: la prenda sale de la tienda y entra al almacén de personalización.
    expect(await stockDe(skuId)).toBe(2);
    expect(await stockPersonalizacion(skuId)).toBe(1);
    const movs = await db()
      .select({ tipo: movimientoKardex.tipo, costo: movimientoKardex.costoUnitario })
      .from(movimientoKardex)
      .where(eq(movimientoKardex.skuId, skuId))
      .orderBy(asc(movimientoKardex.createdAt));
    expect(movs.map((m) => m.tipo)).toContain("salida_transferencia");
    expect(movs.find((m) => m.tipo === "ingreso_transferencia")?.costo).toMatch(/^20\.0+$/);

    // La venta de anticipo: una línea de anticipo, sin costo, y su comprobante.
    const [v] = await db().select().from(venta).where(eq(venta.id, r.ventaId));
    expect(v).toMatchObject({ tipo: "anticipo", total: "45.00" });
    const lineas = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, r.ventaId));
    expect(lineas).toHaveLength(1);
    expect(lineas[0]).toMatchObject({ tipo: "anticipo", total: "45.00", cantidad: 1 });
    const [c] = await db().select().from(comprobante).where(eq(comprobante.id, r.comprobanteId));
    expect(c).toMatchObject({ tipoDocumento: "03", total: "45.00", totalAnticipo: "0.00" });

    const p = await leerPedido(r.pedidoId);
    expect(p).toMatchObject({ estado: "registrado", total: "84.90", adelanto: "45.00" });
    const eventos = await db()
      .select({ accion: pedidoPersonalizacionEvento.accion })
      .from(pedidoPersonalizacionEvento)
      .where(eq(pedidoPersonalizacionEvento.pedidoId, r.pedidoId));
    expect(eventos.map((e) => e.accion)).toEqual(["registrar"]);
  });

  it("pide clienta con teléfono, adelanto mínimo y medios de caja", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 2, costo: "20" });
    const conTelefono = await clienteDePrueba();
    const sinTelefono = await clienteDePrueba(null);
    expect(
      await codigoDe(
        registrarPedidoPersonalizacion(vendedora, token, pedido(sinTelefono, skuId), null),
      ),
    ).toBe("CLIENTE_SIN_TELEFONO");
    expect(
      await codigoDe(
        registrarPedidoPersonalizacion(
          vendedora,
          token,
          pedido(conTelefono, skuId, "42.40", [{ medio: "efectivo", monto: "42.40" }]),
          null,
        ),
      ),
    ).toBe("ADELANTO_MENOR_AL_MINIMO");
    expect(
      await codigoDe(
        registrarPedidoPersonalizacion(
          vendedora,
          token,
          pedido(conTelefono, skuId, "84.90", [{ medio: "efectivo", monto: "90.00" }]),
          null,
        ),
      ),
    ).toBeUndefined();
    // Nada quedó a medias con los rechazos: solo el pedido válido movió stock.
    expect(await stockDe(skuId)).toBe(1);
  });
});

describe("taller y entrega", () => {
  it("entrega con el saldo: la venta final regulariza el adelanto y cuenta solo el saldo en caja", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 1, costo: "20" });
    const r = await registrarPedidoPersonalizacion(
      vendedora,
      token,
      pedido(await clienteDePrueba(), skuId),
      null,
    );

    expect(await codigoDe(enviarAlTaller(vendedora, r.pedidoId, { tallerId }, null))).toBe(
      "NO_AUTORIZADO",
    );
    // No se entrega lo que no está listo.
    expect(
      await codigoDe(
        entregarPedidoPersonalizacion(
          vendedora,
          token,
          r.pedidoId,
          { pagos: [{ medio: "efectivo", monto: "39.90" }] },
          null,
        ),
      ),
    ).toBe("PEDIDO_NO_LISTO");
    await enviarAlTaller(encargada, r.pedidoId, { tallerId }, null);
    expect(
      await codigoDe(
        cancelarPedidoPersonalizacion(
          encargada,
          token,
          r.pedidoId,
          { motivo: "Ya no lo quiere", reembolso: { medio: "efectivo" } },
          null,
        ),
      ),
    ).toBe("NO_SE_CANCELA_EN_TALLER");
    // El taller cobró S/ 11.80 con factura: costo S/ 10.00 sin IGV.
    await recibirDelTaller(encargada, r.pedidoId, { monto: "11.80", conFactura: true }, null);
    expect((await leerPedido(r.pedidoId)).costoSublimado).toMatch(/^10\.0+$/);
    await corregirCostoSublimado(
      encargada,
      r.pedidoId,
      { monto: "12.00", conFactura: false },
      null,
    );
    expect((await leerPedido(r.pedidoId)).costoSublimado).toMatch(/^12\.0+$/);

    const e = await entregarPedidoPersonalizacion(
      vendedora,
      token,
      r.pedidoId,
      { pagos: [{ medio: "yape", monto: "39.90", numeroOperacion: "123456" }] },
      null,
    );
    expect(e).toMatchObject({ totalPedido: "84.90", saldo: "39.90", vuelto: "0.00" });

    const [final] = await db().select().from(venta).where(eq(venta.id, e.ventaId));
    expect(final).toMatchObject({
      tipo: "normal",
      total: "84.90",
      totalAnticipo: "45.00",
      anticipoVentaId: r.ventaId,
    });
    const lineas = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, e.ventaId));
    const servicio = lineas.find((l) => l.tipo === "servicio");
    expect(servicio?.costoUnitario).toMatch(/^12\.0+$/);
    const [c] = await db().select().from(comprobante).where(eq(comprobante.id, e.comprobanteId));
    expect(c).toMatchObject({ total: "39.90", totalAnticipo: "45.00" });
    expect(c?.anticipoComprobanteId).toBe(r.comprobanteId);

    // La prenda sale del almacén de personalización con la venta.
    expect(await stockPersonalizacion(skuId)).toBe(0);
    expect(await stockDe(skuId)).toBe(0);
    expect((await leerPedido(r.pedidoId)).estado).toBe("entregado");

    // Arqueo: adelanto 45.00 + saldo 39.90 = 84.90 cobrados, no 129.90.
    const [{ turnoCajaId } = { turnoCajaId: null }] = await db()
      .select({ turnoCajaId: venta.turnoCajaId })
      .from(venta)
      .where(eq(venta.id, e.ventaId));
    const { ventas } = await ventasDelTurnoParaArqueo(db(), turnoCajaId ?? "");
    const totales = ventas.map((v) => v.total).sort();
    expect(totales).toEqual(["39.90", "45.00"]);

    expect(
      await codigoDe(
        entregarPedidoPersonalizacion(vendedora, token, r.pedidoId, { pagos: [] }, null),
      ),
    ).toBe("PEDIDO_CERRADO");
  });

  it("con el 100 % de adelanto se entrega sin cobrar; rehacer vuelve al taller", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 1, costo: "20" });
    const r = await registrarPedidoPersonalizacion(
      vendedora,
      token,
      pedido(await clienteDePrueba(), skuId, "84.90", [{ medio: "efectivo", monto: "84.90" }]),
      null,
    );
    await enviarAlTaller(encargada, r.pedidoId, { tallerId }, null);
    await recibirDelTaller(encargada, r.pedidoId, { monto: "10.00", conFactura: false }, null);
    await rehacerEnTaller(encargada, r.pedidoId, "Salió torcido", null);
    expect((await leerPedido(r.pedidoId)).estado).toBe("en_taller");
    await recibirDelTaller(encargada, r.pedidoId, { monto: "10.00", conFactura: false }, null);
    const e = await entregarPedidoPersonalizacion(
      vendedora,
      token,
      r.pedidoId,
      { pagos: [] },
      null,
    );
    expect(e.saldo).toBe("0.00");
    const [c] = await db().select().from(comprobante).where(eq(comprobante.id, e.comprobanteId));
    expect(c).toMatchObject({ total: "0.00", totalAnticipo: "84.90" });
  });
});

describe("cancelar y abandonar", () => {
  it("cancelar antes del taller devuelve el adelanto con nota de crédito y la prenda a la tienda", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 1, costo: "20" });
    const r = await registrarPedidoPersonalizacion(
      vendedora,
      token,
      pedido(await clienteDePrueba(), skuId),
      null,
    );
    expect(
      await codigoDe(
        cancelarPedidoPersonalizacion(
          vendedora,
          token,
          r.pedidoId,
          { motivo: "Cambió de idea", reembolso: { medio: "efectivo" } },
          null,
        ),
      ),
    ).toBe("NO_AUTORIZADO");
    const c = await cancelarPedidoPersonalizacion(
      encargada,
      token,
      r.pedidoId,
      { motivo: "Cambió de idea", reembolso: { medio: "efectivo" } },
      null,
    );
    expect(c.reembolso).toBe("45.00");
    const [d] = await db().select().from(devolucion).where(eq(devolucion.id, c.devolucionId));
    expect(d).toMatchObject({ motivo: "anticipo", reembolsoMonto: "45.00", total: "45.00" });
    const [nc] = await db().select().from(comprobante).where(eq(comprobante.id, c.notaCreditoId));
    expect(nc).toMatchObject({ tipoDocumento: "07", total: "45.00" });
    expect(await stockDe(skuId)).toBe(1);
    expect(await stockPersonalizacion(skuId)).toBe(0);
    expect((await leerPedido(r.pedidoId)).estado).toBe("cancelado");
  });

  it("abandona a los 60 días de listo: la prenda sale del almacén de personalización", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 1, costo: "20" });
    const r = await registrarPedidoPersonalizacion(
      vendedora,
      token,
      pedido(await clienteDePrueba(), skuId),
      null,
    );
    await enviarAlTaller(encargada, r.pedidoId, { tallerId }, null);
    await recibirDelTaller(encargada, r.pedidoId, { monto: "10.00", conFactura: false }, null);
    expect(
      await codigoDe(abandonarPedidoPersonalizacion(encargada, r.pedidoId, "No vino", null)),
    ).toBe("AUN_NO_SE_ABANDONA");
    await abandonarPedidoPersonalizacion(
      encargada,
      r.pedidoId,
      "No vino en 60 días",
      null,
      new Date(Date.now() + 61 * DIA),
    );
    const p = await leerPedido(r.pedidoId);
    expect(p.estado).toBe("abandonado");
    expect(await stockPersonalizacion(skuId)).toBe(0);
    expect(await stockDe(skuId)).toBe(0);
    // El adelanto no se devuelve: la venta de anticipo sigue vigente.
    const [v] = await db().select().from(venta).where(eq(venta.id, r.ventaId));
    expect(v?.estado).not.toBe("anulada");
  });
});

describe("envío a Nubefact", () => {
  it("el adelanto sale como anticipo y el final lo regulariza citando su serie y número", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 1, costo: "20" });
    const r = await registrarPedidoPersonalizacion(
      vendedora,
      token,
      pedido(await clienteDePrueba(), skuId),
      null,
    );
    const p = crearProveedorDePrueba();
    await procesarComprobante(r.comprobanteId, { proveedor: p.proveedor, origen: "worker" });
    await enviarAlTaller(encargada, r.pedidoId, { tallerId }, null);
    await recibirDelTaller(encargada, r.pedidoId, { monto: "10.00", conFactura: false }, null);
    const e = await entregarPedidoPersonalizacion(
      vendedora,
      token,
      r.pedidoId,
      { pagos: [{ medio: "efectivo", monto: "39.90" }] },
      null,
    );
    await procesarComprobante(e.comprobanteId, { proveedor: p.proveedor, origen: "worker" });

    const docs = p.llamadas
      .filter((l) => l.operacion === "emitir")
      .map((l) => l.cuerpo as DocumentoNubefact);
    expect(docs).toHaveLength(2);
    const [anticipo, final] = docs;
    expect(anticipo).toMatchObject({ sunat_transaction: 4, total: "45.00" });
    expect(final).toMatchObject({
      sunat_transaction: 1,
      total_anticipo: "45.00",
      total: "39.90",
      total_gravada: "33.81",
      total_igv: "6.09",
    });
    expect(final?.items.at(-1)).toMatchObject({
      anticipo_regularizacion: true,
      anticipo_documento_serie: anticipo?.serie,
      anticipo_documento_numero: anticipo?.numero,
      total: "45.00",
    });
  });
});

describe("bandeja y detalle", () => {
  it("la bandeja busca por número y el detalle muestra costo y margen según permiso", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "59.90", stock: 1, costo: "20" });
    const r = await registrarPedidoPersonalizacion(
      vendedora,
      token,
      pedido(await clienteDePrueba(), skuId),
      null,
    );
    const bandeja = await listarPedidosPersonalizacion(vendedora, { buscar: r.numero });
    expect(bandeja.map((p) => p.numero)).toEqual([r.numero]);
    expect(bandeja[0]).toMatchObject({ estado: "registrado", saldo: "39.90", local: "TDA2" });

    // De otra tienda: no lo ve.
    const otraTienda = await actorDemo("demo.vendedora");
    expect(await listarPedidosPersonalizacion(otraTienda, { buscar: r.numero })).toEqual([]);
    expect(await codigoDe(verPedidoPersonalizacion(otraTienda, r.pedidoId))).toBe("NO_AUTORIZADO");

    await enviarAlTaller(encargada, r.pedidoId, { tallerId }, null);
    await recibirDelTaller(encargada, r.pedidoId, { monto: "8.00", conFactura: false }, null);
    const deVendedora = await verPedidoPersonalizacion(vendedora, r.pedidoId);
    expect(deVendedora?.costo).toBeNull();
    expect(deVendedora?.puede).toEqual({ registrar: true, gestionar: false, cancelar: false });
    const deEncargada = await verPedidoPersonalizacion(encargada, r.pedidoId);
    expect(deEncargada?.costo?.costoSinIgv).toMatch(/^8\.0+$/);
    expect(deEncargada?.lineas.map((l) => l.tipo)).toEqual(["prenda_stock", "servicio"]);
    expect(deEncargada?.eventos.map((e) => e.accion)).toEqual(["registrar", "enviar", "recibir"]);

    await entregarPedidoPersonalizacion(
      vendedora,
      token,
      r.pedidoId,
      { pagos: [{ medio: "efectivo", monto: "39.90" }] },
      null,
    );
    // Margen: base 71.95 − prenda 20.00 − sublimado 8.00 = 43.95 (solo con costos.ver).
    expect((await verPedidoPersonalizacion(admin, r.pedidoId))?.margen).toBe("43.95");
    expect((await verPedidoPersonalizacion(encargada, r.pedidoId))?.margen).toBeNull();
  });
});

describe("Análisis → Personalización", () => {
  it("suma el margen del entregado, los días del taller, el rehecho y el abandonado con su dinero", async () => {
    const { token } = await cajaLista();
    const [taller] = await db()
      .insert(proveedor)
      .values({ numeroDocumento: rucAlAzar(), razonSocial: `Taller Lectura ${sufijo()}` })
      .returning({ id: proveedor.id, nombre: proveedor.razonSocial });
    if (!taller) throw new Error("Sin taller.");
    const futuro = new Date(Date.now() + 61 * DIA);
    const filtros = { localId: tienda2 };
    expect(await codigoDe(reportePersonalizacion(encargada, filtros))).toBe("NO_AUTORIZADO");
    const antes = await reportePersonalizacion(admin, filtros, futuro);

    // Entregado: base 71.95 − prenda 20.00 − sublimado 8.00 = 43.95, con un rehecho.
    const sku1 = await skuConStock({ precio: "59.90", stock: 1, costo: "20" });
    const r1 = await registrarPedidoPersonalizacion(
      vendedora,
      token,
      pedido(await clienteDePrueba(), sku1),
      null,
    );
    await enviarAlTaller(encargada, r1.pedidoId, { tallerId: taller.id }, null);
    await recibirDelTaller(encargada, r1.pedidoId, { monto: "8.00", conFactura: false }, null);
    await rehacerEnTaller(encargada, r1.pedidoId, "Nombre mal escrito", null);
    await recibirDelTaller(encargada, r1.pedidoId, { monto: "8.00", conFactura: false }, null);
    await entregarPedidoPersonalizacion(
      vendedora,
      token,
      r1.pedidoId,
      { pagos: [{ medio: "efectivo", monto: "39.90" }] },
      null,
    );

    // Abandonado: adelanto 45.00 (38.14 sin IGV) se queda; la prenda (20.00) sale con ajuste.
    const sku2 = await skuConStock({ precio: "59.90", stock: 1, costo: "20" });
    const r2 = await registrarPedidoPersonalizacion(
      vendedora,
      token,
      pedido(await clienteDePrueba(), sku2),
      null,
    );
    await enviarAlTaller(encargada, r2.pedidoId, { tallerId: taller.id }, null);
    await recibirDelTaller(encargada, r2.pedidoId, { monto: "8.00", conFactura: false }, null);
    await abandonarPedidoPersonalizacion(encargada, r2.pedidoId, "No vino", null, futuro);

    const despues = await reportePersonalizacion(admin, filtros, futuro);
    const dif = (k: "ventaNeta" | "margen" | "adelantoRetenido" | "prendasPerdidas") =>
      (Number(despues.total[k]) - Number(antes.total[k])).toFixed(2);
    expect(despues.total.registrados - antes.total.registrados).toBe(2);
    expect(despues.total.entregados - antes.total.entregados).toBe(1);
    expect(despues.total.abandonados - antes.total.abandonados).toBe(1);
    expect(dif("ventaNeta")).toBe("71.95");
    expect(dif("margen")).toBe("43.95");
    expect(dif("adelantoRetenido")).toBe("38.14");
    expect(dif("prendasPerdidas")).toBe("20.00");

    const fila = despues.talleres.find((t) => t.taller === taller.nombre);
    expect(fila).toMatchObject({ vueltas: 3, rehechos: 1, diasMaximo: 0, enTallerAhora: 0 });
    expect(fila?.costoSublimado).toBe("16.00");
    expect(despues.rehechos.find((x) => x.numero === r1.numero)).toMatchObject({
      motivo: "Nombre mal escrito",
      local: "TDA2",
    });
  });
});
