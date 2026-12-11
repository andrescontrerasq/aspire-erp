// Lecturas de las pantallas de cupones (entrega 2.1, subtareas 5 y 6) contra el PostgreSQL local.
// Requiere `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import {
  categoria,
  comprobante,
  cuponUso,
  marca,
  pedidoMensaje,
  producto,
  sku,
} from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  crearCupon,
  listarCupones,
  listarCuponesPorAprobar,
  listarUsosDeCupon,
  obtenerCupon,
  registrarUsoCupon,
  type EntradaCupon,
} from ".";
import { codigoDe } from "../pruebas/integracion";
import {
  pedidoPagado,
  prepararPedidos,
  skuConStock,
  type ContextoPedidos,
} from "../pruebas/pedidos";

const db = () => obtenerDb();
const sufijo = () => randomBytes(3).toString("hex").toUpperCase();

let ctx: ContextoPedidos;

function entrada(cambios: Partial<EntradaCupon> = {}): EntradaCupon {
  return {
    codigo: `IT-${sufijo()}`,
    descripcion: "Lecturas de integración",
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
    usosPorDocumento: null,
    compraMinima: null,
    topeDescuento: null,
    ...cambios,
  };
}

beforeAll(async () => {
  ctx = await prepararPedidos();
}, 60_000);

describe("obtenerCupon (precarga la edición)", () => {
  it("trae todos los campos, la vigencia en días de Lima y el nombre de la categoría", async () => {
    const [cat] = await db()
      .insert(categoria)
      .values({ nombre: `IT Cat ${sufijo()}`, createdBy: ctx.admin.id })
      .returning({ id: categoria.id, nombre: categoria.nombre });
    if (!cat) throw new Error("Falta la categoría.");
    const datos = entrada({
      alcance: "categoria",
      categoriaId: cat.id,
      canalWeb: false,
      vigenteDesde: "2027-01-01",
      vigenteHasta: "2027-01-31",
      usosMaximos: 100,
      usosPorDocumento: 1,
      compraMinima: "150.00",
      topeDescuento: "50.00",
    });
    const { id } = await crearCupon(ctx.gerente, datos, null);

    const c = await obtenerCupon(ctx.gerente, id);
    expect(c).toMatchObject({
      id,
      codigo: datos.codigo,
      descripcion: "Lecturas de integración",
      tipo: "porcentaje",
      valor: "10.00",
      alcance: "categoria",
      categoriaId: cat.id,
      categoriaNombre: cat.nombre,
      marcaId: null,
      marcaNombre: null,
      canalWeb: false,
      canalTienda: true,
      canalChat: true,
      vigenteDesde: "2027-01-01",
      vigenteHasta: "2027-01-31",
      usosMaximos: 100,
      usosPorDocumento: 1,
      compraMinima: "150.00",
      topeDescuento: "50.00",
      estado: "activo",
      creadoPorId: ctx.gerente.id,
    });
  });

  it("con alcance por marca trae el nombre de la marca", async () => {
    const [m] = await db()
      .insert(marca)
      .values({ nombre: `IT Marca ${sufijo()}`, createdBy: ctx.admin.id })
      .returning({ id: marca.id, nombre: marca.nombre });
    if (!m) throw new Error("Falta la marca.");
    const { id } = await crearCupon(ctx.admin, entrada({ alcance: "marca", marcaId: m.id }), null);
    expect(await obtenerCupon(ctx.admin, id)).toMatchObject({
      marcaId: m.id,
      marcaNombre: m.nombre,
      categoriaNombre: null,
    });
  });

  it("un id que no existe: CUPON_NO_EXISTE; la vendedora no entra", async () => {
    expect(await codigoDe(obtenerCupon(ctx.admin, "00000000-0000-4000-8000-000000000000"))).toBe(
      "CUPON_NO_EXISTE",
    );
    const { id } = await crearCupon(ctx.admin, entrada(), null);
    expect(await codigoDe(obtenerCupon(ctx.vendedora, id))).toBe("NO_AUTORIZADO");
  });

  it("un id que no es UUID se rechaza antes de ir a la base", async () => {
    await expect(obtenerCupon(ctx.admin, "no-es-uuid")).rejects.toThrow();
  });
});

