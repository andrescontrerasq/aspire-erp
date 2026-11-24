// «Saldos de notas de crédito» y «Devoluciones» (docs/modulos/pos.md, pantallas 12 y 13; entrega
// C5), contra PostgreSQL. Usa la tienda TDA2 con usuarios propios (it.posrep.*). Se corre con
// `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { local, sku, ventaLinea } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { registrarDevolucion } from "./servicio-devolucion";
import { listarDevoluciones, listarSaldosNotas } from "./servicio-reportes-devoluciones";
import { registrarVenta } from "./servicio-venta";

const db = () => obtenerDb();
let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;
let tienda2: string;

const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());

beforeAll(async () => {
  ({ admin, encargada1, vendedora, tienda2 } = await prepararPos("it.posrep"));
});

afterAll(async () => {
  await cerrarDb();
});

/** Vende `cantidad` de un SKU nuevo y lo devuelve (todo o `devolver` unidades). */
async function devolucionHecha(datos: {
  precio: string;
  cantidad: number;
  devolver: number;
  motivo: "cambio" | "falla";
  reembolso?: boolean;
}) {
  const { token } = await cajaLista();
  const skuId = await skuConStock({ precio: datos.precio, stock: 10, costo: "5.000000" });
  const venta = await registrarVenta(
    vendedora,
    token,
    ventaSimple(skuId, datos.cantidad, "1000"),
    null,
  );
  const [linea] = await db().select().from(ventaLinea).where(eq(ventaLinea.ventaId, venta.ventaId));
  const r = await registrarDevolucion(
    encargada1,
    token,
    {
      ventaId: venta.ventaId,
      lineas: [{ ventaLineaId: linea?.id ?? "", cantidad: datos.devolver }],
      motivo: datos.motivo,
      condicionesConfirmadas: datos.motivo === "cambio",
      ...(datos.reembolso ? { reembolso: { medio: "efectivo" as const } } : {}),
    },
    null,
  );
  const [s] = await db().select({ codigo: sku.codigoSku }).from(sku).where(eq(sku.id, skuId));
  return { token, skuId, codigoSku: s?.codigo ?? "", venta, devolucion: r };
}

describe("saldos de notas de crédito", () => {
  it("una nota sin usar sale vigente con la venta de la que salió, y no en las otras", async () => {
    const { venta, devolucion } = await devolucionHecha({
      precio: "60.00",
      cantidad: 2,
      devolver: 1,
      motivo: "cambio",
    });
    const filtros = { localId: tienda2, desde: hoy(), hasta: hoy() };
    const vigentes = await listarSaldosNotas(encargada1, { ...filtros, estado: "vigente" });
    const nota = vigentes.notas.find((n) => n.notaCreditoId === devolucion.notaCreditoId);
    expect(nota).toMatchObject({
      numero: `${devolucion.serie}-${String(devolucion.correlativo)}`,
      ventaOriginal: `${venta.serie}-${String(venta.correlativo)}`,
      total: "60.00",
      motivo: "cambio",
      estado: "vigente",
      usadaEn: null,
    });
    expect(nota?.venceEn).toEqual(devolucion.saldoVenceEn);
    expect(vigentes.totales.vigente.cantidad).toBeGreaterThanOrEqual(1);

    for (const estado of ["usada", "vencida"] as const) {
      const otras = await listarSaldosNotas(encargada1, { ...filtros, estado });
      expect(otras.notas.some((n) => n.notaCreditoId === devolucion.notaCreditoId)).toBe(false);
    }
  });

  it("una nota usada sale en «usadas» con la venta que pagó", async () => {
    const { token, devolucion } = await devolucionHecha({
      precio: "50.00",
      cantidad: 1,
      devolver: 1,
      motivo: "cambio",
    });
    const otro = await skuConStock({ precio: "50.00", stock: 5, costo: "10" });
    const pagada = await registrarVenta(
      vendedora,
      token,
      {
        ...ventaSimple(otro, 1, "0"),
        pagos: [{ medio: "nota_credito", monto: "50.00", notaCreditoId: devolucion.notaCreditoId }],
      },
      null,
    );
    const usadas = await listarSaldosNotas(admin, {
      localId: tienda2,
      estado: "usada",
      desde: hoy(),
      hasta: hoy(),
    });
    const nota = usadas.notas.find((n) => n.notaCreditoId === devolucion.notaCreditoId);
    expect(nota?.estado).toBe("usada");
    expect(nota?.usadaEn?.numero).toBe(`${pagada.serie}-${String(pagada.correlativo)}`);
    const vigentes = await listarSaldosNotas(admin, { localId: tienda2, estado: "vigente" });
    expect(vigentes.notas.some((n) => n.notaCreditoId === devolucion.notaCreditoId)).toBe(false);
  });

  it("pasado el vencimiento, la nota sin usar sale vencida", async () => {
    const { devolucion } = await devolucionHecha({
      precio: "30.00",
      cantidad: 1,
      devolver: 1,
      motivo: "cambio",
    });
    const despues = new Date((devolucion.saldoVenceEn as Date).getTime() + 1);
    const vencidas = await listarSaldosNotas(
      encargada1,
      { localId: tienda2, estado: "vencida", desde: hoy(), hasta: hoy() },
      despues,
    );
    expect(vencidas.notas.find((n) => n.notaCreditoId === devolucion.notaCreditoId)?.estado).toBe(
      "vencida",
    );
    expect(vencidas.totales.vencida.cantidad).toBeGreaterThanOrEqual(1);
  });

  it("una nota reembolsada por falla no dejó saldo: no sale en ninguna lista", async () => {
    const { devolucion } = await devolucionHecha({
      precio: "40.00",
      cantidad: 1,
      devolver: 1,
      motivo: "falla",
      reembolso: true,
    });
    for (const estado of ["vigente", "usada", "vencida"] as const) {
      const lista = await listarSaldosNotas(admin, { localId: tienda2, estado });
      expect(lista.notas.some((n) => n.notaCreditoId === devolucion.notaCreditoId)).toBe(false);
    }
  });

  it("la encargada no ve otra tienda y la vendedora no tiene el reporte", async () => {
    const [tda1] = await db().select({ id: local.id }).from(local).where(eq(local.codigo, "TDA1"));
    expect(await codigoDe(listarSaldosNotas(encargada1, { localId: tda1?.id ?? null }))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(listarSaldosNotas(vendedora))).toBe("NO_AUTORIZADO");
    // Sin tienda en el filtro, la encargada solo ve la suya.
    const todas = await listarSaldosNotas(encargada1, { estado: "vigente" });
    expect(todas.notas.every((n) => n.localId === tienda2)).toBe(true);
  });
});

