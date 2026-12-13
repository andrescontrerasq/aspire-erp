// Stock mínimo y reposición contra PostgreSQL (docs/modulos/inventario.md, sección 16.8): el
// disponible y el en camino cuadran con el kardex, las reservas, las transferencias y las órdenes;
// solo admin y operaciones guardan mínimos, con su auditoría. Se corren con `pnpm test:integracion`.
import { randomUUID } from "node:crypto";
import { cerrarDb, obtenerDb } from "@aspire/db";
import { movimientoKardex, registroAuditoria, reservaStock, stockMinimo } from "@aspire/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import {
  crearOrden,
  crearProveedor,
  enviarOrdenALiberacion,
  liberarOrden,
  recibirOrden,
} from "../compras";
import { actorDemo, almacenTransito, codigoDe, rucAlAzar } from "../pruebas/integracion";
import { prepararPedidos, skuConStock, type ContextoPedidos } from "../pruebas/pedidos";
import {
  cajaLista,
  prepararPos,
  skuConStock as skuConStockTda2,
  ventaSimple,
} from "../pruebas/pos";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  consultarReposicion,
  guardarStockMinimos,
  leerStockMinimoDeExcel,
  listarSinMinimoConVentas,
  marcasBajoMinimo,
  minimosDeProducto,
} from "./servicio-stock-minimo";
import { crearTransferencia, enviarTransferencia } from "./servicio-transferencias";

let ctx: ContextoPedidos;
let compras: ActorConDatos;
let contador: ActorConDatos;

beforeAll(async () => {
  ctx = await prepararPedidos();
  compras = await actorDemo("demo.compras");
  contador = await actorDemo("demo.contador");
});

afterAll(async () => {
  await cerrarDb();
});

const HORA = 60 * 60 * 1000;

async function sumaKardex(almacenId: string, skuId: string): Promise<number> {
  const [f] = await obtenerDb()
    .select({ n: sql<number>`coalesce(sum(${movimientoKardex.cantidad}), 0)::int` })
    .from(movimientoKardex)
    .where(and(eq(movimientoKardex.almacenId, almacenId), eq(movimientoKardex.skuId, skuId)));
  return f?.n ?? 0;
}

/** Orden emitida a TDA1 por `cantidad`, al valor sin IGV dado, y una recepción parcial. */
async function ordenParcial(skuId: string, cantidad: number, recibir: number, valor: string) {
  const ruc = rucAlAzar();
  const { id: proveedorId } = await crearProveedor(
    ctx.admin,
    {
      ruc,
      razonSocial: `Mayorista ${ruc}`,
      contacto: null,
      telefono: null,
      email: null,
      direccion: null,
    },
    null,
  );
  const { id } = await crearOrden(
    compras,
    {
      proveedorId,
      almacenDestinoId: ctx.almacenTda1,
      fecha: "2026-12-10",
      conCreditoFiscal: true,
      observacion: "",
      lineas: [
        { skuId, cantidad, afectacionIgv: "10", precio: { tipo: "valor_unitario", monto: valor } },
      ],
    },
    null,
  );
  const { nivelesRequeridos } = await enviarOrdenALiberacion(compras, id, null);
  for (const quien of [ctx.operaciones, ctx.admin, ctx.gerente].slice(0, nivelesRequeridos)) {
    await liberarOrden(quien, id, null);
  }
  await recibirOrden(ctx.admin, { ordenId: id, lecturas: [{ skuId, cantidad: recibir }] }, null);
  return { proveedorId, razonSocial: `Mayorista ${ruc}` };
}

