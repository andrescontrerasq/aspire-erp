// Pruebas de integración del inventario contra PostgreSQL (docs/modulos/inventario.md, sección 12).
// Se corren con `pnpm test:integracion` (ver src/pruebas/integracion.ts).
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  ajusteInventario,
  ajusteLinea,
  existencia,
  movimientoKardex,
  registroAuditoria,
} from "@aspire/db/schema";
import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, almacenDeLocal, crearSkuDePrueba, esperar } from "../pruebas/integracion";
import { StockInsuficiente } from "./errores";
import {
  aprobarAjuste,
  crearAjusteEn,
  crearAjusteManual,
  rechazarAjuste,
} from "./servicio-ajustes";
import { bloquearExistencias, clave, registrarMovimientos } from "./servicio-kardex";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let tienda: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  tienda = await almacenDeLocal("TDA1");
});

afterAll(async () => {
  await cerrarDb();
});

/** Operaciones crea el inventario inicial en borrador; quien lo apruebe es otra persona. */
async function borradorInicial(skuId: string, cantidad: number, costo: string) {
  return obtenerDb().transaction((tx) =>
    crearAjusteEn(tx, {
      actorId: operaciones.id,
      almacenId: tienda,
      motivo: "inventario_inicial",
      observacion: null,
      lineas: [{ skuId, cantidadContada: cantidad, costoUnitario: costo, costoEstimado: false }],
      ip: null,
    }),
  );
}

async function stockInicial(skuId: string, cantidad: number, costo: string) {
  const { id } = await borradorInicial(skuId, cantidad, costo);
  await aprobarAjuste(admin, id, null);
  return id;
}

async function saldo(skuId: string) {
  const [fila] = await obtenerDb()
    .select({ cantidad: existencia.cantidad, costoPromedio: existencia.costoPromedio })
    .from(existencia)
    .where(and(eq(existencia.almacenId, tienda), eq(existencia.skuId, skuId)));
  return fila ?? null;
}

async function kardexDe(skuId: string) {
  return obtenerDb()
    .select({
      tipo: movimientoKardex.tipo,
      cantidad: movimientoKardex.cantidad,
      costoUnitario: movimientoKardex.costoUnitario,
      costoTotal: movimientoKardex.costoTotal,
      saldoCantidad: movimientoKardex.saldoCantidad,
    })
    .from(movimientoKardex)
    .where(eq(movimientoKardex.skuId, skuId))
    .orderBy(asc(movimientoKardex.fecha), asc(movimientoKardex.id));
}