describe("listarUsosDeCupon", () => {
  let cuponId: string;
  let numeroPedido: string;
  let numeroComprobante: string;

  beforeAll(async () => {
    cuponId = (await crearCupon(ctx.admin, entrada(), null)).id;
    const skuId = await skuConStock(ctx, { centro: 5 });
    const pagado = await pedidoPagado(ctx, [[skuId, 1]]);
    const [p] = await db()
      .select({ numero: pedidoMensaje.numero })
      .from(pedidoMensaje)
      .where(eq(pedidoMensaje.id, pagado.pedidoId));
    const [cp] = await db()
      .select({ serie: comprobante.serie, correlativo: comprobante.correlativo })
      .from(comprobante)
      .where(eq(comprobante.id, pagado.comprobanteId));
    if (!p || !cp) throw new Error("Falta el pedido o el comprobante.");
    numeroPedido = p.numero;
    numeroComprobante = `${cp.serie}-${String(cp.correlativo)}`;

    const t0 = new Date("2026-12-01T15:00:00Z");
    const enMinutos = (m: number) => new Date(t0.getTime() + m * 60_000);
    await db().transaction(async (tx) => {
      // 1. Chat: pedido pagado (consumido, con su venta).
      await registrarUsoCupon(tx, {
        cuponId,
        canal: "chat",
        documento: { tipo: "1", numero: "40123456" },
        clienteId: null,
        pedidoMensajeId: pagado.pedidoId,
        ventaId: pagado.ventaId,
        estado: "consumido",
        descuentoTotal: "5.99",
        actorId: ctx.admin.id,
        ahora: t0,
      });
      // 2. Web: reservado que ya venció (se lee como liberado).
      await registrarUsoCupon(tx, {
        cuponId,
        canal: "web",
        documento: { tipo: "6", numero: "20601234565" },
        clienteId: null,
        estado: "reservado",
        venceEn: enMinutos(30),
        descuentoTotal: "3.00",
        actorId: null,
        ahora: enMinutos(10),
      });
      // 3. Caja a VARIOS: sin documento.
      await registrarUsoCupon(tx, {
        cuponId,
        canal: "tienda",
        documento: null,
        clienteId: null,
        estado: "consumido",
        descuentoTotal: "1.50",
        actorId: ctx.admin.id,
        ahora: enMinutos(20),
      });
    });
    // `created_at` lo pone la base: se fija para que el orden no dependa del reloj.
    const usos = await db()
      .select({ id: cuponUso.id, canal: cuponUso.canal })
      .from(cuponUso)
      .where(eq(cuponUso.cuponId, cuponId));
    for (const u of usos) {
      const minuto = u.canal === "chat" ? 0 : u.canal === "web" ? 10 : 20;
      await db()
        .update(cuponUso)
        .set({ createdAt: enMinutos(minuto) })
        .where(eq(cuponUso.id, u.id));
    }
  }, 120_000);

  it("del más reciente al más antiguo, con canal, documento, venta o pedido, estado y descuento", async () => {
    const ahora = new Date("2026-12-02T15:00:00Z");
    const r = await listarUsosDeCupon(ctx.admin, cuponId, { limite: 50 }, ahora);
    expect(r.hayMas).toBe(false);
    expect(r.filas).toHaveLength(3);
    expect(r.filas.map((f) => f.canal)).toEqual(["tienda", "web", "chat"]);
    expect(r.filas[0]).toMatchObject({
      tipoDocumento: null,
      numeroDocumento: null,
      estado: "consumido",
      descuentoTotal: "1.50",
      comprobante: null,
      pedidoNumero: null,
    });
    expect(r.filas[1]).toMatchObject({
      tipoDocumento: "6",
      numeroDocumento: "20601234565",
      estado: "liberado",
      descuentoTotal: "3.00",
    });
    expect(r.filas[2]).toMatchObject({
      tipoDocumento: "1",
      numeroDocumento: "40123456",
      estado: "consumido",
      descuentoTotal: "5.99",
      comprobante: numeroComprobante,
      pedidoNumero: numeroPedido,
    });
  });

  it("el gerente (con clientes.ver) ve el documento completo, igual que en la ficha del cliente", async () => {
    const r = await listarUsosDeCupon(ctx.gerente, cuponId, { limite: 50 });
    expect(r.filas.map((f) => f.numeroDocumento)).toEqual([null, "20601234565", "40123456"]);
  });

  it("pagina: límite 2 y luego desde 2", async () => {
    const p1 = await listarUsosDeCupon(ctx.admin, cuponId, { limite: 2 });
    expect(p1.hayMas).toBe(true);
    expect(p1.filas.map((f) => f.canal)).toEqual(["tienda", "web"]);
    const p2 = await listarUsosDeCupon(ctx.admin, cuponId, { limite: 2, desde: 2 });
    expect(p2.hayMas).toBe(false);
    expect(p2.filas.map((f) => f.canal)).toEqual(["chat"]);
  });

  it("la vendedora no entra; un cupón que no existe da CUPON_NO_EXISTE", async () => {
    expect(await codigoDe(listarUsosDeCupon(ctx.vendedora, cuponId, { limite: 10 }))).toBe(
      "NO_AUTORIZADO",
    );
    expect(
      await codigoDe(
        listarUsosDeCupon(ctx.admin, "00000000-0000-4000-8000-000000000000", { limite: 10 }),
      ),
    ).toBe("CUPON_NO_EXISTE");
  });

  it("la lista de cupones trae canales y el nombre del alcance", async () => {
    const filas = await listarCupones(ctx.admin);
    const f = filas.find((x) => x.id === cuponId);
    expect(f).toMatchObject({
      canalWeb: true,
      canalTienda: true,
      canalChat: true,
      alcanceNombre: null,
    });
  });
});

describe("listarCuponesPorAprobar", () => {
  it("trae la descripción y quién lo creó", async () => {
    const [cat] = await db()
      .insert(categoria)
      .values({ nombre: `IT Liquidar ${sufijo()}`, createdBy: ctx.admin.id })
      .returning({ id: categoria.id, nombre: categoria.nombre });
    if (!cat) throw new Error("Falta la categoría.");
    // Un SKU de esa categoría con costo alto: 60 % lo deja bajo costo.
    const skuId = await skuConStock(ctx, { centro: 2, costo: "45.000000" });
    const [s] = await db()
      .select({ productoId: sku.productoId })
      .from(sku)
      .where(eq(sku.id, skuId));
    if (!s) throw new Error("Falta el SKU.");
    await db().update(producto).set({ categoriaId: cat.id }).where(eq(producto.id, s.productoId));

    const r = await crearCupon(
      ctx.gerente,
      entrada({ valor: "60.00", alcance: "categoria", categoriaId: cat.id }),
      null,
    );
    expect(r.estado).toBe("por_aprobar");
    const lista = await listarCuponesPorAprobar(ctx.admin);
    expect(lista.find((c) => c.id === r.id)).toMatchObject({
      descripcion: "Lecturas de integración",
      creadoPorId: ctx.gerente.id,
      alcance: "categoria",
      alcanceNombre: cat.nombre,
    });
    expect(lista.find((c) => c.id === r.id)?.creadoPor).toEqual(expect.any(String));
  });
});