describe("devoluciones", () => {
  it("filtra por SKU y suma unidades, monto y lo que fue por falla", async () => {
    const cambio = await devolucionHecha({
      precio: "34.90",
      cantidad: 3,
      devolver: 1,
      motivo: "cambio",
    });
    const r = await listarDevoluciones(encargada1, {
      localId: tienda2,
      desde: hoy(),
      hasta: hoy(),
      sku: cambio.codigoSku,
    });
    expect(r.lineas).toHaveLength(1);
    expect(r.lineas[0]).toMatchObject({
      devolucionId: cambio.devolucion.devolucionId,
      notaCreditoId: cambio.devolucion.notaCreditoId,
      ventaOriginal: `${cambio.venta.serie}-${String(cambio.venta.correlativo)}`,
      vendedora: vendedora.nombre,
      registro: encargada1.nombre,
      motivo: "cambio",
      codigoSku: cambio.codigoSku,
      cantidad: 1,
      total: "34.90",
      reembolso: false,
    });
    expect(r.totales).toEqual({
      devoluciones: 1,
      unidades: 1,
      total: "34.90",
      devolucionesPorFalla: 0,
      unidadesPorFalla: 0,
    });
    expect(r.vendedoras.some((v) => v.id === vendedora.id)).toBe(true);
  });

  it("por falla: cuenta aparte y se filtra por motivo y por la vendedora de la venta", async () => {
    const falla = await devolucionHecha({
      precio: "40.00",
      cantidad: 2,
      devolver: 2,
      motivo: "falla",
      reembolso: true,
    });
    const filtros = { localId: tienda2, desde: hoy(), hasta: hoy(), sku: falla.codigoSku };
    const r = await listarDevoluciones(admin, { ...filtros, motivo: "falla" });
    expect(r.lineas.map((l) => l.devolucionId)).toEqual([falla.devolucion.devolucionId]);
    expect(r.lineas[0]?.reembolso).toBe(true);
    expect(r.totales).toMatchObject({ unidades: 2, devolucionesPorFalla: 1, unidadesPorFalla: 2 });

    expect((await listarDevoluciones(admin, { ...filtros, motivo: "cambio" })).lineas).toEqual([]);
    expect(
      (await listarDevoluciones(admin, { ...filtros, vendedoraId: encargada1.id })).lineas,
    ).toEqual([]);
    expect(
      (await listarDevoluciones(admin, { ...filtros, vendedoraId: vendedora.id })).lineas,
    ).toHaveLength(1);
  });

  it("un texto con comodines se busca tal cual", async () => {
    const r = await listarDevoluciones(admin, { localId: tienda2, sku: "%_%" });
    expect(r.lineas).toEqual([]);
  });

  it("la vendedora no tiene el reporte", async () => {
    expect(await codigoDe(listarDevoluciones(vendedora))).toBe("NO_AUTORIZADO");
  });
});