describe("aprobar ajustes", () => {
  it("el inventario inicial aprobado entra al kardex, a la existencia y a la auditoría", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const ajusteId = await stockInicial(skuId, 10, "30.00");

    expect(await saldo(skuId)).toEqual({ cantidad: 10, costoPromedio: "30.000000" });
    expect(await kardexDe(skuId)).toEqual([
      {
        tipo: "inventario_inicial",
        cantidad: 10,
        costoUnitario: "30.000000",
        costoTotal: "300.00",
        saldoCantidad: 10,
      },
    ]);
    const [aj] = await obtenerDb()
      .select({ estado: ajusteInventario.estado, aprobadoPor: ajusteInventario.aprobadoPor })
      .from(ajusteInventario)
      .where(eq(ajusteInventario.id, ajusteId));
    expect(aj).toEqual({ estado: "aprobado", aprobadoPor: admin.id });
    const auditoria = await obtenerDb()
      .select({ accion: registroAuditoria.accion })
      .from(registroAuditoria)
      .where(eq(registroAuditoria.entidadId, ajusteId));
    expect(auditoria.map((a) => a.accion).sort()).toEqual(["aprobar", "crear"]);
  });

  it("quien creó el ajuste no lo aprueba, ni por la app ni directo en la base", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const { id } = await borradorInicial(skuId, 5, "20.00");

    await expect(aprobarAjuste(operaciones, id, null)).rejects.toMatchObject({
      motivo: "separacion_funciones",
    });
    await expect(
      obtenerDb()
        .update(ajusteInventario)
        .set({ estado: "aprobado", aprobadoPor: operaciones.id, aprobadoEn: new Date() })
        .where(eq(ajusteInventario.id, id)),
    ).rejects.toThrow();
    expect(await saldo(skuId)).toBeNull();
  });

  it("merma y sobrante: la merma sale al promedio y el sobrante entra al promedio vigente", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await stockInicial(skuId, 10, "30.00");

    const merma = await crearAjusteManual(
      operaciones,
      { almacenId: tienda, motivo: "merma", observacion: "", lineas: [{ skuId, diferencia: -2 }] },
      null,
    );
    await aprobarAjuste(admin, merma.id, null);
    const sobrante = await crearAjusteManual(
      operaciones,
      {
        almacenId: tienda,
        motivo: "otro",
        observacion: "Apareció en la trastienda",
        lineas: [{ skuId, diferencia: 1 }],
      },
      null,
    );
    await aprobarAjuste(admin, sobrante.id, null);

    expect(await saldo(skuId)).toEqual({ cantidad: 9, costoPromedio: "30.000000" });
    expect((await kardexDe(skuId)).map((m) => [m.tipo, m.cantidad, m.costoTotal])).toEqual([
      ["inventario_inicial", 10, "300.00"],
      ["ajuste_salida", -2, "-60.00"],
      ["ajuste_ingreso", 1, "30.00"],
    ]);
    const [linea] = await obtenerDb()
      .select({ sistema: ajusteLinea.cantidadSistema, diferencia: ajusteLinea.diferencia })
      .from(ajusteLinea)
      .where(eq(ajusteLinea.ajusteId, merma.id));
    expect(linea).toEqual({ sistema: 10, diferencia: -2 });
  });

  it("un ajuste rechazado no mueve el kardex y ya no se puede aprobar", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await stockInicial(skuId, 4, "15.00");
    const robo = await crearAjusteManual(
      operaciones,
      { almacenId: tienda, motivo: "robo", observacion: "", lineas: [{ skuId, diferencia: -4 }] },
      null,
    );
    await rechazarAjuste(admin, robo.id, "Estaban en la vitrina", null);

    await expect(aprobarAjuste(admin, robo.id, null)).rejects.toMatchObject({
      codigo: "AJUSTE_NO_PENDIENTE",
    });
    expect(await saldo(skuId)).toEqual({ cantidad: 4, costoPromedio: "15.000000" });
  });
});

