// «Todo o nada» en las recepciones (docs/modulos/compras.md, secciones 6 y 11): si algo falla
// al final de la transacción, no queda ni la recepción, ni el kardex, ni el cambio de estado.
// El fallo se provoca en la auditoría, que es lo último que se escribe.
// Va en su propio archivo porque reemplaza `registrarAuditoria` para todo el archivo.
import { cerrarDb, obtenerDb } from "@aspire/db";
import { existencia, movimientoKardex, recepcion } from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import type * as Auditoria from "../auditoria";
import { actorDemo, almacenDeLocal, crearSkuDePrueba, rucAlAzar } from "../pruebas/integracion";
import {
  crearOrden,
  crearProveedor,
  crearRecepcionSinOrden,
  enviarOrdenALiberacion,
  liberarOrden,
  liberarRecepcion,
  obtenerOrden,
  obtenerRecepcion,
  recibirOrden,
} from ".";

const fallo = vi.hoisted(() => ({ en: null as { entidad: string; accion: string } | null }));

vi.mock("../auditoria", async (original) => {
  const real = await original<typeof Auditoria>();
  return {
    ...real,
    registrarAuditoria: async (db: unknown, entrada: Auditoria.EntradaAuditoria) => {
      if (fallo.en?.entidad === entrada.entidad && fallo.en.accion === entrada.accion) {
        throw new Error("Fallo provocado por la prueba");
      }
      return real.registrarAuditoria(db as Parameters<typeof real.registrarAuditoria>[0], entrada);
    },
  };
});

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let compras: ActorConDatos;
let central: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  compras = await actorDemo("demo.compras");
  central = await almacenDeLocal("CEN");
});

afterEach(() => {
  fallo.en = null;
});

afterAll(async () => {
  await cerrarDb();
});

async function proveedorNuevo(): Promise<string> {
  const ruc = rucAlAzar();
  const { id } = await crearProveedor(
    admin,
    {
      ruc,
      razonSocial: `Proveedor de prueba ${ruc}`,
      contacto: null,
      telefono: null,
      email: null,
      direccion: null,
    },
    null,
  );
  return id;
}

/** 10 unidades a S/ 20.00 sin IGV: total S/ 236.00 (una liberación). */
function lineas(skuId: string) {
  return [
    {
      skuId,
      cantidad: 10,
      afectacionIgv: "10" as const,
      precio: { tipo: "valor_unitario" as const, monto: "20.00" },
    },
  ];
}

async function saldo(skuId: string) {
  const [f] = await obtenerDb()
    .select({ cantidad: existencia.cantidad })
    .from(existencia)
    .where(and(eq(existencia.almacenId, central), eq(existencia.skuId, skuId)));
  return f?.cantidad ?? 0;
}

async function movimientosDelSku(skuId: string): Promise<number> {
  const filas = await obtenerDb()
    .select({ id: movimientoKardex.id })
    .from(movimientoKardex)
    .where(eq(movimientoKardex.skuId, skuId));
  return filas.length;
}

describe("todo o nada", () => {
  it("recepción contra orden que falla al final: ni recepción, ni kardex, ni cambio en la orden", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const { id: ordenId } = await crearOrden(
      compras,
      {
        proveedorId: await proveedorNuevo(),
        almacenDestinoId: central,
        fecha: "2026-11-14",
        conCreditoFiscal: true,
        observacion: "",
        lineas: lineas(pelota),
      },
      null,
    );
    await enviarOrdenALiberacion(compras, ordenId, null);
    await liberarOrden(operaciones, ordenId, null);
    const lecturas = [{ skuId: pelota, cantidad: 10 }];

    fallo.en = { entidad: "recepcion", accion: "crear" };
    await expect(recibirOrden(admin, { ordenId, lecturas }, null)).rejects.toThrow(
      "Fallo provocado por la prueba",
    );

    expect(await saldo(pelota)).toBe(0);
    expect(await movimientosDelSku(pelota)).toBe(0);
    const orden = await obtenerOrden(compras, ordenId);
    expect(orden.estado).toBe("emitida");
    expect(orden.lineas[0]).toMatchObject({ cantidadRecibida: 0, pendiente: 10 });
    expect(
      await obtenerDb()
        .select({ id: recepcion.id })
        .from(recepcion)
        .where(eq(recepcion.ordenCompraId, ordenId)),
    ).toEqual([]);

    // Sin el fallo, la misma recepción entra completa.
    fallo.en = null;
    await recibirOrden(admin, { ordenId, lecturas }, null);
    expect(await saldo(pelota)).toBe(10);
    expect((await obtenerOrden(compras, ordenId)).estado).toBe("recibida");
  });

  it("última liberación de una compra sin orden que falla: sigue por liberar y sin stock", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const creada = await crearRecepcionSinOrden(
      compras,
      {
        proveedorId: await proveedorNuevo(),
        almacenId: central,
        conCreditoFiscal: true,
        guiaProveedor: "",
        observacion: "",
        lineas: lineas(pelota),
      },
      null,
    );

    fallo.en = { entidad: "recepcion", accion: "liberar" };
    await expect(liberarRecepcion(operaciones, creada.id, null)).rejects.toThrow(
      "Fallo provocado por la prueba",
    );

    expect(await saldo(pelota)).toBe(0);
    expect(await movimientosDelSku(pelota)).toBe(0);
    const pendiente = await obtenerRecepcion(compras, creada.id);
    expect(pendiente).toMatchObject({ estado: "por_liberar", ingresadaEn: null });
    expect(pendiente.liberaciones).toEqual([]);

    // Sin el fallo, la misma persona la libera y entra.
    fallo.en = null;
    await liberarRecepcion(operaciones, creada.id, null);
    expect(await saldo(pelota)).toBe(10);
    expect((await obtenerRecepcion(compras, creada.id)).estado).toBe("liberada");
  });
});
