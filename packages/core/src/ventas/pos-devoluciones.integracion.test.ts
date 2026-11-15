// Devolución con nota de crédito y pago con su saldo, contra PostgreSQL (docs/modulos/pos.md,
// secciones 6, 9 y 13; entrega B3). Usa la tienda TDA2 con usuarios propios (it.posdv.*).
// Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  cliente,
  comprobante,
  comprobanteLinea,
  devolucion,
  devolucionLinea,
  movimientoKardex,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { codigoDe, rucAlAzar } from "../pruebas/integracion";
import {
  cajaLista,
  prepararPos,
  skuConStock,
  stockDe,
  ultimoCorrelativo,
  ventaSimple,
} from "../pruebas/pos";
import { buscarVentaParaDevolver, registrarDevolucion } from "./servicio-devolucion";
import { consultarNotaCredito } from "./servicio-nota-credito";
import { registrarVenta, type VentaRegistrada } from "./servicio-venta";

const db = () => obtenerDb();

let encargada1: ActorConDatos;
let vendedora: ActorConDatos;

beforeAll(async () => {
  ({ encargada1, vendedora } = await prepararPos("it.posdv"));
});

afterAll(async () => {
  await cerrarDb();
});

async function lineasDe(ventaId: string) {
  return db()
    .select()
    .from(ventaLinea)
    .where(eq(ventaLinea.ventaId, ventaId))
    .orderBy(ventaLinea.createdAt);
}

/** Venta de `cantidad` unidades de un SKU nuevo (con stock 10 a costo S/ 5) en una caja lista. */
async function ventaHecha(datos: {
  precio: string;
  cantidad: number;
  pago: string;
  descuento?: string;
}): Promise<{ token: string; cajaId: string; skuId: string; venta: VentaRegistrada }> {
  const { token, cajaId } = await cajaLista();
  const skuId = await skuConStock({ precio: datos.precio, stock: 10, costo: "5.000000" });
  const venta = await registrarVenta(
    vendedora,
    token,
    {
      ...ventaSimple(skuId, datos.cantidad, datos.pago),
      lineas: [
        {
          skuId,
          cantidad: datos.cantidad,
          ...(datos.descuento
            ? {
                descuento: { tipo: "monto" as const, valor: datos.descuento },
                motivo: "cliente_frecuente" as const,
              }
            : {}),
        },
      ],
    },
    null,
  );
  return { token, cajaId, skuId, venta };
}

