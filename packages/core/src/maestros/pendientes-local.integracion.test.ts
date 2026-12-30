// Pedidos pendientes de un local antes de desactivarlo (docs/modulos/recojo-tienda.md, sección 8).
import { cerrarDb, obtenerDb } from "@aspire/db";
import { pedidoPersonalizacion, pedidoWeb, sku, venta } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorNoAutorizado } from "../acceso";
import { abrirTurno, cerrarTurno, vincularEquipo } from "../caja";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import { despacharPedido } from "../pedidos";
import { almacenDeLocal, codigoDe } from "../pruebas/integracion";
import {
  pagarPedido,
  pedidoEsperandoPago,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { crearTiendaDePrueba } from "../pruebas/tienda";
import { crearTokenServicio, desactivarTokenServicio } from "../tienda/servicio-tokens";
import { cambiarEstadoLocal, crearCaja, obtenerLocal, pendientesDeLocal } from ".";

const HORA = 3_600_000;
const NADA = { porEntregar: 0, esperandoPago: 0, personalizacion: 0, turnosAbiertos: 0 };
let ctx: ContextoPedidos;
const locales: string[] = [];

beforeAll(async () => {
  ctx = await prepararPedidos();
});

afterAll(async () => {
  for (const id of locales) await cambiarEstadoLocal(ctx.admin, id, false, null);
  await cerrarDb();
});

async function tiendaConStock() {
  const tienda = await crearTiendaDePrueba(ctx.admin, "tienda");
  locales.push(tienda.id);
  const skuId = await skuConStock(ctx, { centro: 10 });
  const [fila] = await obtenerDb()
    .select({ codigo: sku.codigoSku })
    .from(sku)
    .where(eq(sku.id, skuId));
  await cargarStockDePrueba({
    codigoSku: fila?.codigo ?? "",
    codigoLocal: tienda.codigo,
    cantidad: 5,
    costo: "20.00",
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
  return { id: tienda.id, skuId, almacenId: await almacenDeLocal(tienda.codigo) };
}

describe("pendientesDeLocal", () => {
  it("DL-04: por chat cuenta los pagados y los que esperan pago; el despachado y el vencido no", async () => {
    const t = await tiendaConStock();
    const origen = { almacenOrigenId: t.almacenId };
    expect(await pendientesDeLocal(ctx.admin, t.id)).toEqual(NADA);

    await pedidoEsperandoPago(ctx, [[t.skuId, 1]], origen);
    await pedidoEsperandoPago(ctx, [[t.skuId, 1]], origen, new Date(Date.now() - 4 * HORA));
    const pagado = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], origen);
    await pagarPedido(ctx, pagado);
    expect(await pendientesDeLocal(ctx.admin, t.id)).toEqual({
      ...NADA,
      porEntregar: 1,
      esperandoPago: 1,
    });

    await despacharPedido(ctx.operaciones, pagado, { courier: "Olva", guia: "IT-1" }, null);
    expect(await pendientesDeLocal(ctx.admin, t.id)).toEqual({ ...NADA, esperandoPago: 1 });
  });

  it("DL-05: un recojo cuenta una vez en su tienda", async () => {
    const t = await tiendaConStock();
    const id = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], {
      almacenOrigenId: t.almacenId,
      entrega: "recojo",
      localRecojoId: t.id,
      costoEnvio: "0",
    });
    await pagarPedido(ctx, id);
    expect(await pendientesDeLocal(ctx.admin, t.id)).toEqual({ ...NADA, porEntregar: 1 });
  });

  it("DL-06: también los de la web, y no los de otro local", async () => {
    const t = await tiendaConStock();
    const otra = await tiendaConStock();
    const nombre = `pendientes-${randomBytes(4).toString("hex")}`;
    const { id: tokenId } = await crearTokenServicio({ nombre });
    await obtenerDb()
      .insert(pedidoWeb)
      .values({
        pedidoTiendaId: randomUUID(),
        tokenId,
        tipoDocumento: "1",
        numeroDocumento: "45678912",
        nombre: "Lucía Prueba",
        correo: "lucia@example.com",
        telefono: "987654321",
        clienteWebId: randomUUID(),
        consentimientoEn: new Date(),
        tipoComprobante: "03",
        entrega: "recojo",
        localRecojoId: t.id,
        almacenOrigenId: t.almacenId,
        costoEnvio: "0.00",
        descuentoEnvio: "0.00",
        motivoEnvio: "recojo",
        total: "99.90",
        venceEn: new Date(Date.now() + 30 * 60_000),
      });
    await desactivarTokenServicio(nombre);
    expect(await pendientesDeLocal(ctx.admin, t.id)).toEqual({ ...NADA, esperandoPago: 1 });
    expect(await pendientesDeLocal(ctx.admin, otra.id)).toEqual(NADA);
  });

  it("DL-07: un pedido de personalización sin entregar cuenta aparte", async () => {
    const t = await tiendaConStock();
    const id = await pedidoEsperandoPago(ctx, [[t.skuId, 1]], { almacenOrigenId: t.almacenId });
    await pagarPedido(ctx, id);
    // Solo se lee su estado y su local: basta una venta cualquiera como anticipo.
    const [anticipo] = await obtenerDb()
      .select({ id: venta.id })
      .from(venta)
      .where(eq(venta.almacenId, t.almacenId));
    await obtenerDb()
      .insert(pedidoPersonalizacion)
      .values({
        localId: t.id,
        clienteId: ctx.clienteId,
        fechaPrometida: "2030-01-01",
        atendioId: ctx.vendedora.id,
        total: "80.00",
        adelanto: "40.00",
        ventaAnticipoId: anticipo?.id ?? "",
        createdBy: ctx.vendedora.id,
      });
    expect(await pendientesDeLocal(ctx.admin, t.id)).toEqual({
      ...NADA,
      porEntregar: 1,
      personalizacion: 1,
    });
  });

  it("DL-10: un turno abierto cuenta, y con el local desactivado no se puede cerrar", async () => {
    const { id } = await crearTiendaDePrueba(ctx.admin, "tienda");
    locales.push(id);
    await crearCaja(ctx.admin, id, { nombre: "Caja 1" }, null);
    const cajaId = (await obtenerLocal(ctx.admin, id)).cajas[0]?.id ?? "";
    const { token } = await vincularEquipo(ctx.admin, { cajaId, nombre: "Laptop IT" }, null);
    await abrirTurno(ctx.admin, token, { fondoContado: "100.00" }, null);
    expect(await pendientesDeLocal(ctx.admin, id)).toEqual({ ...NADA, turnosAbiertos: 1 });

    const cerrar = () =>
      cerrarTurno(
        ctx.admin,
        token,
        { contado: { efectivo: "100.00", yape: "", plin: "", tarjeta: "", transferencia: "" } },
        null,
      );
    await cambiarEstadoLocal(ctx.admin, id, false, null);
    expect(await codigoDe(cerrar())).toBe("EQUIPO_NO_VINCULADO");
    await cambiarEstadoLocal(ctx.admin, id, true, null);
    await cerrar();
    expect(await pendientesDeLocal(ctx.admin, id)).toEqual(NADA);
  });

  it("DL-08: solo quien administra locales", async () => {
    await expect(pendientesDeLocal(ctx.vendedora, ctx.tda1)).rejects.toThrow(ErrorNoAutorizado);
  });
});
