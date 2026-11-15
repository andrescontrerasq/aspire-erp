// Consultas para las pantallas de órdenes (docs/modulos/compras.md, sección 5) contra PostgreSQL:
// referencias de costo para comprar y hoja de la orden. Se corren con `pnpm test:integracion`.
// Montos lejos de los límites de liberación (S/ 236 y S/ 354: una liberación).
import { cerrarDb } from "@aspire/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import {
  actorDemo,
  almacenDeLocal,
  codigoDe,
  crearSkuDePrueba,
  rucAlAzar,
} from "../pruebas/integracion";
import {
  crearOrden,
  crearProveedor,
  crearRecepcionSinOrden,
  enviarOrdenALiberacion,
  liberarOrden,
  liberarRecepcion,
  obtenerHojaOrden,
  rechazarRecepcion,
  referenciasCostoCompra,
} from ".";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let compras: ActorConDatos;
let contador: ActorConDatos;
let encargada: ActorConDatos;
let central: string;
let tienda1: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  compras = await actorDemo("demo.compras");
  contador = await actorDemo("demo.contador");
  encargada = await actorDemo("demo.encargada");
  central = await almacenDeLocal("CEN");
  tienda1 = await almacenDeLocal("TDA1");
});

afterAll(async () => {
  await cerrarDb();
});

async function proveedorNuevo(): Promise<{ id: string; ruc: string }> {
  const ruc = rucAlAzar();
  const { id } = await crearProveedor(
    admin,
    {
      ruc,
      razonSocial: `Proveedor de prueba ${ruc}`,
      contacto: null,
      telefono: null,
      email: null,
      direccion: "Jr. Gamarra 123",
    },
    null,
  );
  return { id, ruc };
}

/** Compra sin orden de 10 unidades al valor dado (sin IGV), registrada por compras. */
async function comprar(skuId: string, valorUnitario: string) {
  const { id: proveedorId } = await proveedorNuevo();
  return crearRecepcionSinOrden(
    compras,
    {
      proveedorId,
      almacenId: central,
      conCreditoFiscal: true,
      guiaProveedor: "",
      observacion: "",
      lineas: [
        {
          skuId,
          cantidad: 10,
          afectacionIgv: "10",
          precio: { tipo: "valor_unitario", monto: valorUnitario },
        },
      ],
    },
    null,
  );
}

describe("referencias de costo para comprar", () => {
  it("último costo de compra y promedio del almacén; nada si nunca se compró", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const nueva = await crearSkuDePrueba(admin.id);

    const primera = await comprar(pelota, "20.00");
    await liberarRecepcion(operaciones, primera.id, null);
    const segunda = await comprar(pelota, "30.00");
    await liberarRecepcion(operaciones, segunda.id, null);
    // Una compra rechazada no entra al stock: no es el último costo.
    const rechazada = await comprar(pelota, "99.00");
    await rechazarRecepcion(operaciones, rechazada.id, "Precio equivocado", null);

    expect(
      await referenciasCostoCompra(compras, { almacenId: central, skuIds: [pelota, nueva] }),
    ).toEqual([
      { skuId: pelota, ultimoCosto: "30.000000", costoPromedio: "25.000000" },
      { skuId: nueva, ultimoCosto: null, costoPromedio: null },
    ]);
    // En otro almacén el último costo es el mismo, pero ahí no tiene promedio.
    expect(
      await referenciasCostoCompra(operaciones, { almacenId: tienda1, skuIds: [pelota] }),
    ).toEqual([{ skuId: pelota, ultimoCosto: "30.000000", costoPromedio: null }]);
  });

  it("solo con costos.ver: ni el contador ni la encargada", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    for (const quien of [contador, encargada]) {
      expect(
        await codigoDe(referenciasCostoCompra(quien, { almacenId: central, skuIds: [pelota] })),
      ).toBe("NO_AUTORIZADO");
    }
  });

  it("sin SKUs no consulta nada", async () => {
    expect(await referenciasCostoCompra(compras, { almacenId: central, skuIds: [] })).toEqual([]);
  });
});

describe("hoja de la orden para el proveedor", () => {
  it("solo desde emitida, con el proveedor y la empresa que compra", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const proveedor = await proveedorNuevo();
    const { id } = await crearOrden(
      compras,
      {
        proveedorId: proveedor.id,
        almacenDestinoId: central,
        fecha: "2026-11-14",
        conCreditoFiscal: true,
        observacion: "",
        lineas: [
          {
            skuId: pelota,
            cantidad: 10,
            afectacionIgv: "10",
            precio: { tipo: "valor_unitario", monto: "20.00" },
          },
        ],
      },
      null,
    );
    expect(await codigoDe(obtenerHojaOrden(compras, id))).toBe("ESTADO_NO_PERMITE");
    await enviarOrdenALiberacion(compras, id, null);
    expect(await codigoDe(obtenerHojaOrden(compras, id))).toBe("ESTADO_NO_PERMITE");
    await liberarOrden(operaciones, id, null);

    const hoja = await obtenerHojaOrden(compras, id);
    expect(hoja.orden).toMatchObject({ id, estado: "emitida", total: "236.00" });
    expect(hoja.proveedor).toEqual({
      ruc: proveedor.ruc,
      razonSocial: `Proveedor de prueba ${proveedor.ruc}`,
      direccion: "Jr. Gamarra 123",
    });
    expect(hoja.empresa?.ruc).toMatch(/^\d{11}$/);
    // El contador ve los documentos de compra; la encargada no.
    expect((await obtenerHojaOrden(contador, id)).orden.id).toBe(id);
    expect(await codigoDe(obtenerHojaOrden(encargada, id))).toBe("NO_AUTORIZADO");
  });
});