describe("disponible y en camino cuadran con kardex, reservas, transferencias y órdenes", () => {
  it("arma la fila bajo mínimo y la sugerencia con los datos reales", async () => {
    const ahora = new Date();
    // Central 20, TDA1 6.
    const skuId = await skuConStock(ctx, { centro: 20, tienda: 6 });
    // Orden a TDA1 por 10, se reciben 4: TDA1 queda con 10 y faltan 6 de la orden.
    const { proveedorId, razonSocial } = await ordenParcial(skuId, 10, 4, "25.000000");
    // Transferencia enviada CEN → TDA1 con 3, sin recibir.
    const tr = await crearTransferencia(
      ctx.operaciones,
      {
        almacenOrigenId: ctx.almacenCentral,
        almacenDestinoId: ctx.almacenTda1,
        observacion: "",
        lineas: [{ skuId, cantidad: 3 }],
      },
      null,
    );
    await enviarTransferencia(ctx.operaciones, tr.id, null);
    // Reserva vigente de 2 y una «activa» vencida de 5 (caso 4: no cuenta).
    await obtenerDb()
      .insert(reservaStock)
      .values([
        {
          origen: "pedido_mensaje",
          origenId: randomUUID(),
          skuId,
          almacenId: ctx.almacenTda1,
          cantidad: 2,
          venceEn: new Date(ahora.getTime() + HORA),
        },
        {
          origen: "pedido_mensaje",
          origenId: randomUUID(),
          skuId,
          almacenId: ctx.almacenTda1,
          cantidad: 5,
          venceEn: new Date(ahora.getTime() - HORA),
        },
      ]);
    // Mínimo 9, máximo 20 en TDA1.
    await guardarStockMinimos(
      ctx.operaciones,
      { cambios: [{ skuId, almacenId: ctx.almacenTda1, minimo: 9, maximo: 20 }] },
      null,
    );

    const kardexTda1 = await sumaKardex(ctx.almacenTda1, skuId);
    expect(kardexTda1).toBe(10);
    const vista = await consultarReposicion(ctx.operaciones, {}, ahora);
    const fila = vista.filas.find((f) => f.skuId === skuId);
    expect(fila).toMatchObject({
      almacenId: ctx.almacenTda1,
      existencia: kardexTda1,
      reservado: 2,
      disponible: 8,
      enCamino: 3 + 6,
      minimo: 9,
      maximo: 20,
      objetivo: 20,
      faltante: 20 - 8 - 9,
      bajoMinimo: true,
      agotado: false,
    });
    // El central (17 tras enviar 3, sin mínimo) dona los 3 que faltan: no se compra.
    expect(
      vista.sugerencia.transferencias.flatMap((t) =>
        t.lineas
          .filter((l) => l.skuId === skuId)
          .map((l) => ({ origen: t.origenAlmacenId, destino: t.destinoAlmacenId, ...l })),
      ),
    ).toEqual([{ origen: ctx.almacenCentral, destino: ctx.almacenTda1, skuId, cantidad: 3 }]);
    expect(vista.sugerencia.compras.flatMap((c) => c.lineas).some((l) => l.skuId === skuId)).toBe(
      false,
    );
    expect(vista.conCostos).toBe(true);

    // Si el central tuviera mínimo 17, no dona: se compra al último proveedor a su valor sin IGV.
    await guardarStockMinimos(
      ctx.admin,
      { cambios: [{ skuId, almacenId: ctx.almacenCentral, minimo: 17, maximo: null }] },
      null,
    );
    const otra = await consultarReposicion(ctx.operaciones, {}, ahora);
    const compra = otra.sugerencia.compras.find((c) => c.lineas.some((l) => l.skuId === skuId));
    expect(compra?.proveedorId).toBe(proveedorId);
    expect(otra.proveedores[proveedorId]).toBe(razonSocial);
    expect(compra?.lineas.find((l) => l.skuId === skuId)).toEqual({
      skuId,
      almacenDestinoId: ctx.almacenTda1,
      cantidad: 3,
      costoReferencia: "25.000000",
    });

    // La encargada de TDA1 ve su fila, sin el costo de referencia; la marca en «Stock» sale.
    const suya = await consultarReposicion(ctx.encargada, {}, ahora);
    expect(suya.filas.some((f) => f.skuId === skuId)).toBe(true);
    expect(suya.conCostos).toBe(false);
    expect(
      suya.sugerencia.compras.flatMap((c) => c.lineas).find((l) => l.skuId === skuId)
        ?.costoReferencia,
    ).toBeNull();
    expect(await marcasBajoMinimo(ctx.vendedora, [skuId], ahora)).toEqual([
      { almacenId: ctx.almacenTda1, skuId },
    ]);
  });
});

describe("quién guarda mínimos (stock_minimo.gestionar)", () => {
  it("una vendedora, una encargada y un contador no guardan ni leen la grilla", async () => {
    const skuId = await skuConStock(ctx, { centro: 1 });
    const cambio = { cambios: [{ skuId, almacenId: ctx.almacenTda1, minimo: 5, maximo: null }] };
    for (const actor of [ctx.vendedora, ctx.encargada, contador]) {
      expect(await codigoDe(guardarStockMinimos(actor, cambio, null))).toBe("NO_AUTORIZADO");
      expect(await codigoDe(leerStockMinimoDeExcel(actor, []))).toBe("NO_AUTORIZADO");
    }
    expect(await codigoDe(consultarReposicion(contador))).toBe("NO_AUTORIZADO");
    const filas = await obtenerDb()
      .select({ id: stockMinimo.id })
      .from(stockMinimo)
      .where(eq(stockMinimo.skuId, skuId));
    expect(filas).toEqual([]);
  });
});