describe("concurrencia", () => {
  it("dos salidas simultáneas de la última unidad: una pasa y la otra recibe stock insuficiente", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const ajusteId = await stockInicial(skuId, 1, "30.00");
    const [linea] = await obtenerDb()
      .select({ id: ajusteLinea.id })
      .from(ajusteLinea)
      .where(eq(ajusteLinea.ajusteId, ajusteId));
    const origen = { ajusteLineaId: linea?.id ?? "" };

    // Cada transacción bloquea, espera un poco (para que la otra llegue) y saca 1.
    const vender = () =>
      obtenerDb().transaction(async (tx) => {
        const existencias = await bloquearExistencias(tx, [{ almacenId: tienda, skuId }]);
        await esperar(300);
        return registrarMovimientos(tx, {
          actorId: admin.id,
          existencias,
          movimientos: [
            { almacenId: tienda, skuId, pedido: { tipo: "ajuste_salida", cantidad: 1 }, origen },
          ],
        });
      });
    const resultados = await Promise.allSettled([vender(), vender()]);

    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rechazo = resultados.find((r) => r.status === "rejected");
    expect(rechazo?.status === "rejected" && rechazo.reason).toBeInstanceOf(StockInsuficiente);
    expect(await saldo(skuId)).toEqual({ cantidad: 0, costoPromedio: "30.000000" });
  });

  it("dos aprobaciones simultáneas de merma del último par: una pasa", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await stockInicial(skuId, 1, "50.00");
    const crear = () =>
      crearAjusteManual(
        operaciones,
        {
          almacenId: tienda,
          motivo: "dañado",
          observacion: "",
          lineas: [{ skuId, diferencia: -1 }],
        },
        null,
      );
    const [a, b] = [await crear(), await crear()];

    const resultados = await Promise.allSettled([
      aprobarAjuste(admin, a.id, null),
      aprobarAjuste(admin, b.id, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.find((r) => r.status === "rejected")).toMatchObject({
      reason: { codigo: "STOCK_INSUFICIENTE" },
    });
  });

  it("dos inventarios iniciales simultáneos del mismo SKU: el segundo ve que ya hay movimientos", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const [a, b] = [
      await borradorInicial(skuId, 3, "10.00"),
      await borradorInicial(skuId, 3, "10.00"),
    ];

    const resultados = await Promise.allSettled([
      aprobarAjuste(admin, a.id, null),
      aprobarAjuste(admin, b.id, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.find((r) => r.status === "rejected")).toMatchObject({
      reason: { codigo: "YA_TIENE_MOVIMIENTOS" },
    });
    expect(await saldo(skuId)).toEqual({ cantidad: 3, costoPromedio: "10.000000" });
  });
});

describe("integridad en la base", () => {
  it("la existencia siempre coincide con la suma del kardex y con su último saldo", async () => {
    const descuadres = await obtenerDb().execute(sql`
      with suma as (
        select almacen_id, sku_id, sum(cantidad)::int as cantidad
        from erp.movimiento_kardex group by almacen_id, sku_id
      ), ultimo as (
        select distinct on (almacen_id, sku_id) almacen_id, sku_id, saldo_cantidad, saldo_costo_promedio
        from erp.movimiento_kardex order by almacen_id, sku_id, fecha desc, id desc
      )
      select coalesce(e.sku_id, s.sku_id) as sku_id
      from erp.existencia e
      full join suma s on s.almacen_id = e.almacen_id and s.sku_id = e.sku_id
      left join ultimo u on u.almacen_id = coalesce(e.almacen_id, s.almacen_id)
                        and u.sku_id = coalesce(e.sku_id, s.sku_id)
      where e.cantidad is distinct from s.cantidad
         or e.cantidad is distinct from u.saldo_cantidad
         or e.costo_promedio is distinct from u.saldo_costo_promedio
    `);
    expect(descuadres).toEqual([]);
  });

  it("el kardex rechaza UPDATE y DELETE", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await stockInicial(skuId, 2, "12.00");
    const [mov] = await obtenerDb()
      .select({ id: movimientoKardex.id })
      .from(movimientoKardex)
      .where(eq(movimientoKardex.skuId, skuId));
    const id = mov?.id ?? "";

    await expect(
      obtenerDb().update(movimientoKardex).set({ cantidad: 99 }).where(eq(movimientoKardex.id, id)),
    ).rejects.toThrow();
    await expect(
      obtenerDb().delete(movimientoKardex).where(eq(movimientoKardex.id, id)),
    ).rejects.toThrow();
    expect(await kardexDe(skuId)).toHaveLength(1);
  });

  it("la base rechaza stock negativo aunque el código fallara", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await stockInicial(skuId, 1, "12.00");
    await expect(
      obtenerDb()
        .update(existencia)
        .set({ cantidad: -1 })
        .where(and(eq(existencia.almacenId, tienda), eq(existencia.skuId, skuId))),
    ).rejects.toThrow();
    // La red de seguridad no reemplaza a core: la existencia sigue cuadrando con el kardex.
    expect(await saldo(skuId)).toEqual({ cantidad: 1, costoPromedio: "12.000000" });
  });

  it("las existencias bloqueadas incluyen los SKUs sin fila todavía", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const bloqueadas = await obtenerDb().transaction((tx) =>
      bloquearExistencias(tx, [{ almacenId: tienda, skuId }]),
    );
    expect(bloqueadas.get(clave(tienda, skuId))).toEqual({
      almacenId: tienda,
      skuId,
      cantidad: 0,
      costoPromedio: null,
    });
  });
});
