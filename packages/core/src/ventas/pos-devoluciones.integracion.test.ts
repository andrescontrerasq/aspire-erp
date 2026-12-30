// Devolución con nota de crédito, pago con su saldo, anulación y corrección del medio de pago,
// contra PostgreSQL (docs/modulos/pos.md, secciones 6, 8, 9 y 13; entrega B3). Usa la tienda
// TDA2 con usuarios propios (it.posdv.*). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  aprobacion,
  cliente,
  comprobante,
  comprobanteLinea,
  devolucion,
  devolucionLinea,
  movimientoKardex,
  venta as tablaVenta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, codigoDe, rucAlAzar } from "../pruebas/integracion";
import {
  cajaLista,
  PIN,
  prepararPos,
  skuConStock,
  stockDe,
  ultimoCorrelativo,
  ventaSimple,
} from "../pruebas/pos";
import { crearProveedorDePrueba, sunat } from "../pruebas/proveedor";
import { procesarComprobante } from "../facturacion/servicio-envio";
import { anularVenta, corregirMedioPago } from "./servicio-anulacion";
import {
  buscarVentaParaDevolver,
  cotizarDevolucion,
  registrarDevolucion,
} from "./servicio-devolucion";
import { leerHojaNotaCredito } from "./servicio-hoja-nota";
import { consultarNotaCredito } from "./servicio-nota-credito";
import { registrarVenta, type VentaRegistrada } from "./servicio-venta";

const db = () => obtenerDb();

let admin: ActorConDatos;
let encargada1: ActorConDatos;
let encargada2: ActorConDatos;
let vendedora: ActorConDatos;