describe("devolución con nota de crédito", () => {
  it("parcial: reingresa al costo de la venta y la nota apunta al comprobante", async () => {
    // 3 × S/ 12.90 = 38.70 − 1.00 = 37.70. Una unidad: 37.70 / 3 = 12.566… → S/ 12.50.
    const { token, cajaId, skuId, venta } = await ventaHecha({
      precio: "12.90",
      cantidad: 3,
      pago: "40.00",
      descuento: "1.00",
    });
    expect(venta.total).toBe("37.70");
    expect(await stockDe(skuId)).toBe(7);
    const [linea] = await lineasDe(venta.ventaId);
    if (!linea) throw new Error("Sin línea.");
    const antesNota = await ultimoCorrelativo(cajaId, "07", "B");

    const r = await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: linea.id, cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    expect(r.tipo).toBe("parcial");
    expect(r.total).toBe("12.50");
    expect(r.serie.startsWith("B")).toBe(true);
    expect(r.correlativo).toBe(antesNota + 1);
    expect(r.saldoVenceEn).not.toBeNull();
    expect(await stockDe(skuId)).toBe(8);

    const [nota] = await db().select().from(comprobante).where(eq(comprobante.id, r.notaCreditoId));
    expect(nota?.tipoDocumento).toBe("07");
    expect(nota?.comprobanteReferenciaId).toBe(venta.comprobanteId);
    expect(nota?.motivoNota).toBe("07");
    expect(nota?.estadoSunat).toBe("pendiente");
    expect(nota?.total).toBe("12.50");
    const lineasNota = await db()
      .select()
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, r.notaCreditoId));
    expect(lineasNota).toHaveLength(1);
    expect(lineasNota[0]?.cantidad).toBe(1);
    expect(lineasNota[0]?.total).toBe("12.50");

    const [devuelta] = await db()
      .select()
      .from(devolucionLinea)
      .where(eq(devolucionLinea.devolucionId, r.devolucionId));
    expect(devuelta?.costoUnitario).toBe(linea.costoUnitario);
    const [mov] = await db()
      .select()
      .from(movimientoKardex)
      .where(eq(movimientoKardex.devolucionLineaId, devuelta?.id ?? ""));
    expect(mov?.tipo).toBe("ingreso_devolucion");
    expect(mov?.cantidad).toBe(1);
    expect(mov?.costoUnitario).toBe(linea.costoUnitario);

    // La segunda parcial completa la línea con el resto: 37.70 − 12.50 = 25.20.
    const segunda = await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: linea.id, cantidad: 2 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    expect(segunda.tipo).toBe("parcial");
    expect(segunda.total).toBe("25.20");
    expect(segunda.correlativo).toBe(antesNota + 2);
    expect(await stockDe(skuId)).toBe(10);

    // Ya no queda nada por devolver.
    expect(
      await codigoDe(
        registrarDevolucion(
          encargada1,
          token,
          {
            ventaId: venta.ventaId,
            lineas: [{ ventaLineaId: linea.id, cantidad: 1 }],
            motivo: "cambio",
            condicionesConfirmadas: true,
          },
          null,
        ),
      ),
    ).toBe("CANTIDAD_EXCEDE");
    const buscada = await buscarVentaParaDevolver(encargada1, {
      serie: venta.serie,
      correlativo: venta.correlativo,
    });
    expect(buscada.lineas[0]?.cantidadDevuelta).toBe(3);
  });

  it("total de una factura: motivo 06 y nota de la serie F", async () => {
    const { token, cajaId } = await cajaLista();
    const skuId = await skuConStock({ precio: "50.00", stock: 5, costo: "20" });
    const [empresa] = await db()
      .insert(cliente)
      .values({
        tipoDocumento: "6",
        numeroDocumento: rucAlAzar(),
        nombre: "Club Devoluciones IT SAC",
        direccion: "Av. Prueba 456, Lima",
        createdBy: vendedora.id,
      })
      .returning({ id: cliente.id });
    const venta = await registrarVenta(
      vendedora,
      token,
      ventaSimple(skuId, 2, "100.00", { clienteId: empresa?.id ?? null, tipoComprobante: "01" }),
      null,
    );
    const [linea] = await lineasDe(venta.ventaId);
    const antesF = await ultimoCorrelativo(cajaId, "07", "F");
    const antesB = await ultimoCorrelativo(cajaId, "07", "B");
    const r = await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 2 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    expect(r.tipo).toBe("total");
    expect(r.total).toBe("100.00");
    expect(r.serie.startsWith("F")).toBe(true);
    const [nota] = await db().select().from(comprobante).where(eq(comprobante.id, r.notaCreditoId));
    expect(nota?.motivoNota).toBe("06");
    expect(nota?.clienteTipoDocumento).toBe("6");
    // Las series 07 B y F de la caja llevan correlativos aparte: solo se movió la F.
    expect(r.correlativo).toBe(antesF + 1);
    expect(await ultimoCorrelativo(cajaId, "07", "B")).toBe(antesB);
  });

  it("la vendedora no devuelve; más de lo vendido y sin condiciones: rechazadas", async () => {
    const { token, venta } = await ventaHecha({ precio: "20.00", cantidad: 1, pago: "20" });
    const [linea] = await lineasDe(venta.ventaId);
    const pedido = {
      ventaId: venta.ventaId,
      lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
      motivo: "cambio" as const,
      condicionesConfirmadas: true,
    };
    expect(await codigoDe(registrarDevolucion(vendedora, token, pedido, null))).toBe(
      "NO_AUTORIZADO",
    );
    expect(
      await codigoDe(
        registrarDevolucion(
          encargada1,
          token,
          { ...pedido, lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 2 }] },
          null,
        ),
      ),
    ).toBe("CANTIDAD_EXCEDE");
    expect(
      await codigoDe(
        registrarDevolucion(encargada1, token, { ...pedido, condicionesConfirmadas: false }, null),
      ),
    ).toBe("CONDICIONES_NO_CONFIRMADAS");
    expect(
      await codigoDe(
        registrarDevolucion(
          encargada1,
          token,
          { ...pedido, reembolso: { medio: "efectivo" } },
          null,
        ),
      ),
    ).toBe("REEMBOLSO_SOLO_FALLA");
  });

  it("dos devoluciones simultáneas de la misma línea no devuelven de más", async () => {
    const { token, skuId, venta } = await ventaHecha({ precio: "30.00", cantidad: 1, pago: "30" });
    const [linea] = await lineasDe(venta.ventaId);
    const pedido = {
      ventaId: venta.ventaId,
      lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
      motivo: "cambio" as const,
      condicionesConfirmadas: true,
    };
    const resultados = await Promise.allSettled([
      registrarDevolucion(encargada1, token, pedido, null),
      registrarDevolucion(encargada1, token, pedido, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const fallida = resultados.find((r) => r.status === "rejected");
    expect((fallida?.reason as { codigo?: string }).codigo).toBe("CANTIDAD_EXCEDE");
    const devoluciones = await db()
      .select()
      .from(devolucion)
      .where(eq(devolucion.ventaId, venta.ventaId));
    expect(devoluciones).toHaveLength(1);
    expect(await stockDe(skuId)).toBe(10);
  });

  it("por falla con reembolso en efectivo: sale del turno y no deja saldo", async () => {
    const { token, venta } = await ventaHecha({ precio: "40.00", cantidad: 1, pago: "40" });
    const [linea] = await lineasDe(venta.ventaId);
    const r = await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
        motivo: "falla",
        condicionesConfirmadas: false,
        reembolso: { medio: "efectivo" },
      },
      null,
    );
    expect(r.saldoVenceEn).toBeNull();
    const [fila] = await db().select().from(devolucion).where(eq(devolucion.id, r.devolucionId));
    expect(fila?.reembolsoMedioPago).toBe("efectivo");
    expect(fila?.reembolsoMonto).toBe("40.00");
    expect(fila?.turnoCajaId).not.toBeNull();
    // Esa nota no sirve para pagar.
    expect(
      await codigoDe(
        consultarNotaCredito(vendedora, token, { serie: r.serie, correlativo: r.correlativo }),
      ),
    ).toBe("NOTA_SIN_SALDO");
  });

  it("por falla con Yape: solo si la venta se pagó con Yape y con número de operación", async () => {
    const { token, venta } = await ventaHecha({ precio: "40.00", cantidad: 1, pago: "40" });
    const [linea] = await lineasDe(venta.ventaId);
    expect(
      await codigoDe(
        registrarDevolucion(
          encargada1,
          token,
          {
            ventaId: venta.ventaId,
            lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
            motivo: "falla",
            condicionesConfirmadas: false,
            reembolso: { medio: "yape", numeroOperacion: "998877" },
          },
          null,
        ),
      ),
    ).toBe("MEDIO_REEMBOLSO_INVALIDO");
  });
});

