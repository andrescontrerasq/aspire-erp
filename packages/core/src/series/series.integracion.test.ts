// Número de serie en los flujos de stock contra PostgreSQL (docs/modulos/garantias.md, sección 4;
// casos GS-06, 07, 11 a 22). Se corre con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  ajusteInventario,
  almacen,
  existencia,
  local,
  movimientoKardex,
  numeroSerie,
  sku,
  ventaLinea,
} from "@aspire/db/schema";
import { and, count, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aprobarAjuste, crearAjusteEn, crearAjusteManual } from "../inventario/servicio-ajustes";
import {
  abrirToma,
  cerrarConteoDeToma,
  marcarZonaContada,
  registrarLectura,
} from "../inventario/servicio-tomas";
import { obtenerToma } from "../inventario/consultas-tomas";
import {
  crearTransferencia,
  enviarTransferencia,
  recibirTransferencia,
} from "../inventario/servicio-transferencias";
import { crearLocalDePrueba } from "../inventario/stock-de-prueba";
import { despacharPedido } from "../pedidos/servicio-despacho";
import { codigoDe } from "../pruebas/integracion";
import {
  cargarStock,
  pedidoPagado,
  prepararPedidos,
  type ContextoPedidos,
} from "../pruebas/pedidos";
import { cajaLista, PIN, prepararPos, skuConStock as skuPos, ventaSimple } from "../pruebas/pos";
import { anularVenta } from "../ventas/servicio-anulacion";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import { activarSerie, desactivarSerie, descuadresDeSeries } from "./servicio-activacion";
import type { ActorConDatos } from "../acceso/servicio";

const db = () => obtenerDb();
let ctx: ContextoPedidos;
let pos: Awaited<ReturnType<typeof prepararPos>>;

beforeAll(async () => {
  ctx = await prepararPedidos();
  pos = await prepararPos("it.ser");
});

afterAll(async () => {
  await cerrarDb();
});

const nueva = () => `SN-${randomBytes(5).toString("hex").toUpperCase()}`;

async function productoDe(skuId: string): Promise<string> {
  const [f] = await db().select({ p: sku.productoId }).from(sku).where(eq(sku.id, skuId));
  return f?.p ?? "";
}

async function serie(skuId: string, s: string) {
  const [f] = await db()
    .select()
    .from(numeroSerie)
    .where(and(eq(numeroSerie.productoId, await productoDe(skuId)), eq(numeroSerie.serie, s)));
  return f;
}

async function saldo(almacenId: string, skuId: string): Promise<number> {
  const [f] = await db()
    .select({ cantidad: existencia.cantidad })
    .from(existencia)
    .where(and(eq(existencia.almacenId, almacenId), eq(existencia.skuId, skuId)));
  return f?.cantidad ?? 0;
}

/** Activa la serie en un SKU sin stock y le carga `series` en el almacén como inventario inicial. */
async function conSeries(
  skuId: string,
  almacenId: string,
  series: readonly string[],
  actor: ActorConDatos = ctx.operaciones,
): Promise<void> {
  const productoId = await productoDe(skuId);
  const [p] = await db()
    .select({ n: count() })
    .from(numeroSerie)
    .where(eq(numeroSerie.productoId, productoId));
  if ((p?.n ?? 0) === 0) {
    try {
      await activarSerie(ctx.admin, { productoId, series: [] }, null);
    } catch (error) {
      if ((error as { codigo?: string }).codigo !== "SERIE_YA_ACTIVA") throw error;
    }
  }
  const { id } = await db().transaction((tx) =>
    crearAjusteEn(tx, {
      actorId: actor.id,
      almacenId,
      motivo: "inventario_inicial",
      observacion: "Series de prueba",
      lineas: [
        {
          skuId,
          cantidadContada: series.length,
          costoUnitario: "20.000000",
          series: series.map((s) => ({ serie: s, sentido: "entra" as const })),
        },
      ],
      ip: null,
    }),
  );
  await aprobarAjuste(ctx.admin, id, null);
}

describe("pedido por chat: serie por asignar y despacho (GS-11 a GS-13)", () => {
  it("al pagar queda por asignar; sin serie no se despacha; con serie queda vendida", async () => {
    const skuId = await skuPedido();
    const [a, b] = [nueva(), nueva()];
    await conSeries(skuId, ctx.almacenCentral, [a, b]);
    const productoId = await productoDe(skuId);
    const { pedidoId, ventaId } = await pedidoPagado(ctx, [[skuId, 1]]);
    // GS-11: existencia 1, series en stock 2 = 1 + 1 por asignar.
    expect(await saldo(ctx.almacenCentral, skuId)).toBe(1);
    expect(await descuadresDeSeries(db(), productoId)).toEqual([]);

    // GS-12
    expect(
      await codigoDe(
        despacharPedido(ctx.operaciones, pedidoId, { courier: "Moto", guia: "G1" }, null),
      ),
    ).toBe("SERIES_INCOMPLETAS");
    // GS-13
    await despacharPedido(
      ctx.operaciones,
      pedidoId,
      { courier: "Moto", guia: "G1", series: { [skuId]: [b] } },
      null,
    );
    const [linea] = await db()
      .select({ id: ventaLinea.id })
      .from(ventaLinea)
      .where(and(eq(ventaLinea.ventaId, ventaId), eq(ventaLinea.skuId, skuId)));
    const vendida = await serie(skuId, b);
    expect(vendida?.estado).toBe("vendida");
    expect(vendida?.ventaLineaId).toBe(linea?.id);
    expect((await serie(skuId, a))?.estado).toBe("en_stock");
    expect(await descuadresDeSeries(db(), productoId)).toEqual([]);
  });
});

