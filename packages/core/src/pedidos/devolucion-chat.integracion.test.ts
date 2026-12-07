// Entrega B2d-2 de docs/modulos/pedidos-mensaje.md (sección 14): devolver en una tienda lo que ya
// salió de un pedido por chat (cambio o falla). La devolución es la del POS (`pos.md`, sección 9),
// con tres diferencias: la venta es del local virtual, el stock entra al almacén de la tienda donde
// se devuelve y el plazo cuenta desde el despacho. Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  comprobante,
  comprobanteLinea,
  devolucion,
  existencia,
  movimientoKardex,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import {
  pedidoPagado,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import {
  cajaLista,
  prepararPos,
  skuConStock as skuTda2,
  ventaSimple,
  type ContextoPos,
} from "../pruebas/pos";
import { actorDemo } from "../pruebas/integracion";
import { buscarVentaParaDevolver, registrarDevolucion } from "../ventas/servicio-devolucion";
import { leerHojaNotaCredito } from "../ventas/servicio-hoja-nota";
import { registrarVenta } from "../ventas/servicio-venta";
import { despacharPedido } from ".";

const DIA = 24 * 3_600_000;
let ctx: ContextoPedidos;
let pos: ContextoPos;
let token: string;

beforeAll(async () => {
  ctx = await prepararPedidos();
  pos = await prepararPos("it.devchat");
  token = (await cajaLista()).token;
});

afterAll(async () => {
  await cerrarDb();
});

const db = () => obtenerDb();

interface VentaDeChat {
  pedidoId: string;
  ventaId: string;
  comprobanteId: string;
  skuId: string;
  lineaId: string;
  envioId: string;
}

/**
 * Un pedido de despacho pagado y despachado (hace `haceDias` días): 3 × S/ 59.90 más S/ 11.80 de
 * envío, al costo de S/ 20.
 */
async function ventaDeChat(haceDias = 0, despachar = true): Promise<VentaDeChat> {
  const skuId = await skuConStock(ctx, { centro: 10, costo: "20.000000" });
  const { pedidoId, ventaId, comprobanteId } = await pedidoPagado(ctx, [[skuId, 3]]);
  if (despachar) {
    await despacharPedido(
      ctx.operaciones,
      pedidoId,
      { courier: "Olva", guia: `G${String(Date.now())}` },
      null,
      { ahora: new Date(Date.now() - haceDias * DIA) },
    );
  }
  const lineas = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, ventaId));
  const producto = lineas.find((l) => l.tipo === "producto");
  const envio = lineas.find((l) => l.tipo === "servicio");
  if (!producto || !envio) throw new Error("Falta una línea de la venta por chat.");
  return { pedidoId, ventaId, comprobanteId, skuId, lineaId: producto.id, envioId: envio.id };
}

const existenciaEn = async (almacenId: string, skuId: string) =>
  (
    await db()
      .select({ cantidad: existencia.cantidad })
      .from(existencia)
      .where(and(eq(existencia.almacenId, almacenId), eq(existencia.skuId, skuId)))
  )[0]?.cantidad ?? 0;

const devolver = (v: VentaDeChat, cambios: Record<string, unknown> = {}) =>
  registrarDevolucion(
    pos.encargada1,
    token,
    {
      ventaId: v.ventaId,
      lineas: [{ ventaLineaId: v.lineaId, cantidad: 1 }],
      motivo: "cambio",
      condicionesConfirmadas: true,
      ...cambios,
    },
    null,
  );