describe("pago con el saldo de una nota de crédito", () => {
  /** Devolución de una prenda de S/ 60.00: deja una nota con saldo S/ 60.00. */
  async function notaDe60() {
    const hecha = await ventaHecha({ precio: "60.00", cantidad: 1, pago: "60" });
    const [linea] = await lineasDe(hecha.venta.ventaId);
    const nota = await registrarDevolucion(
      encargada1,
      hecha.token,
      {
        ventaId: hecha.venta.ventaId,
        lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    return { ...hecha, nota };
  }

  it("compra mayor: paga la diferencia; la nota no se usa dos veces", async () => {
    const { token, nota } = await notaDe60();
    const consultada = await consultarNotaCredito(vendedora, token, {
      serie: nota.serie,
      correlativo: nota.correlativo,
    });
    expect(consultada.total).toBe("60.00");
    expect(consultada.usada).toBe(false);
    expect(consultada.deOtraTienda).toBe(false);

    const otro = await skuConStock({ precio: "79.90", stock: 5, costo: "30" });
    const pagos = [
      { medio: "nota_credito" as const, monto: "60.00", notaCreditoId: nota.notaCreditoId },
      { medio: "efectivo" as const, monto: "20.00" },
    ];
    const v = await registrarVenta(vendedora, token, { ...ventaSimple(otro, 1, "0"), pagos }, null);
    expect(v.total).toBe("79.90");
    expect(v.vuelto).toBe("0.10");
    const filas = await db().select().from(ventaPago).where(eq(ventaPago.ventaId, v.ventaId));
    expect(filas.find((p) => p.medioPago === "nota_credito")?.comprobanteId).toBe(
      nota.notaCreditoId,
    );
    expect(filas.find((p) => p.medioPago === "efectivo")?.monto).toBe("19.90");

    expect(
      await codigoDe(
        registrarVenta(vendedora, token, { ...ventaSimple(otro, 1, "0"), pagos }, null),
      ),
    ).toBe("NOTA_USADA");
    expect(
      (
        await consultarNotaCredito(vendedora, token, {
          serie: nota.serie,
          correlativo: nota.correlativo,
        })
      ).usada,
    ).toBe(true);
  });

  it("compra igual: sin diferencia; compra menor o monto distinto: rechazadas", async () => {
    const { token, nota } = await notaDe60();
    const barato = await skuConStock({ precio: "40.00", stock: 5, costo: "10" });
    const exacto = await skuConStock({ precio: "60.00", stock: 5, costo: "10" });
    const conNota = (montoNota: string) => [
      { medio: "nota_credito" as const, monto: montoNota, notaCreditoId: nota.notaCreditoId },
    ];
    expect(
      await codigoDe(
        registrarVenta(
          vendedora,
          token,
          { ...ventaSimple(barato, 1, "0"), pagos: conNota("60.00") },
          null,
        ),
      ),
    ).toBe("DEBE_COMPLETAR_SALDO");
    expect(
      await codigoDe(
        registrarVenta(
          vendedora,
          token,
          {
            ...ventaSimple(exacto, 1, "0"),
            pagos: [...conNota("50.00"), { medio: "efectivo", monto: "10.00" }],
          },
          null,
        ),
      ),
    ).toBe("NOTA_SE_USA_ENTERA");
    const v = await registrarVenta(
      vendedora,
      token,
      { ...ventaSimple(exacto, 1, "0"), pagos: conNota("60.00") },
      null,
    );
    expect(v.total).toBe("60.00");
    expect(v.vuelto).toBe("0.00");
  });

  it("dos cajas usan la misma nota a la vez: solo una cobra", async () => {
    const { token, nota } = await notaDe60();
    const otraCaja = await cajaLista();
    const skuId = await skuConStock({ precio: "60.00", stock: 5, costo: "10" });
    const datos = {
      ...ventaSimple(skuId, 1, "0"),
      pagos: [
        { medio: "nota_credito" as const, monto: "60.00", notaCreditoId: nota.notaCreditoId },
      ],
    };
    const resultados = await Promise.allSettled([
      registrarVenta(vendedora, token, datos, null),
      registrarVenta(vendedora, otraCaja.token, datos, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const fallida = resultados.find((r) => r.status === "rejected");
    expect((fallida?.reason as { codigo?: string }).codigo).toBe("NOTA_USADA");
    expect(await stockDe(skuId)).toBe(4);
  });
});