beforeAll(async () => {
  ({ admin, encargada1, encargada2, vendedora } = await prepararPos("it.posdv"));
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

  it("la vendedora la registra con el PIN de la encargada (punto 42)", async () => {
    const { token, skuId, venta } = await ventaHecha({ precio: "20.00", cantidad: 2, pago: "40" });
    const buscada = await buscarVentaParaDevolver(vendedora, {
      serie: venta.serie,
      correlativo: venta.correlativo,
    });
    const linea = buscada.lineas[0];
    const pedido = {
      ventaId: venta.ventaId,
      lineas: [{ ventaLineaId: linea?.ventaLineaId ?? "", cantidad: 1 }],
      motivo: "cambio" as const,
      condicionesConfirmadas: true,
    };
    expect(await codigoDe(registrarDevolucion(vendedora, token, pedido, null))).toBe(
      "APROBACION_REQUERIDA",
    );
    const conPin = (aprobadorId: string, pin: string) =>
      registrarDevolucion(vendedora, token, { ...pedido, aprobacion: { aprobadorId, pin } }, null);
    expect(await codigoDe(conPin(encargada1.id, "000000"))).toBe("PIN_INCORRECTO");
    expect(await codigoDe(conPin(vendedora.id, PIN))).toBe("AUTOAPROBACION");
    expect(await stockDe(skuId)).toBe(8);

    const r = await conPin(encargada1.id, PIN);
    expect(r.total).toBe("20.00");
    expect(await stockDe(skuId)).toBe(9);
    const [dev] = await db().select().from(devolucion).where(eq(devolucion.id, r.devolucionId));
    expect(dev?.createdBy).toBe(vendedora.id);
    const [apr] = await db()
      .select()
      .from(aprobacion)
      .where(and(eq(aprobacion.ventaId, venta.ventaId), eq(aprobacion.tipo, "devolucion")));
    expect(apr).toMatchObject({
      estado: "aprobada",
      canal: "pin",
      solicitadoPor: vendedora.id,
      aprobadoPor: encargada1.id,
    });
  });

  it("cotizar dice lo mismo que registra, sin guardar; la búsqueda trae los medios de pago", async () => {
    const { token, cajaId, skuId } = await ventaHecha({ precio: "34.90", cantidad: 1, pago: "40" });
    const venta = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 3, "0"),
        pagos: [
          { medio: "efectivo", monto: "4.70" },
          { medio: "yape", monto: "100.00", numeroOperacion: "9911" },
        ],
      },
      null,
    );
    const buscada = await buscarVentaParaDevolver(vendedora, {
      serie: venta.serie,
      correlativo: venta.correlativo,
    });
    expect([...buscada.medios].sort()).toEqual(["efectivo", "yape"]);
    const lineas = [{ ventaLineaId: buscada.lineas[0]?.ventaLineaId ?? "", cantidad: 1 }];
    const antesNotas = await ultimoCorrelativo(cajaId, "07", "B");
    // 104.70 / 3 = 34.90 exacto.
    const cotizada = await cotizarDevolucion(vendedora, {
      ventaId: venta.ventaId,
      lineas,
      motivo: "cambio",
    });
    expect(cotizada).toMatchObject({ tipo: "parcial", total: "34.90" });
    expect(cotizada.lineas).toEqual([{ ...lineas[0], total: "34.90" }]);
    expect(JSON.stringify(cotizada)).not.toContain("5.000000");
    expect(await ultimoCorrelativo(cajaId, "07", "B")).toBe(antesNotas);
    expect(await stockDe(skuId)).toBe(6);

    const registrada = await registrarDevolucion(
      encargada1,
      token,
      { ventaId: venta.ventaId, lineas, motivo: "cambio", condicionesConfirmadas: true },
      null,
    );
    expect(registrada.total).toBe(cotizada.total);
    expect(registrada.saldoVenceEn).toEqual(cotizada.saldoVenceEn);
    expect(
      await codigoDe(
        cotizarDevolucion(vendedora, {
          ventaId: venta.ventaId,
          lineas: [{ ventaLineaId: lineas[0]?.ventaLineaId ?? "", cantidad: 3 }],
          motivo: "cambio",
        }),
      ),
    ).toBe("CANTIDAD_EXCEDE");
  });

  it("la encargada en la caja la registra sin PIN; quien no vende ni devuelve, no busca", async () => {
    const { token, venta } = await ventaHecha({ precio: "20.00", cantidad: 1, pago: "20" });
    const [linea] = await lineasDe(venta.ventaId);
    await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    const aprobaciones = await db()
      .select()
      .from(aprobacion)
      .where(eq(aprobacion.ventaId, venta.ventaId));
    expect(aprobaciones).toHaveLength(0);
    const contador = await actorDemo("demo.contador");
    expect(
      await codigoDe(
        buscarVentaParaDevolver(contador, { serie: venta.serie, correlativo: venta.correlativo }),
      ),
    ).toBe("NO_AUTORIZADO");
  });

  it("sin PIN la vendedora no devuelve; más de lo vendido y sin condiciones: rechazadas", async () => {
    const { token, venta } = await ventaHecha({ precio: "20.00", cantidad: 1, pago: "20" });
    const [linea] = await lineasDe(venta.ventaId);
    const pedido = {
      ventaId: venta.ventaId,
      lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
      motivo: "cambio" as const,
      condicionesConfirmadas: true,
    };
    expect(await codigoDe(registrarDevolucion(vendedora, token, pedido, null))).toBe(
      "APROBACION_REQUERIDA",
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

describe("hoja de la nota de crédito", () => {
  it("trae la referencia, las líneas devueltas, el saldo y quién la registró", async () => {
    const { token, venta } = await ventaHecha({ precio: "25.00", cantidad: 3, pago: "75" });
    const [linea] = await lineasDe(venta.ventaId);
    const nota = await registrarDevolucion(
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
    const hoja = await leerHojaNotaCredito(vendedora, nota.notaCreditoId);
    expect(hoja).toMatchObject({
      numero: `${nota.serie}-${String(nota.correlativo)}`,
      referencia: { tipo: "03", numero: `${venta.serie}-${String(venta.correlativo)}` },
      motivoNota: "07",
      motivo: "cambio",
      total: "50.00",
      registro: encargada1.nombre,
      reembolso: null,
    });
    expect(hoja.lineas).toEqual([
      { descripcion: expect.any(String) as string, cantidad: 2, total: "50.00" },
    ]);
    expect(hoja.saldo).toMatchObject({ usada: false, vigente: true });
    expect(hoja.saldo?.venceEn).toEqual(nota.saldoVenceEn);
    // 50.00 ÷ 1.18 = 42.37; IGV 7.63.
    expect(hoja.gravada).toBe("42.37");
    expect(hoja.igv).toBe("7.63");
    expect(JSON.stringify(hoja)).not.toContain("5.000000");

    const contador = await actorDemo("demo.contador");
    expect((await leerHojaNotaCredito(contador, nota.notaCreditoId)).total).toBe("50.00");
    const otraTienda = await actorDemo("demo.vendedora");
    expect(await codigoDe(leerHojaNotaCredito(otraTienda, nota.notaCreditoId))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(leerHojaNotaCredito(vendedora, venta.comprobanteId))).toBe(
      "NOTA_NO_ENCONTRADA",
    );
  });

  it("RB-09: la nota de una boleta que espera el resumen diario lleva su QR y su hash", async () => {
    const { token, venta } = await ventaHecha({ precio: "25.00", cantidad: 3, pago: "75" });
    const [linea] = await lineasDe(venta.ventaId);
    const nota = await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    expect((await leerHojaNotaCredito(admin, nota.notaCreditoId)).sunat).toMatchObject({
      estado: "en_proceso",
      qrCadena: null,
    });
    const p = crearProveedorDePrueba();
    p.programar("emitir", sunat("enviado"));
    await procesarComprobante(nota.notaCreditoId, { proveedor: p.proveedor, origen: "worker" });
    const hoja = await leerHojaNotaCredito(admin, nota.notaCreditoId);
    expect(hoja.sunat.estado).toBe("por_informar");
    expect(hoja.sunat.hash).not.toBeNull();
    expect(hoja.sunat.qrCadena).toContain(nota.serie);
  });
});

describe("anulación de una venta", () => {
  it("la encargada la aprueba con su PIN: stock al costo de la venta y comprobante por dar de baja", async () => {
    const { token, skuId, venta } = await ventaHecha({ precio: "25.00", cantidad: 2, pago: "50" });
    expect(await stockDe(skuId)).toBe(8);
    const pedido = {
      ventaId: venta.ventaId,
      aprobadorId: encargada1.id,
      motivo: "Se cobró otro modelo",
    };
    expect(await codigoDe(anularVenta(vendedora, token, { ...pedido, pin: "000000" }, null))).toBe(
      "PIN_INCORRECTO",
    );
    expect(
      await codigoDe(
        anularVenta(vendedora, token, { ...pedido, aprobadorId: vendedora.id, pin: PIN }, null),
      ),
    ).toBe("AUTOAPROBACION");

    const r = await anularVenta(vendedora, token, { ...pedido, pin: PIN }, null);
    expect(await stockDe(skuId)).toBe(10);
    const [anulada] = await db().select().from(tablaVenta).where(eq(tablaVenta.id, venta.ventaId));
    expect(anulada?.estado).toBe("anulada");
    expect(anulada?.anuladaPor).toBe(encargada1.id);
    expect(anulada?.motivoAnulacion).toBe("Se cobró otro modelo");
    const [comp] = await db()
      .select()
      .from(comprobante)
      .where(eq(comprobante.id, venta.comprobanteId));
    expect(comp?.porDarDeBaja).toBe(true);
    expect(comp?.estadoSunat).toBe("pendiente");
    const [apr] = await db().select().from(aprobacion).where(eq(aprobacion.id, r.aprobacionId));
    expect(apr?.tipo).toBe("anulacion");
    expect(apr?.solicitadoPor).toBe(vendedora.id);
    expect(apr?.aprobadoPor).toBe(encargada1.id);

    const [linea] = await lineasDe(venta.ventaId);
    const movs = await db()
      .select()
      .from(movimientoKardex)
      .where(eq(movimientoKardex.ventaLineaId, linea?.id ?? ""));
    const reingreso = movs.find((m) => m.tipo === "ingreso_devolucion");
    expect(reingreso?.cantidad).toBe(2);
    expect(reingreso?.costoUnitario).toBe(linea?.costoUnitario);

    expect(await codigoDe(anularVenta(vendedora, token, { ...pedido, pin: PIN }, null))).toBe(
      "VENTA_YA_ANULADA",
    );
    expect(
      await codigoDe(
        registrarDevolucion(
          encargada1,
          token,
          {
            ventaId: venta.ventaId,
            lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
            motivo: "cambio",
            condicionesConfirmadas: true,
          },
          null,
        ),
      ),
    ).toBe("VENTA_ANULADA");
  });

  it("si cobró la encargada, ella no aprueba: aprueba otra encargada", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "10.00", stock: 5, costo: "4" });
    const v = await registrarVenta(encargada1, token, ventaSimple(skuId, 1, "10"), null);
    const pedido = { ventaId: v.ventaId, pin: PIN, motivo: "Error al cobrar" };
    expect(
      await codigoDe(
        anularVenta(encargada1, token, { ...pedido, aprobadorId: encargada1.id }, null),
      ),
    ).toBe("AUTOAPROBACION");
    // La pide la vendedora, pero cobró la encargada: tampoco.
    expect(
      await codigoDe(
        anularVenta(vendedora, token, { ...pedido, aprobadorId: encargada1.id }, null),
      ),
    ).toBe("AUTOAPROBACION");
    await anularVenta(encargada1, token, { ...pedido, aprobadorId: encargada2.id }, null);
    expect(await stockDe(skuId)).toBe(5);
  });

  it("no se anula desde otra caja, con devolución ni pagada con nota de crédito", async () => {
    const { token, venta } = await ventaHecha({ precio: "30.00", cantidad: 2, pago: "60" });
    const otra = await cajaLista();
    const pedido = { ventaId: venta.ventaId, aprobadorId: encargada1.id, pin: PIN, motivo: "X" };
    expect(await codigoDe(anularVenta(vendedora, otra.token, pedido, null))).toBe(
      "ANULACION_OTRO_TURNO",
    );

    const [linea] = await lineasDe(venta.ventaId);
    const nota = await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: 1 }],
        motivo: "cambio",
        condicionesConfirmadas: true,
      },
      null,
    );
    expect(await codigoDe(anularVenta(vendedora, token, pedido, null))).toBe(
      "ANULACION_CON_DEVOLUCION",
    );

    const otroSku = await skuConStock({ precio: "30.00", stock: 5, costo: "10" });
    const conNota = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(otroSku, 1, "0"),
        pagos: [{ medio: "nota_credito", monto: "30.00", notaCreditoId: nota.notaCreditoId }],
      },
      null,
    );
    expect(
      await codigoDe(anularVenta(vendedora, token, { ...pedido, ventaId: conNota.ventaId }, null)),
    ).toBe("ANULACION_CON_NOTA");
  });
});