describe("buscar la venta por chat en una tienda", () => {
  it("la encargada y la vendedora de una tienda la encuentran por su comprobante B003; el envío viene aparte", async () => {
    const v = await ventaDeChat();
    const [c] = await db().select().from(comprobante).where(eq(comprobante.id, v.comprobanteId));
    const datos = { serie: c?.serie ?? "", correlativo: c?.correlativo ?? 0 };
    const vista = await buscarVentaParaDevolver(pos.encargada1, datos);
    expect(vista).toMatchObject({ ventaId: v.ventaId, medios: ["yape"], total: "191.50" });
    // Las líneas a devolver son los productos; el envío se ofrece aparte y solo por falla.
    expect(vista.lineas.map((l) => l.ventaLineaId)).toEqual([v.lineaId]);
    expect(vista.envio).toMatchObject({ ventaLineaId: v.envioId, total: "11.80" });
    // La pantalla sabe que es un pedido por chat y si ya salió (de ahí corre el plazo).
    expect(vista.canal).toBe("whatsapp");
    expect(vista.pedido).toMatchObject({ estado: "despachado" });
    expect(vista.pedido?.despachadoEn).toBeInstanceOf(Date);
    await expect(buscarVentaParaDevolver(pos.vendedora, datos)).resolves.toBeDefined();
    const contador = await actorDemo("demo.contador");
    await expect(buscarVentaParaDevolver(contador, datos)).rejects.toBeInstanceOf(
      ErrorNoAutorizado,
    );
  });
});

describe("cambio en una tienda", () => {
  it("el stock entra al almacén de la tienda, al costo de la venta; la nota sale de la caja", async () => {
    const v = await ventaDeChat();
    expect(await existenciaEn(pos.almacenTda2, v.skuId)).toBe(0);
    const r = await devolver(v);

    // 1 de 3 unidades a S/ 59.90; el envío no se devuelve en un cambio (punto 19).
    expect(r).toMatchObject({ tipo: "parcial", total: "59.90" });
    expect(r.serie.startsWith("B")).toBe(true);
    expect(r.serie).not.toBe("B003");
    expect(r.saldoVenceEn).not.toBeNull();
    expect(await existenciaEn(pos.almacenTda2, v.skuId)).toBe(1);
    expect(await existenciaEn(ctx.almacenCentral, v.skuId)).toBe(7);

    const [dev] = await db().select().from(devolucion).where(eq(devolucion.id, r.devolucionId));
    expect(dev).toMatchObject({ almacenId: pos.almacenTda2, motivo: "cambio", turnoCajaId: null });
    const [entrada] = await db()
      .select()
      .from(movimientoKardex)
      .where(
        and(eq(movimientoKardex.skuId, v.skuId), eq(movimientoKardex.almacenId, pos.almacenTda2)),
      );
    expect(entrada).toMatchObject({
      tipo: "ingreso_devolucion",
      cantidad: 1,
      costoUnitario: "20.000000",
    });
    const [nota] = await db().select().from(comprobante).where(eq(comprobante.id, r.notaCreditoId));
    expect(nota).toMatchObject({ motivoNota: "07", comprobanteReferenciaId: v.comprobanteId });
    // La nota se imprime en la tienda donde se registró, aunque la venta fue del local virtual.
    const [original] = await db()
      .select()
      .from(comprobante)
      .where(eq(comprobante.id, v.comprobanteId));
    const hoja = await leerHojaNotaCredito(pos.encargada1, r.notaCreditoId);
    expect(hoja.local.nombre).not.toBe("Ventas por chat");
    expect(hoja.referencia.numero).toBe(
      `${original?.serie ?? ""}-${String(original?.correlativo ?? 0)}`,
    );
    const lineas = await db()
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, r.notaCreditoId));
    expect(lineas).toHaveLength(1);
    expect(lineas[0]?.skuId).toBe(v.skuId);
  });

  it("el saldo de la nota vale en la caja de cualquier tienda, aunque la venta fue del chat", async () => {
    const v = await ventaDeChat();
    const r = await devolver(v); // saldo de S/ 59.90
    const otro = await skuTda2({ precio: "100.00", stock: 5, costo: "40" });
    await expect(
      registrarVenta(
        pos.vendedora,
        token,
        {
          ...ventaSimple(otro, 1, "0"),
          pagos: [
            { medio: "nota_credito", monto: "59.90", notaCreditoId: r.notaCreditoId },
            { medio: "efectivo", monto: "40.10" },
          ],
        },
        null,
      ),
    ).resolves.toBeDefined();
  });

  it("el plazo de 15 días cuenta desde el despacho, no desde el pago", async () => {
    const dentro = await ventaDeChat(14);
    await expect(devolver(dentro)).resolves.toBeDefined();
    const fuera = await ventaDeChat(16);
    await expect(devolver(fuera)).rejects.toMatchObject({ codigo: "PLAZO_VENCIDO" });
  });

  it("un pedido que todavía no salió no se devuelve en tienda: se cancela", async () => {
    const v = await ventaDeChat(0, false);
    await expect(devolver(v)).rejects.toMatchObject({ codigo: "PEDIDO_NO_DESPACHADO" });
    const [c] = await db().select().from(comprobante).where(eq(comprobante.id, v.comprobanteId));
    const vista = await buscarVentaParaDevolver(pos.encargada1, {
      serie: c?.serie ?? "",
      correlativo: c?.correlativo ?? 0,
    });
    expect(vista.pedido).toMatchObject({ estado: "pagado", despachadoEn: null });
    expect(await existenciaEn(pos.almacenTda2, v.skuId)).toBe(0);
  });

  it("el envío no se devuelve en un cambio, ni se puede pedir", async () => {
    const v = await ventaDeChat();
    await expect(devolver(v, { incluirEnvio: true })).rejects.toMatchObject({
      codigo: "ENVIO_SOLO_POR_FALLA",
    });
  });
});

