// El cupón en la venta de caja y en el pedido por mensaje (docs/modulos/cupones.md, secciones 4.1,
// 4.2, 4.5, 4.8 y 4.10: CU-02, CU-09, CU-11, CU-14, CU-24, CU-25, CU-41, CU-45, CU-46, CU-49,
// CU-66 a CU-68; P13 y P14). El cupón se valida y su uso se registra en la misma transacción que
// la venta o el pedido. Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  cliente,
  comprobante,
  comprobanteLinea,
  cupon,
  cuponUso,
  devolucionLinea,
  pedidoMensaje,
  pedidoMensajeLinea,
  venta,
  ventaLinea,
} from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearCupon, type EntradaCupon } from ".";
import {
  cancelarPedido,
  cancelarPedidoPagado,
  confirmarPago,
  crearPedido,
  despacharPedido,
  editarPedido,
  enviarAPago,
  obtenerPedido,
  reabrirYConfirmar,
  vencerReservas,
  type DatosPago,
  type DatosPedido,
} from "../pedidos";
import { codigoDe } from "../pruebas/integracion";
import {
  numeroOperacionNuevo,
  pedidoBase,
  prepararPedidos,
  skuConStock as skuDelCentral,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import {
  cajaLista,
  PIN,
  prepararPos,
  skuConStock as skuDeTienda,
  stockDe,
  ultimoCorrelativo,
  type ContextoPos,
} from "../pruebas/pos";
import { anularVenta } from "../ventas/servicio-anulacion";
import { buscarVentaParaDevolver, registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta, type DatosVenta } from "../ventas/servicio-venta";

const HORA = 3_600_000;
const db = () => obtenerDb();
const sufijo = () => randomBytes(3).toString("hex").toUpperCase();

let pos: ContextoPos;
let ctx: ContextoPedidos;

beforeAll(async () => {
  pos = await prepararPos("it.cupcc");
  ctx = await prepararPedidos();
}, 60_000);

afterAll(async () => {
  await cerrarDb();
});

/** Crea un cupón activo con el admin demo y devuelve su código (10 % en todo, por defecto). */
async function cuponNuevo(cambios: Partial<EntradaCupon> = {}): Promise<string> {
  const codigo = `CC-${sufijo()}`;
  await crearCupon(
    ctx.admin,
    {
      codigo,
      descripcion: "Prueba caja y chat",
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
    },
    null,
  );
  return codigo;
}

async function usosDe(codigo: string) {
  return db()
    .select({
      estado: cuponUso.estado,
      canal: cuponUso.canal,
      ventaId: cuponUso.ventaId,
      pedidoMensajeId: cuponUso.pedidoMensajeId,
      tipoDocumento: cuponUso.tipoDocumento,
      numeroDocumento: cuponUso.numeroDocumento,
      venceEn: cuponUso.venceEn,
      descuentoTotal: cuponUso.descuentoTotal,
    })
    .from(cuponUso)
    .innerJoin(cupon, eq(cupon.id, cuponUso.cuponId))
    .where(eq(cupon.codigo, codigo));
}

async function idDeCupon(codigo: string): Promise<string> {
  const [fila] = await db().select({ id: cupon.id }).from(cupon).where(eq(cupon.codigo, codigo));
  if (!fila) throw new Error(`Falta el cupón ${codigo}.`);
  return fila.id;
}

const lineasDeVenta = (ventaId: string) =>
  db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, ventaId)).orderBy(ventaLinea.total);

/** Venta de caja en efectivo exacto (o con el pago dado). */
function venta1(
  lineas: [string, number][],
  pago: string,
  extra: Partial<DatosVenta> = {},
): DatosVenta {
  return {
    clienteId: null,
    tipoComprobante: "03",
    vendedoraId: null,
    lineas: lineas.map(([skuId, cantidad]) => ({ skuId, cantidad })),
    pagos: [{ medio: "efectivo", monto: pago }],
    ...extra,
  };
}

