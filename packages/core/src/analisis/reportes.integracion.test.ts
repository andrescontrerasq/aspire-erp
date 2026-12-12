// Reportes de Análisis contra el PostgreSQL local (docs/modulos/analisis.md, secciones 4 a 7 y
// casos MR-03, MR-06, SP-04 y los permisos de la sección 7). Requiere `pnpm db:migrate`,
// `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
import { obtenerDb } from "@aspire/db";
import { producto, sku } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { aTexto, monto, sumar } from "../dinero";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, PIN, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { anularVenta } from "../ventas/servicio-anulacion";
import { buscarVentaParaDevolver, registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import { hojasCurvaTallas, hojasMargen, hojasStockParado } from "./excel-reportes";
import { reporteCurvaTallas, reporteMargen, reporteStockParado } from "./servicio-reportes";

let admin: ActorConDatos;
let encargada: ActorConDatos;
let tienda2: string;
let skuId: string;
let nombreProducto: string;

beforeAll(async () => {
  const ctx = await prepararPos("it.reportes");
  admin = ctx.admin;
  encargada = ctx.encargada1;
  tienda2 = ctx.tienda2;
  const vendedora = ctx.vendedora;
  const { token } = await cajaLista();
  skuId = await skuConStock({ precio: "59.00", stock: 10, costo: "25" });
  const [fila] = await obtenerDb()
    .select({ nombre: producto.nombre })
    .from(sku)
    .innerJoin(producto, eq(producto.id, sku.productoId))
    .where(eq(sku.id, skuId));
  nombreProducto = fila?.nombre ?? "";

  // 2 vendidas (base 100.00, costo 50.00) y 1 devuelta (base 50.00, costo 25.00).
  const vendida = await registrarVenta(vendedora, token, ventaSimple(skuId, 2, "118.00"), null);
  const buscada = await buscarVentaParaDevolver(encargada, {
    serie: vendida.serie,
    correlativo: vendida.correlativo,
  });
  await registrarDevolucion(
    encargada,
    token,
    {
      ventaId: vendida.ventaId,
      lineas: [{ ventaLineaId: buscada.lineas[0]?.ventaLineaId ?? "", cantidad: 1 }],
      motivo: "falla",
      condicionesConfirmadas: false,
      reembolso: { medio: "efectivo" },
    },
    null,
  );
  // Una venta anulada no cuenta (MR-06).
  const anulada = await registrarVenta(vendedora, token, ventaSimple(skuId, 1, "59.00"), null);
  await anularVenta(
    vendedora,
    token,
    { ventaId: anulada.ventaId, aprobadorId: encargada.id, pin: PIN, motivo: "Error" },
    null,
  );
});

describe("margen real", () => {
  it("MR-03 y MR-06: la devolución resta al costo original; la anulada no cuenta", async () => {
    const r = await reporteMargen(admin, { localId: tienda2, agrupar: "producto" });
    const fila = r.filas.find((f) => f.nombre === nombreProducto);
    expect(fila).toMatchObject({
      unidades: 1,
      ventaNeta: "50.00",
      costo: "25.00",
      margen: "25.00",
      margenPct: "50.0",
    });
    // El total es la suma de los grupos, sin volver a redondear.
    expect(r.total.ventaNeta).toBe(aTexto(sumar(...r.filas.map((f) => monto(f.ventaNeta)))));
  });

  it("solo con reportes.margen: la encargada y el contador no lo ven", async () => {
    expect(await codigoDe(reporteMargen(encargada, {}))).toBe("NO_AUTORIZADO");
    expect(await codigoDe(reporteMargen(await actorDemo("demo.contador"), {}))).toBe(
      "NO_AUTORIZADO",
    );
    const gerente = await reporteMargen(await actorDemo("demo.gerente"), {});
    expect(gerente.anterior.hasta < gerente.desde).toBe(true);
  });
});

describe("stock parado", () => {
  it("SP-04: lo recién llegado no aparece", async () => {
    const r = await reporteStockParado(admin, { dias: 60, localId: tienda2 });
    expect(r.filas.some((f) => f.skuId === skuId)).toBe(false);
    expect(r.conCostos).toBe(true);
    expect(r.total).not.toBeNull();
  });

  it("A3: la encargada ve su tienda sin costos ni valor; la vendedora no lo ve", async () => {
    const r = await reporteStockParado(encargada, { dias: 90 });
    expect(r.conCostos).toBe(false);
    expect(r.total).toBeNull();
    expect(r.filas.every((f) => f.costoPromedio === null && f.valor === null)).toBe(true);
    expect(r.filas.every((f) => f.local === "TDA2")).toBe(true);
    expect(r.locales.map((l) => l.codigo)).toEqual(["TDA2"]);
    expect(await codigoDe(reporteStockParado(await actorDemo("demo.vendedora"), {}))).toBe(
      "NO_AUTORIZADO",
    );
  });
});

describe("curva de tallas", () => {
  it("un producto de talla única no entra (CT-05); compras no ve la curva", async () => {
    const r = await reporteCurvaTallas(admin, { localId: tienda2 });
    expect(r.curvas.some((c) => c.producto === nombreProducto)).toBe(false);
    expect(await codigoDe(reporteCurvaTallas(await actorDemo("demo.compras"), {}))).toBe(
      "NO_AUTORIZADO",
    );
    const deEncargada = await reporteCurvaTallas(encargada, {});
    expect(deEncargada.dineroEnTallasLentas).toBeNull();
  });
});

describe("CT-07: el Excel tiene los mismos números que la pantalla", () => {
  it("margen, stock parado y curva (con el historial de demo, si está cargado)", async () => {
    const margen = await reporteMargen(admin, { desde: "2026-01-01", agrupar: "marca" });
    const hojaMargen = hojasMargen(margen)[0]?.filas ?? [];
    const filaTotal = hojaMargen.find((f) => f[0] === "Total");
    expect(filaTotal?.[2]).toEqual({ soles: margen.total.ventaNeta });
    expect(filaTotal?.[4]).toEqual({ soles: margen.total.margen });
    // Una fila por grupo, con su venta neta tal cual.
    for (const f of margen.filas) {
      expect(hojaMargen.find((h) => h[0] === f.nombre)?.[2]).toEqual({ soles: f.ventaNeta });
    }

    const parado = await reporteStockParado(admin, { dias: 60 });
    const resumen = hojasStockParado(parado)[0]?.filas ?? [];
    expect(resumen.find((f) => f[0] === "Valor parado")?.[1]).toEqual({
      soles: parado.total?.parado,
    });
    expect(hojasStockParado(parado)[1]?.filas).toHaveLength(parado.filas.length + 1);

    const curva = await reporteCurvaTallas(admin, { desde: "2026-01-01" });
    const filasCurva = hojasCurvaTallas(curva)[0]?.filas ?? [];
    expect(filasCurva[1]).toEqual([
      "En tallas que casi no se venden (a costo)",
      { soles: curva.dineroEnTallasLentas },
    ]);
    const tallas = curva.curvas.reduce((s, c) => s + c.curva.tallas.length, 0);
    expect(filasCurva.length).toBe(6 + tallas);
  });
});