describe("corrección del medio de pago", () => {
  it("se marcó Yape y pagó en efectivo: el pago nuevo reemplaza al anterior", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "45.00", stock: 5, costo: "10" });
    const v = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 1, "0"),
        pagos: [{ medio: "yape", monto: "45.00", numeroOperacion: "556677" }],
      },
      null,
    );
    const [yape] = await db().select().from(ventaPago).where(eq(ventaPago.ventaId, v.ventaId));
    const pedido = {
      ventaPagoId: yape?.id ?? "",
      medio: "efectivo" as const,
      aprobadorId: encargada1.id,
      pin: PIN,
      motivo: "Pagó en efectivo",
    };
    expect(
      await codigoDe(
        corregirMedioPago(
          vendedora,
          token,
          { ...pedido, medio: "yape", numeroOperacion: "1" },
          null,
        ),
      ),
    ).toBe("MISMO_MEDIO");

    const r = await corregirMedioPago(vendedora, token, pedido, null);
    const pagos = await db().select().from(ventaPago).where(eq(ventaPago.ventaId, v.ventaId));
    expect(pagos).toHaveLength(2);
    const anterior = pagos.find((p) => p.id === r.reemplazaAId);
    const nuevo = pagos.find((p) => p.id === r.ventaPagoId);
    expect(anterior?.reemplazadoEn).not.toBeNull();
    expect(nuevo?.medioPago).toBe("efectivo");
    expect(nuevo?.monto).toBe("45.00");
    expect(nuevo?.vuelto).toBe("0.00");
    expect(nuevo?.reemplazaAId).toBe(yape?.id);
    expect(nuevo?.aprobacionId).toBe(r.aprobacionId);

    expect(await codigoDe(corregirMedioPago(vendedora, token, pedido, null))).toBe(
      "PAGO_YA_CORREGIDO",
    );
    const aTarjeta = { ...pedido, ventaPagoId: r.ventaPagoId, medio: "tarjeta" as const };
    expect(await codigoDe(corregirMedioPago(vendedora, token, aTarjeta, null))).toBe(
      "NUMERO_OPERACION_REQUERIDO",
    );
    await corregirMedioPago(vendedora, token, { ...aTarjeta, numeroOperacion: "004512" }, null);
    const vigentes = (
      await db().select().from(ventaPago).where(eq(ventaPago.ventaId, v.ventaId))
    ).filter((p) => p.reemplazadoEn === null);
    expect(vigentes.map((p) => p.medioPago)).toEqual(["tarjeta"]);
  });

  it("dos correcciones simultáneas del mismo pago: solo una", async () => {
    const { token } = await cajaLista();
    const skuId = await skuConStock({ precio: "20.00", stock: 5, costo: "5" });
    const v = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(skuId, 1, "0"),
        pagos: [{ medio: "plin", monto: "20.00", numeroOperacion: "1" }],
      },
      null,
    );
    const [plin] = await db().select().from(ventaPago).where(eq(ventaPago.ventaId, v.ventaId));
    const pedido = {
      ventaPagoId: plin?.id ?? "",
      medio: "efectivo" as const,
      aprobadorId: admin.id,
      pin: PIN,
      motivo: "Pagó en efectivo",
    };
    const resultados = await Promise.allSettled([
      corregirMedioPago(vendedora, token, pedido, null),
      corregirMedioPago(vendedora, token, pedido, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const fallida = resultados.find((r) => r.status === "rejected");
    expect((fallida?.reason as { codigo?: string }).codigo).toBe("PAGO_YA_CORREGIDO");
    const enEfectivo = await db()
      .select()
      .from(ventaPago)
      .where(and(eq(ventaPago.ventaId, v.ventaId), eq(ventaPago.medioPago, "efectivo")));
    expect(enEfectivo).toHaveLength(1);
  });
});