async function clienteConDni(): Promise<{ id: string; dni: string }> {
  const dni = String(Math.floor(10_000_000 + Math.random() * 89_999_999));
  const [fila] = await db()
    .insert(cliente)
    .values({
      tipoDocumento: "1",
      numeroDocumento: dni,
      nombre: `Clienta ${dni}`,
      createdBy: pos.admin.id,
    })
    .returning({ id: cliente.id });
  if (!fila) throw new Error("No se creó la clienta.");
  return { id: fila.id, dni };
}

async function pagoDe(pedidoId: string): Promise<DatosPago> {
  const { totales } = await obtenerPedido(ctx.admin, pedidoId);
  return {
    medio: "yape",
    numeroOperacion: numeroOperacionNuevo(),
    monto: totales.total,
    pagadoEn: new Date(),
  };
}

function pedidoConCupon(
  lineas: [string, number][],
  codigo: string,
  extra: Partial<DatosPedido> = {},
): DatosPedido {
  return { ...pedidoBase(ctx, lineas, extra), cupon: codigo };
}

describe("venta de caja con cupón (CU-02, CU-09, CU-24, CU-25, CU-66, CU-67)", () => {
  it("porcentaje: la línea sube a S/ 0.10, guarda el motivo cupon y el uso queda consumido", async () => {
    const { token } = await cajaLista();
    const skuId = await skuDeTienda({ precio: "59.90", stock: 5, costo: "25.00" });
    const codigo = await cuponNuevo();
    // La vendedora tiene tope de 5 %: el cupón de 10 % no pide aprobación (CU-66).
    const r = await registrarVenta(
      pos.vendedora,
      token,
      venta1([[skuId, 1]], "54.00", { cupon: codigo.toLowerCase() }),
      null,
    );
    expect(r.total).toBe("54.00");
    const [linea] = await lineasDeVenta(r.ventaId);
    expect(linea).toMatchObject({
      precioUnitario: "59.90",
      descuento: "5.90",
      total: "54.00",
      descuentoMotivo: "cupon",
      cuponId: await idDeCupon(codigo),
      descuentoAutorizadoPor: null,
      costoUnitario: "25.000000",
    });
    const [v] = await db().select().from(venta).where(eq(venta.id, r.ventaId));
    expect(v?.descuentoTotal).toBe("5.90");
    expect(await usosDe(codigo)).toEqual([
      expect.objectContaining({
        estado: "consumido",
        canal: "tienda",
        ventaId: r.ventaId,
        tipoDocumento: null,
        descuentoTotal: "5.90",
      }),
    ]);
  });

  it("monto fijo de S/ 20.00 entre tres líneas, en décimos de sol (CU-09)", async () => {
    const { token } = await cajaLista();
    const z = await skuDeTienda({ precio: "299.90", stock: 5, costo: "150.00" });
    const c = await skuDeTienda({ precio: "59.90", stock: 5, costo: "25.00" });
    const m = await skuDeTienda({ precio: "12.90", stock: 5, costo: "4.00" });
    const codigo = await cuponNuevo({ tipo: "monto_fijo", valor: "20.00" });
    const r = await registrarVenta(
      pos.vendedora,
      token,
      venta1(
        [
          [z, 1],
          [c, 1],
          [m, 1],
        ],
        "352.70",
        { cupon: codigo },
      ),
      null,
    );
    expect(r.total).toBe("352.70");
    const lineas = await lineasDeVenta(r.ventaId);
    expect(lineas.map((l) => [l.total, l.descuento, l.descuentoMotivo])).toEqual([
      ["12.20", "0.70", "cupon"],
      ["56.70", "3.20", "cupon"],
      ["283.80", "16.10", "cupon"],
    ]);
    expect((await usosDe(codigo))[0]?.descuentoTotal).toBe("20.00");
  });

  it("compra mínima de S/ 150.00: 3 P aplica; 2 P + G no llega y no deja venta ni uso (CU-24, CU-25)", async () => {
    const { cajaId, token } = await cajaLista();
    const p = await skuDeTienda({ precio: "50.00", stock: 10, costo: "20.00" });
    const g = await skuDeTienda({ precio: "49.90", stock: 10, costo: "18.00" });
    const codigo = await cuponNuevo({ compraMinima: "150.00" });

    const r = await registrarVenta(
      pos.vendedora,
      token,
      venta1([[p, 3]], "135.00", { cupon: codigo }),
      null,
    );
    expect(r.total).toBe("135.00");

    const correlativo = await ultimoCorrelativo(cajaId);
    const intento = registrarVenta(
      pos.vendedora,
      token,
      venta1(
        [
          [p, 2],
          [g, 1],
        ],
        "149.90",
        { cupon: codigo },
      ),
      null,
    );
    await expect(intento).rejects.toMatchObject({
      codigo: "CUPON_MINIMO",
      message: "Tu compra no llega al mínimo de S/ 150.00",
    });
    expect(await ultimoCorrelativo(cajaId)).toBe(correlativo);
    expect(await stockDe(p)).toBe(7);
    expect(await usosDe(codigo)).toHaveLength(1);
  });

  it("un cupón que no existe no deja venta, ni comprobante, ni stock movido (CU-41)", async () => {
    const { cajaId, token } = await cajaLista();
    const skuId = await skuDeTienda({ precio: "59.90", stock: 5, costo: "25.00" });
    const correlativo = await ultimoCorrelativo(cajaId);
    const intento = registrarVenta(
      pos.vendedora,
      token,
      venta1([[skuId, 1]], "54.00", { cupon: `NOEXISTE-${sufijo()}` }),
      null,
    );
    await expect(intento).rejects.toMatchObject({
      codigo: "CUPON_INVALIDO",
      message: "Este cupón no es válido",
    });
    expect(await ultimoCorrelativo(cajaId)).toBe(correlativo);
    expect(await stockDe(skuId)).toBe(5);
  });

  it("límite por documento a «VARIOS»: pide el DNI (CU-49)", async () => {
    const { token } = await cajaLista();
    const skuId = await skuDeTienda({ precio: "59.90", stock: 5, costo: "25.00" });
    const codigo = await cuponNuevo({ usosPorDocumento: 1 });
    expect(
      await codigoDe(
        registrarVenta(
          pos.vendedora,
          token,
          venta1([[skuId, 1]], "54.00", { cupon: codigo }),
          null,
        ),
      ),
    ).toBe("CUPON_SIN_DOCUMENTO");
  });

  it("anular la venta el mismo día devuelve el uso (P14)", async () => {
    const { token } = await cajaLista();
    const skuId = await skuDeTienda({ precio: "59.90", stock: 5, costo: "25.00" });
    const codigo = await cuponNuevo({ usosPorDocumento: 1 });
    const clienta = await clienteConDni();
    const datos = venta1([[skuId, 1]], "54.00", { cupon: codigo, clienteId: clienta.id });

    const r = await registrarVenta(pos.vendedora, token, datos, null);
    expect(await usosDe(codigo)).toEqual([
      expect.objectContaining({
        estado: "consumido",
        tipoDocumento: "1",
        numeroDocumento: clienta.dni,
      }),
    ]);
    expect(await codigoDe(registrarVenta(pos.vendedora, token, datos, null))).toBe(
      "CUPON_YA_USADO",
    );

    await anularVenta(
      pos.vendedora,
      token,
      { ventaId: r.ventaId, aprobadorId: pos.encargada1.id, pin: PIN, motivo: "Se cobró mal" },
      null,
    );
    expect((await usosDe(codigo)).map((u) => u.estado)).toEqual(["liberado"]);
    const otra = await registrarVenta(pos.vendedora, token, datos, null);
    expect(otra.total).toBe("54.00");
  });
});