describe("guardar mínimos", () => {
  it("alta, cambio y baja con su auditoría; la grilla del producto los muestra", async () => {
    const skuId = await skuConStock(ctx, { centro: 1 });
    const clave = { skuId, almacenId: ctx.almacenTda1 };
    expect(
      await guardarStockMinimos(
        ctx.operaciones,
        { cambios: [{ ...clave, minimo: 5, maximo: 10 }] },
        null,
      ),
    ).toEqual({ altas: 1, cambios: 0, bajas: 0 });
    // Lo mismo otra vez no es un cambio.
    expect(
      await guardarStockMinimos(
        ctx.operaciones,
        { cambios: [{ ...clave, minimo: 5, maximo: 10 }] },
        null,
      ),
    ).toEqual({ altas: 0, cambios: 0, bajas: 0 });
    expect(
      await guardarStockMinimos(
        ctx.admin,
        { cambios: [{ ...clave, minimo: 8, maximo: null }] },
        null,
      ),
    ).toEqual({ altas: 0, cambios: 1, bajas: 0 });

    const [{ productoId } = { productoId: "" }] = await obtenerDb().execute<{
      productoId: string;
    }>(sql`select producto_id as "productoId" from erp.sku where id = ${skuId}`);
    const grilla = await minimosDeProducto(ctx.operaciones, productoId);
    expect(grilla.minimos).toEqual([{ ...clave, minimo: 8, maximo: null }]);
    expect(grilla.almacenes[0]?.esCentral).toBe(true);

    const [fila] = await obtenerDb()
      .select({ id: stockMinimo.id })
      .from(stockMinimo)
      .where(eq(stockMinimo.skuId, skuId));
    expect(
      await guardarStockMinimos(
        ctx.admin,
        { cambios: [{ ...clave, minimo: null, maximo: null }] },
        null,
      ),
    ).toEqual({ altas: 0, cambios: 0, bajas: 1 });

    const auditoria = await obtenerDb()
      .select({
        accion: registroAuditoria.accion,
        antes: registroAuditoria.antes,
        despues: registroAuditoria.despues,
      })
      .from(registroAuditoria)
      .where(
        and(
          eq(registroAuditoria.entidad, "stock_minimo"),
          eq(registroAuditoria.entidadId, fila?.id ?? ""),
        ),
      )
      .orderBy(registroAuditoria.fecha);
    expect(auditoria).toEqual([
      { accion: "crear", antes: null, despues: { ...clave, minimo: 5, maximo: 10 } },
      {
        accion: "modificar",
        antes: { ...clave, minimo: 5, maximo: 10 },
        despues: { ...clave, minimo: 8, maximo: null },
      },
      { accion: "modificar", antes: { ...clave, minimo: 8, maximo: null }, despues: null },
    ]);
  });

  it("caso 20: rechaza 0, −1, 2,5, máximo menor y el almacén de tránsito, sin guardar nada", async () => {
    const skuId = await skuConStock(ctx, { centro: 1 });
    const transito = await almacenTransito();
    const malos = [
      { skuId, almacenId: ctx.almacenTda1, minimo: 0, maximo: null },
      { skuId, almacenId: ctx.almacenTda1, minimo: -1, maximo: null },
      { skuId, almacenId: ctx.almacenTda1, minimo: 2.5, maximo: null },
      { skuId, almacenId: ctx.almacenTda1, minimo: 5, maximo: 4 },
      { skuId, almacenId: transito, minimo: 5, maximo: null },
    ];
    for (const malo of malos) {
      const codigo = await codigoDe(
        guardarStockMinimos(
          ctx.operaciones,
          // Uno bueno antes: todo o nada.
          { cambios: [{ skuId, almacenId: ctx.almacenCentral, minimo: 3, maximo: null }, malo] },
          null,
        ),
      );
      expect(codigo, JSON.stringify(malo)).toMatch(/^STOCK_(MINIMO|MAXIMO)_/);
    }
    const filas = await obtenerDb()
      .select({ id: stockMinimo.id })
      .from(stockMinimo)
      .where(eq(stockMinimo.skuId, skuId));
    expect(filas).toEqual([]);
  });

  it("un SKU inactivo con mínimo no alerta", async () => {
    const skuId = await skuConStock(ctx, { centro: 1 });
    await guardarStockMinimos(
      ctx.operaciones,
      { cambios: [{ skuId, almacenId: ctx.almacenTda1, minimo: 5, maximo: null }] },
      null,
    );
    expect((await consultarReposicion(ctx.operaciones)).filas.some((f) => f.skuId === skuId)).toBe(
      true,
    );
    await obtenerDb().execute(sql`update erp.sku set activo = false where id = ${skuId}`);
    expect((await consultarReposicion(ctx.operaciones)).filas.some((f) => f.skuId === skuId)).toBe(
      false,
    );
  });
});

describe("sin mínimo con ventas (caso 14)", () => {
  it("lo vendido en los últimos 90 días donde no hay mínimo aparece; con mínimo, no", async () => {
    const { vendedora } = await prepararPos(`it.smin${randomUUID().slice(0, 4)}`);
    const { token } = await cajaLista();
    const skuId = await skuConStockTda2({ precio: "30.00", stock: 5, costo: "10" });
    await registrarVenta(vendedora, token, ventaSimple(skuId, 3, "90"), null);

    const filas = await listarSinMinimoConVentas(ctx.operaciones);
    const fila = filas.find((f) => f.skuId === skuId);
    expect(fila?.unidades).toBe(3);
    await guardarStockMinimos(
      ctx.operaciones,
      { cambios: [{ skuId, almacenId: fila?.almacenId ?? "", minimo: 2, maximo: null }] },
      null,
    );
    expect((await listarSinMinimoConVentas(ctx.operaciones)).some((f) => f.skuId === skuId)).toBe(
      false,
    );
  });
});