async function skuPedido(): Promise<string> {
  const { skuConStock } = await import("../pruebas/pedidos");
  return skuConStock(ctx, { centro: 0 });
}

describe("transferencia con series (GS-06 y GS-07)", () => {
  it("recibe solo lo que venía; lo que no llegó sigue en tránsito", async () => {
    const skuId = await skuPedido();
    const [s1, s2, s3] = [nueva(), nueva(), nueva()];
    await conSeries(skuId, ctx.almacenCentral, [s1, s2, s3]);
    const tr = await crearTransferencia(
      ctx.operaciones,
      {
        almacenOrigenId: ctx.almacenCentral,
        almacenDestinoId: ctx.almacenTda1,
        observacion: "",
        lineas: [{ skuId, cantidad: 2 }],
      },
      null,
    );
    expect(
      await codigoDe(
        enviarTransferencia(ctx.operaciones, tr.id, null, new Date(), { [skuId]: [s1] }),
      ),
    ).toBe("SERIES_INCOMPLETAS");
    await enviarTransferencia(ctx.operaciones, tr.id, null, new Date(), { [skuId]: [s1, s2] });
    expect((await serie(skuId, s1))?.estado).toBe("en_transito");

    const r = await recibirTransferencia(
      ctx.admin,
      { transferenciaId: tr.id, lecturas: [], series: [s1, s3] },
      null,
    );
    expect(r.seriesQueNoVenian).toEqual([s3]);
    expect(r.ajusteFaltanteId).not.toBeNull();
    const llego = await serie(skuId, s1);
    expect(llego?.estado).toBe("en_stock");
    expect(llego?.almacenId).toBe(ctx.almacenTda1);
    expect((await serie(skuId, s2))?.estado).toBe("en_transito");
    expect((await serie(skuId, s3))?.almacenId).toBe(ctx.almacenCentral);
    expect(await saldo(ctx.almacenTda1, skuId)).toBe(1);
    expect(await descuadresDeSeries(db(), await productoDe(skuId))).toEqual([]);

    // El faltante se aprueba como cualquier ajuste: la serie sale de tránsito a baja.
    const [aj] = await db()
      .select({ id: ajusteInventario.id })
      .from(ajusteInventario)
      .where(eq(ajusteInventario.id, r.ajusteFaltanteId ?? ""));
    await aprobarAjuste(ctx.operaciones, aj?.id ?? "", null);
    expect((await serie(skuId, s2))?.estado).toBe("baja");
  });
});

describe("ajuste con series (GS-16)", () => {
  it("un ajuste dañado pide la serie; al aprobarse queda de baja", async () => {
    const skuId = await skuPedido();
    const [a, b] = [nueva(), nueva()];
    await conSeries(skuId, ctx.almacenTda1, [a, b]);
    const datos = {
      almacenId: ctx.almacenTda1,
      motivo: "dañado" as const,
      observacion: "Pantalla rota",
      lineas: [{ skuId, diferencia: -1 }],
    };
    expect(await codigoDe(crearAjusteManual(ctx.operaciones, datos, null))).toBe(
      "SERIES_INCOMPLETAS",
    );
    const { id } = await crearAjusteManual(
      ctx.operaciones,
      { ...datos, lineas: [{ skuId, diferencia: -1, series: [a.toLowerCase()] }] },
      null,
    );
    await aprobarAjuste(ctx.admin, id, null);
    expect((await serie(skuId, a))?.estado).toBe("baja");
    expect((await serie(skuId, b))?.estado).toBe("en_stock");
    expect(await saldo(ctx.almacenTda1, skuId)).toBe(1);
  });
});

