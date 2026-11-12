// Consultas de inventario contra PostgreSQL (docs/modulos/inventario.md, sección 9).
// Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { sku } from "@aspire/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, almacenDeLocal, crearSkuDePrueba } from "../pruebas/integracion";
import { obtenerAjuste, listarAjustes } from "./consultas-ajustes";
import { consultarStock, kardexDeSku, valorizacionInventario } from "./consultas";
import { aprobarAjuste, crearAjusteEn, crearAjusteManual } from "./servicio-ajustes";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let vendedora: ActorConDatos;
let contador: ActorConDatos;
let tienda: string;
let central: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  vendedora = await actorDemo("demo.vendedora");
  contador = await actorDemo("demo.contador");
  tienda = await almacenDeLocal("TDA1");
  central = await almacenDeLocal("CEN");
});

afterAll(async () => {
  await cerrarDb();
});

async function inicial(
  almacenId: string,
  skuId: string,
  cantidad: number,
  costo: string,
  fecha?: Date,
) {
  const { id } = await obtenerDb().transaction((tx) =>
    crearAjusteEn(tx, {
      actorId: operaciones.id,
      almacenId,
      motivo: "inventario_inicial",
      observacion: null,
      lineas: [{ skuId, cantidadContada: cantidad, costoUnitario: costo, costoEstimado: true }],
      ip: null,
    }),
  );
  await aprobarAjuste(admin, id, null, fecha);
  return id;
}

describe("consultarStock", () => {
  it("muestra el stock de cada almacén a la vendedora, aunque sea de otra tienda", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await inicial(tienda, skuId, 4, "20.00");
    await inicial(central, skuId, 10, "20.00");

    const [datos] = await obtenerDb()
      .select({ codigo: sku.codigoSku })
      .from(sku)
      .where(eq(sku.id, skuId));
    const { filas } = await consultarStock(vendedora, {
      texto: datos?.codigo ?? "",
      categoriaId: null,
      soloConStock: true,
    });
    expect(filas).toHaveLength(1);
    const [fila] = filas;
    expect(fila?.cantidades).toEqual({ [tienda]: 4, [central]: 10 });
    expect(fila?.total).toBe(14);
  });

  it("el contador no ve stock", async () => {
    await expect(
      consultarStock(contador, { texto: null, categoriaId: null, soloConStock: true }),
    ).rejects.toMatchObject({ motivo: "rol" });
  });
});

describe("kardexDeSku", () => {
  it("los costos solo los ve quien tiene costos.ver; el documento de origen siempre", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await inicial(tienda, skuId, 5, "30.00");
    const merma = await crearAjusteManual(
      operaciones,
      { almacenId: tienda, motivo: "merma", observacion: "", lineas: [{ skuId, diferencia: -1 }] },
      null,
    );
    await aprobarAjuste(admin, merma.id, null);

    const filtros = { skuId, almacenId: tienda, desde: null, hasta: null };
    const conCostos = await kardexDeSku(operaciones, filtros);
    expect(conCostos?.conCostos).toBe(true);
    expect(
      conCostos?.movimientos.map((m) => [m.tipo, m.cantidad, m.saldoCantidad, m.costoTotal]),
    ).toEqual([
      ["inventario_inicial", 5, 5, "150.00"],
      ["ajuste_salida", -1, 4, "-30.00"],
    ]);
    expect(conCostos?.movimientos[1]?.documento).toEqual({
      tipo: "ajuste",
      id: merma.id,
      numero: merma.numero,
    });

    const sinCostos = await kardexDeSku(vendedora, filtros);
    expect(sinCostos?.conCostos).toBe(false);
    expect(sinCostos?.movimientos.map((m) => [m.cantidad, m.costoUnitario, m.costoTotal])).toEqual([
      [5, null, null],
      [-1, null, null],
    ]);
  });

  it("con fecha de inicio, arranca del saldo anterior", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await inicial(tienda, skuId, 6, "10.00", new Date("2026-01-15T15:00:00Z"));
    const vista = await kardexDeSku(admin, {
      skuId,
      almacenId: tienda,
      desde: "2026-02-01",
      hasta: null,
    });
    expect(vista?.saldoInicial).toEqual({ cantidad: 6, costoPromedio: "10.000000" });
    expect(vista?.movimientos).toEqual([]);
  });
});

describe("valorizacionInventario", () => {
  it("valoriza a una fecha pasada con la foto del kardex y marca el costo estimado", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    // Antes de la fecha consultada: 3 a S/ 12.50. Después: una merma que no debe contar.
    await inicial(central, skuId, 3, "12.50", new Date("2026-03-10T15:00:00Z"));
    const merma = await crearAjusteManual(
      operaciones,
      { almacenId: central, motivo: "merma", observacion: "", lineas: [{ skuId, diferencia: -3 }] },
      null,
    );
    await aprobarAjuste(admin, merma.id, null, new Date("2026-03-20T15:00:00Z"));

    const vista = await valorizacionInventario(admin, { fecha: "2026-03-15", almacenId: central });
    expect(vista.detalle?.filas.find((f) => f.skuId === skuId)).toMatchObject({
      cantidad: 3,
      costoPromedio: "12.500000",
      valor: "37.50",
      costoEstimado: true,
    });
    const hoy = await valorizacionInventario(admin, { fecha: null, almacenId: central });
    expect(hoy.detalle?.filas.find((f) => f.skuId === skuId)).toBeUndefined();
  });

  it("solo admin y operaciones ven la valorización", async () => {
    for (const actor of [vendedora, contador]) {
      await expect(
        valorizacionInventario(actor, { fecha: null, almacenId: null }),
      ).rejects.toMatchObject({
        motivo: "rol",
      });
    }
  });
});

describe("listarAjustes y obtenerAjuste", () => {
  it("la encargada solo ve los ajustes de su tienda; puede revisar quien no lo creó", async () => {
    const encargada = await actorDemo("demo.encargada");
    const skuId = await crearSkuDePrueba(admin.id);
    await inicial(central, skuId, 4, "10.00");
    const delCentral = await crearAjusteManual(
      operaciones,
      { almacenId: central, motivo: "merma", observacion: "", lineas: [{ skuId, diferencia: -1 }] },
      null,
    );

    const suyos = await listarAjustes(encargada, { estado: null, almacenId: null });
    expect(suyos.some((a) => a.id === delCentral.id)).toBe(false);
    await expect(obtenerAjuste(encargada, delCentral.id)).rejects.toMatchObject({
      codigo: "AJUSTE_NO_EXISTE",
    });

    const paraAdmin = await obtenerAjuste(admin, delCentral.id);
    expect(paraAdmin.puedeRevisar).toBe(true);
    expect(paraAdmin.lineas[0]).toMatchObject({
      cantidadSistema: 4,
      diferencia: -1,
      efectoSoles: "-10.00",
    });
    expect((await obtenerAjuste(operaciones, delCentral.id)).puedeRevisar).toBe(false);
  });
});
