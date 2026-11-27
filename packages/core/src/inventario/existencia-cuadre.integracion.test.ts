// Pruebas del trigger que cuadra `existencia` con el kardex (hallazgo de la revisión del
// 2026-11-26; regla de oro 3: el stock solo cambia por movimientos de kardex).
// Reglas que fijan estas pruebas:
//  - Al confirmar la transacción, la fila de `existencia` de un par almacén–SKU tiene la cantidad y el
//    costo promedio del ÚLTIMO movimiento de kardex de ese par (saldo_cantidad y saldo_costo_promedio).
//  - «Último» es el último insertado (el mayor `id`, uuidv7), no el de mayor `fecha`: la fecha puede
//    ser anterior y quien espera el candado de un par no debe fallar por un reloj.
//  - Una `existencia` sin ningún movimiento no es válida.
//  - Un movimiento de kardex tampoco puede quedar sin su `existencia` al día.
//  - Se comprueba al confirmar (diferido): `core` inserta el movimiento y después hace el upsert del
//    saldo en la misma transacción, y el orden no debe importar.
//  - El rechazo es un `check_violation` con la restricción `existencia_cuadra_con_kardex`.
// Se corren con `pnpm test:integracion` (ver src/pruebas/integracion.ts).
import { cerrarDb, obtenerDb } from "@aspire/db";
import { ajusteLinea, existencia, movimientoKardex } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, almacenDeLocal, crearSkuDePrueba } from "../pruebas/integracion";
import { aprobarAjuste, crearAjusteEn } from "./servicio-ajustes";
import { bloquearExistencias, registrarMovimientos } from "./servicio-kardex";

const RESTRICCION = "existencia_cuadra_con_kardex";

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

/** Inventario inicial aprobado (por otra persona): deja un movimiento y su existencia. */
async function stockInicial(skuId: string, cantidad: number, costo: string): Promise<string> {
  const { id } = await obtenerDb().transaction((tx) =>
    crearAjusteEn(tx, {
      actorId: operaciones.id,
      almacenId: tienda,
      motivo: "inventario_inicial",
      observacion: null,
      lineas: [{ skuId, cantidadContada: cantidad, costoUnitario: costo, costoEstimado: false }],
      ip: null,
    }),
  );
  await aprobarAjuste(admin, id, null);
  const [linea] = await obtenerDb()
    .select({ id: ajusteLinea.id })
    .from(ajusteLinea)
    .where(eq(ajusteLinea.ajusteId, id));
  if (!linea) throw new Error("El ajuste no tiene línea.");
  return linea.id;
}

async function saldo(skuId: string) {
  const [fila] = await obtenerDb()
    .select({ cantidad: existencia.cantidad, costoPromedio: existencia.costoPromedio })
    .from(existencia)
    .where(and(eq(existencia.almacenId, tienda), eq(existencia.skuId, skuId)));
  return fila ?? null;
}

/** La restricción de PostgreSQL que rechazó la operación, buscando en las causas del error. */
async function restriccionDe(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    let actual: unknown = error;
    while (actual instanceof Error) {
      const nombre = (actual as { constraint_name?: string }).constraint_name;
      if (nombre) return nombre;
      actual = actual.cause;
    }
    return String(error);
  }
}