describe("falla de un producto del chat", () => {
  const reembolso = { medio: "yape", numeroOperacion: "REEMB-0001" } as const;

  it("devuelve el dinero por Yape sin turno de caja ni saldo; sin incluir el envío si no se pide", async () => {
    const v = await ventaDeChat();
    const r = await devolver(v, {
      motivo: "falla",
      condicionesConfirmadas: false,
      reembolso,
    });
    expect(r).toMatchObject({ total: "59.90", saldoVenceEn: null });
    const [dev] = await db().select().from(devolucion).where(eq(devolucion.id, r.devolucionId));
    expect(dev).toMatchObject({
      motivo: "falla",
      reembolsoMedioPago: "yape",
      reembolsoNumeroOperacion: "REEMB-0001",
      reembolsoMonto: "59.90",
      turnoCajaId: null, // no entra al arqueo de ningún turno: el dinero no pasó por esta caja
      almacenId: pos.almacenTda2,
    });
  });

  it("con el envío incluido (falla de la empresa): la nota lleva la línea de servicio y no mueve stock", async () => {
    const v = await ventaDeChat();
    const r = await registrarDevolucion(
      pos.encargada1,
      token,
      {
        ventaId: v.ventaId,
        lineas: [{ ventaLineaId: v.lineaId, cantidad: 3 }],
        motivo: "falla",
        condicionesConfirmadas: false,
        incluirEnvio: true,
        reembolso,
      },
      null,
    );
    // 3 × 59.90 más el envío de 11.80: es una devolución total.
    expect(r).toMatchObject({ tipo: "total", total: "191.50" });
    const lineas = await db()
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, r.notaCreditoId));
    expect(lineas).toHaveLength(2);
    expect(lineas.find((l) => l.skuId === null)).toMatchObject({
      unidadMedida: "ZZ",
      total: "11.80",
    });
    expect(await existenciaEn(pos.almacenTda2, v.skuId)).toBe(3);
    const entradas = await db()
      .select()
      .from(movimientoKardex)
      .where(
        and(eq(movimientoKardex.skuId, v.skuId), eq(movimientoKardex.almacenId, pos.almacenTda2)),
      );
    expect(entradas).toHaveLength(1);
  });

  it("el reembolso debe ser por el mismo medio de la venta y con número de operación", async () => {
    const v = await ventaDeChat();
    const base = { motivo: "falla", condicionesConfirmadas: false };
    await expect(devolver(v, { ...base, reembolso: { medio: "efectivo" } })).rejects.toMatchObject({
      codigo: "MEDIO_REEMBOLSO_INVALIDO",
    });
    await expect(devolver(v, { ...base, reembolso: { medio: "yape" } })).rejects.toMatchObject({
      codigo: "NUMERO_OPERACION_REQUERIDO",
    });
    expect(await existenciaEn(pos.almacenTda2, v.skuId)).toBe(0);
  });
});