describe("pedido por mensaje con cupón (CU-03, CU-11, CU-14, CU-68)", () => {
  it("se guarda con el cupón; al enviar a pago reserva el uso y al pagar lo consume", async () => {
    const skuId = await skuDelCentral(ctx, { centro: 10, costo: "20.000000" });
    const codigo = await cuponNuevo();
    // 10 % pasa el tope de la vendedora online y no pide aprobación (CU-66).
    const id = await crearPedido(ctx.online, pedidoConCupon([[skuId, 1]], codigo), null);
    const [p] = await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, id));
    expect(p?.cuponId).toBe(await idDeCupon(codigo));
    const [linea] = await db()
      .select()
      .from(pedidoMensajeLinea)
      .where(eq(pedidoMensajeLinea.pedidoId, id));
    expect(linea).toMatchObject({ total: "54.00", descuento: "5.90", descuentoMotivo: "cupon" });
    expect(await usosDe(codigo)).toEqual([]);

    const detalle = await obtenerPedido(ctx.online, id);
    expect(detalle.cupon).toMatchObject({ codigo });
    expect(detalle.totales.total).toBe("65.80");

    const enviado = await enviarAPago(ctx.online, id, null);
    expect(enviado.total).toBe("65.80");
    expect(await usosDe(codigo)).toEqual([
      expect.objectContaining({
        estado: "reservado",
        canal: "chat",
        pedidoMensajeId: id,
        venceEn: enviado.venceEn,
        descuentoTotal: "5.90",
      }),
    ]);

    const r = await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    expect(r.total).toBe("65.80");
    expect(await usosDe(codigo)).toEqual([
      expect.objectContaining({ estado: "consumido", ventaId: r.ventaId, pedidoMensajeId: id }),
    ]);
    const [producto] = (await lineasDeVenta(r.ventaId)).filter((l) => l.tipo === "producto");
    expect(producto).toMatchObject({
      descuento: "5.90",
      total: "54.00",
      descuentoMotivo: "cupon",
      cuponId: await idDeCupon(codigo),
    });
  });

  it("editar un pedido nuevo quita el cupón o lo pone, sin gastar usos", async () => {
    const skuId = await skuDelCentral(ctx, { centro: 10, costo: "20.000000" });
    const codigo = await cuponNuevo();
    const datos = pedidoConCupon([[skuId, 1]], codigo);
    const id = await crearPedido(ctx.online, datos, null);

    await editarPedido(ctx.online, id, { ...datos, cupon: null }, null);
    const sin = await obtenerPedido(ctx.online, id);
    expect(sin.cupon).toBeNull();
    expect(sin.totales.total).toBe("71.70");
    const [p] = await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, id));
    expect(p).toMatchObject({ cuponId: null, descuentoEnvio: "0.00" });

    await editarPedido(ctx.online, id, datos, null);
    const con = await obtenerPedido(ctx.online, id);
    expect(con.cupon).toMatchObject({ codigo });
    expect(con.totales.total).toBe("65.80");
    expect(await usosDe(codigo)).toEqual([]);
  });

  it("envío gratis: el envío va con descuento total y la venta lleva su línea en S/ 0.00 (CU-11)", async () => {
    const skuId = await skuDelCentral(ctx, { centro: 10 });
    const codigo = await cuponNuevo({ tipo: "envio_gratis", valor: null, canalTienda: false });
    const id = await crearPedido(ctx.online, pedidoConCupon([[skuId, 1]], codigo), null);
    const [p] = await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.id, id));
    expect(p).toMatchObject({ costoEnvio: "11.80", descuentoEnvio: "11.80" });
    const detalle = await obtenerPedido(ctx.online, id);
    expect(detalle.totales).toMatchObject({ envio: "0.00", total: "59.90" });

    await enviarAPago(ctx.online, id, null);
    expect((await usosDe(codigo))[0]).toMatchObject({
      estado: "reservado",
      descuentoTotal: "11.80",
    });

    const r = await confirmarPago(ctx.gerente, id, await pagoDe(id), null);
    expect(r.total).toBe("59.90");
    const [envio] = (await lineasDeVenta(r.ventaId)).filter((l) => l.tipo === "servicio");
    expect(envio).toMatchObject({
      precioLista: "11.80",
      descuento: "11.80",
      total: "0.00",
      baseImponible: "0.00",
      igv: "0.00",
      descuentoMotivo: "cupon",
      cuponId: await idDeCupon(codigo),
    });
    const [v] = await db().select().from(venta).where(eq(venta.id, r.ventaId));
    expect(v).toMatchObject({ total: "59.90", descuentoTotal: "11.80" });
  });

  it("envío gratis en un recojo: se rechaza y no se crea el pedido (CU-14)", async () => {
    const skuId = await skuDelCentral(ctx, { centro: 0, tienda: 5 });
    const codigo = await cuponNuevo({ tipo: "envio_gratis", valor: null, canalTienda: false });
    const telefono = `9${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    const intento = crearPedido(
      ctx.online,
      pedidoConCupon([[skuId, 1]], codigo, {
        entrega: "recojo",
        localRecojoId: ctx.tda1,
        almacenOrigenId: ctx.almacenTda1,
        direccion: null,
        distrito: null,
        costoEnvio: "0",
        telefono,
      }),
      null,
    );
    await expect(intento).rejects.toMatchObject({
      codigo: "CUPON_SIN_ENVIO",
      message: "Este cupón es de envío gratis y tu pedido no tiene envío",
    });
    expect(
      await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.telefono, telefono)),
    ).toEqual([]);
  });

  it("cancelar libera el uso reservado; vencer también", async () => {
    const skuId = await skuDelCentral(ctx, { centro: 10 });
    const codigo = await cuponNuevo();

    const cancelado = await crearPedido(ctx.online, pedidoConCupon([[skuId, 1]], codigo), null);
    await enviarAPago(ctx.online, cancelado, null);
    await cancelarPedido(ctx.online, cancelado, "La clienta ya no lo quiere", null);

    const vencido = await crearPedido(ctx.online, pedidoConCupon([[skuId, 1]], codigo), null);
    await enviarAPago(ctx.online, vencido, null);
    // Con hora futura la tarea vencería también los pedidos de los archivos que corren a la vez.
    const despues = new Date(Date.now() + 4 * HORA);
    expect(await vencerReservas({ ahora: despues, soloPedidos: [vencido] })).toEqual({
      pedidos: 1,
    });

    const usos = await usosDe(codigo);
    expect(usos.find((u) => u.pedidoMensajeId === cancelado)?.estado).toBe("liberado");
    expect(usos.find((u) => u.pedidoMensajeId === vencido)?.estado).toBe("liberado");
  });

  it("reabrir un pedido vencido vuelve a validar el cupón y consume un solo uso", async () => {
    const skuId = await skuDelCentral(ctx, { centro: 10 });
    const codigo = await cuponNuevo({ usosMaximos: 1 });
    const id = await crearPedido(ctx.online, pedidoConCupon([[skuId, 1]], codigo), null);
    await enviarAPago(ctx.online, id, null, { ahora: new Date(Date.now() - 4 * HORA) });

    const r = await reabrirYConfirmar(ctx.gerente, id, await pagoDe(id), null);
    expect(r.resultado).toBe("pagado");
    const usos = await usosDe(codigo);
    const vivos = usos.filter((u) => u.estado !== "liberado");
    expect(vivos).toEqual([expect.objectContaining({ estado: "consumido", pedidoMensajeId: id })]);
  });

  it("un cupón que no existe no crea el pedido (CU-41)", async () => {
    const skuId = await skuDelCentral(ctx, { centro: 10 });
    const telefono = `9${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    const intento = crearPedido(
      ctx.online,
      pedidoConCupon([[skuId, 1]], `NOEXISTE-${sufijo()}`, { telefono }),
      null,
    );
    await expect(intento).rejects.toMatchObject({ codigo: "CUPON_INVALIDO" });
    expect(
      await db().select().from(pedidoMensaje).where(eq(pedidoMensaje.telefono, telefono)),
    ).toEqual([]);
  });
});