describe("lo que sí se puede: movimientos por core", () => {
  it("un inventario inicial, un ingreso y una salida dejan la existencia en el último saldo", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const origen = { ajusteLineaId: await stockInicial(skuId, 5, "10.00") };
    expect(await saldo(skuId)).toEqual({ cantidad: 5, costoPromedio: "10.000000" });

    await obtenerDb().transaction(async (tx) => {
      const existencias = await bloquearExistencias(tx, [{ almacenId: tienda, skuId }]);
      await registrarMovimientos(tx, {
        actorId: admin.id,
        existencias,
        movimientos: [
          {
            almacenId: tienda,
            skuId,
            pedido: { tipo: "ajuste_ingreso", cantidad: 3, costoUnitario: "20.00" },
            origen,
          },
        ],
      });
    });
    expect(await saldo(skuId)).toEqual({ cantidad: 8, costoPromedio: "13.750000" });

    await obtenerDb().transaction(async (tx) => {
      const existencias = await bloquearExistencias(tx, [{ almacenId: tienda, skuId }]);
      await registrarMovimientos(tx, {
        actorId: admin.id,
        existencias,
        movimientos: [
          { almacenId: tienda, skuId, pedido: { tipo: "ajuste_salida", cantidad: 8 }, origen },
        ],
      });
    });
    // En cero la fila queda, con el último costo promedio.
    expect(await saldo(skuId)).toEqual({ cantidad: 0, costoPromedio: "13.750000" });
  });

  it("dos movimientos en la misma transacción dejan el saldo del último", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const origen = { ajusteLineaId: await stockInicial(skuId, 5, "10.00") };

    await obtenerDb().transaction(async (tx) => {
      const existencias = await bloquearExistencias(tx, [{ almacenId: tienda, skuId }]);
      await registrarMovimientos(tx, {
        actorId: admin.id,
        existencias,
        movimientos: [
          {
            almacenId: tienda,
            skuId,
            pedido: { tipo: "ajuste_ingreso", cantidad: 3, costoUnitario: "20.00" },
            origen,
          },
          { almacenId: tienda, skuId, pedido: { tipo: "ajuste_salida", cantidad: 2 }, origen },
        ],
      });
    });
    expect(await saldo(skuId)).toEqual({ cantidad: 6, costoPromedio: "13.750000" });
  });

  it("un movimiento con fecha anterior al último sigue cuadrando: manda el orden de inserción", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const origen = { ajusteLineaId: await stockInicial(skuId, 5, "10.00") };

    await obtenerDb().transaction(async (tx) => {
      const existencias = await bloquearExistencias(tx, [{ almacenId: tienda, skuId }]);
      await registrarMovimientos(tx, {
        actorId: admin.id,
        existencias,
        fecha: new Date("2020-01-01T12:00:00Z"),
        movimientos: [
          {
            almacenId: tienda,
            skuId,
            pedido: { tipo: "ajuste_ingreso", cantidad: 1, costoUnitario: "10.00" },
            origen,
          },
        ],
      });
    });
    expect(await saldo(skuId)).toEqual({ cantidad: 6, costoPromedio: "10.000000" });
  });
});

describe("lo que se rechaza al confirmar", () => {
  it("cambiar la cantidad de la existencia a mano", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await stockInicial(skuId, 5, "10.00");

    const edicion = obtenerDb()
      .update(existencia)
      .set({ cantidad: 99 })
      .where(and(eq(existencia.almacenId, tienda), eq(existencia.skuId, skuId)));
    expect(await restriccionDe(edicion)).toBe(RESTRICCION);
    expect(await saldo(skuId)).toEqual({ cantidad: 5, costoPromedio: "10.000000" });
  });

  it("cambiar el costo promedio de la existencia a mano", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    await stockInicial(skuId, 5, "10.00");

    const edicion = obtenerDb()
      .update(existencia)
      .set({ costoPromedio: "1.000000" })
      .where(and(eq(existencia.almacenId, tienda), eq(existencia.skuId, skuId)));
    expect(await restriccionDe(edicion)).toBe(RESTRICCION);
    expect(await saldo(skuId)).toEqual({ cantidad: 5, costoPromedio: "10.000000" });
  });

  it("una existencia de un par que no tiene ningún movimiento", async () => {
    const skuId = await crearSkuDePrueba(admin.id);

    const insercion = obtenerDb()
      .insert(existencia)
      .values({ almacenId: tienda, skuId, cantidad: 0, costoPromedio: "0" });
    expect(await restriccionDe(insercion)).toBe(RESTRICCION);
    expect(await saldo(skuId)).toBeNull();
  });

  it("un movimiento de kardex que no actualiza la existencia", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const ajusteLineaId = await stockInicial(skuId, 5, "10.00");

    const sinActualizar = obtenerDb().transaction((tx) =>
      tx.insert(movimientoKardex).values({
        almacenId: tienda,
        skuId,
        tipo: "ajuste_ingreso",
        cantidad: 1,
        costoUnitario: "10.000000",
        costoTotal: "10.00",
        saldoCantidad: 6,
        saldoCostoPromedio: "10.000000",
        ajusteLineaId,
        createdBy: admin.id,
      }),
    );
    expect(await restriccionDe(sinActualizar)).toBe(RESTRICCION);
    expect(await saldo(skuId)).toEqual({ cantidad: 5, costoPromedio: "10.000000" });
  });

  it("el primer movimiento de un par que no crea su existencia", async () => {
    const skuId = await crearSkuDePrueba(admin.id);
    const ajusteLineaId = await stockInicial(skuId, 5, "10.00");
    const otroSku = await crearSkuDePrueba(admin.id);

    const sinExistencia = obtenerDb().transaction((tx) =>
      tx.insert(movimientoKardex).values({
        almacenId: tienda,
        skuId: otroSku,
        tipo: "ajuste_ingreso",
        cantidad: 2,
        costoUnitario: "10.000000",
        costoTotal: "20.00",
        saldoCantidad: 2,
        saldoCostoPromedio: "10.000000",
        ajusteLineaId,
        createdBy: admin.id,
      }),
    );
    expect(await restriccionDe(sinExistencia)).toBe(RESTRICCION);
    expect(await saldo(otroSku)).toBeNull();
  });
});