describe("venta, anulación y devolución con serie (GS-14 y GS-15)", () => {
  it("la anulación devuelve la serie al stock; la devolución solo acepta series de esa venta", async () => {
    const skuId = await skuPos({ precio: "236.00", stock: 0, costo: "100.000000" });
    const [a, b, c] = [nueva(), nueva(), nueva()];
    await conSeries(skuId, pos.almacenTda2, [a, b, c]);
    const vender = async (s: string) => {
      const { token } = await cajaLista();
      const v = await registrarVenta(
        pos.vendedora,
        token,
        { ...ventaSimple(skuId, 1, "236.00"), lineas: [{ skuId, cantidad: 1, series: [s] }] },
        null,
      );
      const [l] = await db()
        .select({ id: ventaLinea.id })
        .from(ventaLinea)
        .where(eq(ventaLinea.ventaId, v.ventaId));
      return { token, ventaId: v.ventaId, lineaId: l?.id ?? "" };
    };
    // GS-15
    const v1 = await vender(a);
    await anularVenta(
      pos.encargada1,
      v1.token,
      { ventaId: v1.ventaId, aprobadorId: pos.encargada2.id, pin: PIN, motivo: "Prueba de serie" },
      null,
    );
    expect((await serie(skuId, a))?.estado).toBe("en_stock");
    // GS-14
    const v2 = await vender(b);
    await vender(c);
    const devolver = (s: string) =>
      registrarDevolucion(
        pos.encargada1,
        v2.token,
        {
          ventaId: v2.ventaId,
          lineas: [{ ventaLineaId: v2.lineaId, cantidad: 1, series: [s] }],
          motivo: "cambio",
          condicionesConfirmadas: true,
        },
        null,
      );
    expect(await codigoDe(devolver(c))).toBe("SERIE_NO_ES_DE_LA_VENTA");
    await devolver(b);
    expect((await serie(skuId, b))?.estado).toBe("en_stock");
    expect(await descuadresDeSeries(db(), await productoDe(skuId))).toEqual([]);
  });
});

describe("activación con stock (GS-19, GS-20 y GS-22)", () => {
  it("registra las series que cuadran con el stock, sin mover el kardex", async () => {
    const skuId = await skuPedido();
    await cargarStock(skuId, "TDA1", 2);
    const productoId = await productoDe(skuId);
    const movimientos = async () =>
      (
        await db()
          .select({ n: count() })
          .from(movimientoKardex)
          .where(eq(movimientoKardex.skuId, skuId))
      )[0]?.n;
    const antes = await movimientos();
    const [a, b] = [nueva(), nueva()];
    expect(
      await codigoDe(
        activarSerie(
          ctx.admin,
          { productoId, series: [{ skuId, almacenId: ctx.almacenTda1, series: [a] }] },
          null,
        ),
      ),
    ).toBe("SERIES_NO_CUADRAN");
    expect(
      await codigoDe(
        activarSerie(
          ctx.operaciones,
          { productoId, series: [{ skuId, almacenId: ctx.almacenTda1, series: [a, b] }] },
          null,
        ),
      ),
    ).toBe("NO_AUTORIZADO");
    const r = await activarSerie(
      ctx.admin,
      { productoId, series: [{ skuId, almacenId: ctx.almacenTda1, series: [a, b] }] },
      null,
    );
    expect(r.seriesCreadas).toBe(2);
    expect((await serie(skuId, a))?.origen).toBe("inicial");
    expect(await movimientos()).toBe(antes);
    expect(await codigoDe(desactivarSerie(ctx.admin, productoId, "Ya no", null))).toBe(
      "PRODUCTO_CON_STOCK",
    );
  });
});

describe("toma con series (GS-17)", () => {
  it("sale la serie que faltó y entra la que sobró", async () => {
    const codigo = `IT${randomBytes(2).toString("hex").toUpperCase()}`;
    await crearLocalDePrueba({ codigo, creadoPor: "demo.admin" });
    const [alm] = await db()
      .select({ id: almacen.id })
      .from(almacen)
      .innerJoin(local, eq(local.id, almacen.localId))
      .where(and(eq(local.codigo, codigo), eq(almacen.tipo, "normal")));
    const almacenId = alm?.id ?? "";
    const skuId = await skuPedido();
    const [a, b, z] = [nueva(), nueva(), nueva()];
    await conSeries(skuId, almacenId, [a, b]);
    const [codigoSku] = await db().select({ c: sku.codigoSku }).from(sku).where(eq(sku.id, skuId));
    const toma = await abrirToma(
      ctx.operaciones,
      { almacenId, tipo: "completa", categoriaIds: [], marcaIds: [], zonas: ["Todo"] },
      null,
    );
    const [zona] = (await obtenerToma(ctx.operaciones, toma.id)).zonas;
    const leer = (s?: string) =>
      registrarLectura(ctx.admin, {
        tomaId: toma.id,
        zonaId: zona?.id ?? null,
        codigo: codigoSku?.c ?? "",
        cantidad: 1,
        ...(s ? { serie: s } : {}),
      });
    expect(await codigoDe(leer())).toBe("SERIE_REQUERIDA");
    await leer(a);
    expect(await codigoDe(leer(a))).toBe("SERIE_DUPLICADA");
    await leer(z);
    await marcarZonaContada(ctx.admin, { tomaId: toma.id, zonaId: zona?.id ?? "" });
    const conteo = await cerrarConteoDeToma(ctx.operaciones, toma.id, null);
    expect(conteo.ajusteId).not.toBeNull();
    await aprobarAjuste(ctx.admin, conteo.ajusteId ?? "", null);
    expect((await serie(skuId, b))?.estado).toBe("baja");
    const sobrante = await serie(skuId, z);
    expect(sobrante?.estado).toBe("en_stock");
    expect(sobrante?.almacenId).toBe(almacenId);
    expect(await saldo(almacenId, skuId)).toBe(2);
    expect(await descuadresDeSeries(db(), await productoDe(skuId))).toEqual([]);
  });
});