describe("el mismo DNI entre la caja y el chat (CU-45, CU-46)", () => {
  it("reservado en un pedido por chat: la caja lo rechaza; al cancelarlo, la caja lo usa y el chat ya no", async () => {
    const { token } = await cajaLista();
    const enTienda = await skuDeTienda({ precio: "59.90", stock: 5, costo: "25.00" });
    const enCentral = await skuDelCentral(ctx, { centro: 10 });
    const codigo = await cuponNuevo({ usosPorDocumento: 1 });

    const pedidoId = await crearPedido(
      ctx.online,
      pedidoConCupon([[enCentral, 1]], codigo, { clienteId: ctx.clienteId }),
      null,
    );
    await enviarAPago(ctx.online, pedidoId, null);
    const enCaja = venta1([[enTienda, 1]], "54.00", { cupon: codigo, clienteId: ctx.clienteId });
    await expect(registrarVenta(pos.vendedora, token, enCaja, null)).rejects.toMatchObject({
      codigo: "CUPON_YA_USADO",
      message: "Ya usaste este cupón",
    });

    await cancelarPedido(ctx.online, pedidoId, "Prefirió ir a la tienda", null);
    await registrarVenta(pos.vendedora, token, enCaja, null);
    expect(
      await codigoDe(
        crearPedido(
          ctx.online,
          pedidoConCupon([[enCentral, 1]], codigo, { clienteId: ctx.clienteId }),
          null,
        ),
      ),
    ).toBe("CUPON_YA_USADO");
    const usos = await usosDe(codigo);
    expect(usos.filter((u) => u.estado !== "liberado")).toEqual([
      expect.objectContaining({ estado: "consumido", canal: "tienda" }),
    ]);
  });
});

// Deuda técnica 6.5: la venta guarda la línea de envío regalado en S/ 0.00 (P24), pero una
// devolución o una nota de crédito no pueden llevar una línea de S/ 0.00 (`devolucion_linea` y
// `comprobante_linea` exigen total > 0). El envío regalado no se devuelve: no hay nada que devolver.
describe("envío gratis por cupón al devolver o cancelar (P24)", () => {
  async function pagadoConEnvioGratis() {
    const skuId = await skuDelCentral(ctx, { centro: 10 });
    const codigo = await cuponNuevo({ tipo: "envio_gratis", valor: null, canalTienda: false });
    const pedidoId = await crearPedido(ctx.online, pedidoConCupon([[skuId, 2]], codigo), null);
    await enviarAPago(ctx.online, pedidoId, null);
    const r = await confirmarPago(ctx.gerente, pedidoId, await pagoDe(pedidoId), null);
    const lineas = await lineasDeVenta(r.ventaId);
    const producto = lineas.find((l) => l.tipo === "producto");
    if (!producto) throw new Error("Falta la línea del producto.");
    return { pedidoId, ventaId: r.ventaId, comprobanteId: r.comprobanteId, producto };
  }

  it("cancelar el pedido pagado: nota de crédito por lo pagado, sin línea de envío", async () => {
    const v = await pagadoConEnvioGratis();
    const r = await cancelarPedidoPagado(
      ctx.gerente,
      v.pedidoId,
      {
        motivo: "La clienta ya no lo quiere",
        reembolso: { medio: "yape", numeroOperacion: numeroOperacionNuevo() },
      },
      null,
    );
    expect(r.total).toBe("119.80");
    const devueltas = await db()
      .select()
      .from(devolucionLinea)
      .where(eq(devolucionLinea.devolucionId, r.devolucionId));
    expect(devueltas.map((l) => ({ ventaLineaId: l.ventaLineaId, total: l.total }))).toEqual([
      { ventaLineaId: v.producto.id, total: "119.80" },
    ]);
    const enLaNota = await db()
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, r.notaCreditoId));
    expect(enLaNota.map((l) => l.total)).toEqual(["119.80"]);
  });

  it("devolver en caja por falla: el envío regalado no se ofrece ni se puede pedir", async () => {
    const v = await pagadoConEnvioGratis();
    await despacharPedido(
      ctx.operaciones,
      v.pedidoId,
      { courier: "Olva", guia: `G${sufijo()}` },
      null,
    );
    const [c] = await db().select().from(comprobante).where(eq(comprobante.id, v.comprobanteId));
    const vista = await buscarVentaParaDevolver(pos.encargada1, {
      serie: c?.serie ?? "",
      correlativo: c?.correlativo ?? 0,
    });
    expect(vista.envio).toBeNull();

    const { token } = await cajaLista();
    const datos = {
      ventaId: v.ventaId,
      lineas: [{ ventaLineaId: v.producto.id, cantidad: 2 }],
      motivo: "falla" as const,
      condicionesConfirmadas: false,
    };
    await expect(
      registrarDevolucion(pos.encargada1, token, { ...datos, incluirEnvio: true }, null),
    ).rejects.toMatchObject({ codigo: "ENVIO_NO_DISPONIBLE" });
    // Sin el envío, devolver todo es una devolución total (motivo 06): el comprobante no lo tenía.
    const r = await registrarDevolucion(pos.encargada1, token, datos, null);
    expect(r).toMatchObject({ tipo: "total", total: "119.80" });
  });
});
