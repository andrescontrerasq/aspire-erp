// Consultas de quien recibe contra una orden (docs/modulos/compras.md, sección 6): las órdenes
// por recibir de su local y lo recibido para imprimir etiquetas, sin cantidades pedidas ni
// costos. Se corren con `pnpm test:integracion`.
//
// Montos lejos de los límites de liberación: S/ 236 (1 liberación).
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
  listarOrdenesPorRecibir,
  obtenerRecepcionParaEtiquetas,
  recibirOrden,
  type DatosLineaCompra,
} from ".";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let compras: ActorConDatos;
let encargada: ActorConDatos;
let contador: ActorConDatos;
let gerente: ActorConDatos;
let central: string;
let tienda1: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  compras = await actorDemo("demo.compras");
  encargada = await actorDemo("demo.encargada");
  contador = await actorDemo("demo.contador");
  gerente = await actorDemo("demo.gerente");
  central = await almacenDeLocal("CEN");
  tienda1 = await almacenDeLocal("TDA1");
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

/** 10 × S/ 20.00 sin IGV → total S/ 236.00. */
function linea(skuId: string, cantidad = 10): DatosLineaCompra {
  return {
    skuId,
    cantidad,
    afectacionIgv: "10",
    precio: { tipo: "valor_unitario", monto: "20.00" },
  };
}

async function borrador(skuId: string, almacenId: string): Promise<string> {
  const { id } = await crearOrden(
    compras,
    {
      proveedorId: await proveedorNuevo(),
      almacenDestinoId: almacenId,
      fecha: "2026-11-14",
      conCreditoFiscal: true,
      observacion: "",
      lineas: [linea(skuId)],
    },
    null,
  );
  return id;
}

async function ordenEmitida(skuId: string, almacenId: string): Promise<string> {
  const id = await borrador(skuId, almacenId);
  await enviarOrdenALiberacion(compras, id, null);
  await liberarOrden(operaciones, id, null);
  return id;
}

const SIN_PEDIDO_NI_COSTOS = /cantidad|pendiente|valor|costo|base|igv|total|precio/i;

describe("órdenes por recibir", () => {
  it("la encargada ve solo las emitidas o recibidas en parte de su tienda, sin cantidades ni costos", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const enTienda = await ordenEmitida(pelota, tienda1);
    const enCentral = await ordenEmitida(pelota, central);
    const sinLiberar = await borrador(pelota, tienda1);
    await enviarOrdenALiberacion(compras, sinLiberar, null);

    const lista = await listarOrdenesPorRecibir(encargada);
    const ids = lista.map((o) => o.id);
    expect(ids).toContain(enTienda);
    expect(ids).not.toContain(enCentral);
    expect(ids).not.toContain(sinLiberar);
    const fila = lista.find((o) => o.id === enTienda);
    expect(fila?.estado).toBe("emitida");
    expect(fila?.numero).toMatch(/^OC-\d{6}$/);
    expect(fila?.proveedor).toContain("Proveedor de prueba");
    expect(JSON.stringify(lista)).not.toMatch(SIN_PEDIDO_NI_COSTOS);

    // Recibida en parte, sigue; completa, sale de la lista.
    await recibirOrden(
      encargada,
      { ordenId: enTienda, lecturas: [{ skuId: pelota, cantidad: 4 }] },
      null,
    );
    const parcial = await listarOrdenesPorRecibir(encargada);
    expect(parcial.find((o) => o.id === enTienda)?.estado).toBe("recibida_parcial");
    await recibirOrden(
      encargada,
      { ordenId: enTienda, lecturas: [{ skuId: pelota, cantidad: 6 }] },
      null,
    );
    expect((await listarOrdenesPorRecibir(encargada)).map((o) => o.id)).not.toContain(enTienda);
  });

  it("operaciones y el admin ven las de todos los locales; compras, el contador y el gerente no reciben", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const enTienda = await ordenEmitida(pelota, tienda1);
    const enCentral = await ordenEmitida(pelota, central);
    for (const quien of [operaciones, admin]) {
      const ids = (await listarOrdenesPorRecibir(quien)).map((o) => o.id);
      expect(ids).toEqual(expect.arrayContaining([enTienda, enCentral]));
    }
    for (const quien of [compras, contador, gerente]) {
      expect(await codigoDe(listarOrdenesPorRecibir(quien))).toBe("NO_AUTORIZADO");
    }
  });
});

describe("recepción para etiquetas", () => {
  it("la encargada ve lo que entró en su tienda (sin excedentes ni costos), una línea por SKU", async () => {
    const [pelota, camiseta] = [await crearSkuDePrueba(admin.id), await crearSkuDePrueba(admin.id)];
    const ordenId = await ordenEmitida(pelota, tienda1);
    const recibida = await recibirOrden(
      encargada,
      {
        ordenId,
        lecturas: [
          { skuId: pelota, cantidad: 5 },
          { skuId: pelota, cantidad: 7 },
          // No estaba en la orden: no entra ni lleva etiqueta.
          { skuId: camiseta, cantidad: 3 },
        ],
      },
      null,
    );

    const vista = await obtenerRecepcionParaEtiquetas(encargada, recibida.id);
    expect(vista).toMatchObject({
      id: recibida.id,
      numero: recibida.numero,
      ordenCompraId: ordenId,
      estadoOrden: "recibida",
    });
    expect(vista.ordenNumero).toMatch(/^OC-\d{6}$/);
    // Lo que no entró queda anotado para que lo resuelva compras u operaciones.
    expect(vista.observacion).toMatch(
      /^No entró \(lo resuelve compras u operaciones\): IT\w+ × 2 de más; IT\w+ × 3 no está en la orden\.$/,
    );
    // Entraron 10 de 12: los 2 de más no tienen etiqueta.
    expect(vista.lineas).toHaveLength(1);
    expect(vista.lineas[0]).toMatchObject({
      skuId: pelota,
      talla: null,
      color: null,
      // El SKU de prueba no tiene precio de venta.
      precioBase: null,
      unidades: 10,
    });
    // Solo el precio de venta (va en la etiqueta), nunca costos ni montos de la compra.
    expect(JSON.stringify(vista)).not.toMatch(
      /cantidad|pendiente|valor|costo|imponible|igv|total/i,
    );
  });

  it("no la ven la encargada de otro local, el contador ni el gerente; compras y operaciones sí", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const ordenId = await ordenEmitida(pelota, central);
    const { id } = await recibirOrden(
      operaciones,
      { ordenId, lecturas: [{ skuId: pelota, cantidad: 10 }] },
      null,
    );
    for (const quien of [encargada, contador, gerente]) {
      expect(await codigoDe(obtenerRecepcionParaEtiquetas(quien, id))).toBe("NO_AUTORIZADO");
    }
    for (const quien of [compras, operaciones]) {
      expect((await obtenerRecepcionParaEtiquetas(quien, id)).lineas[0]?.unidades).toBe(10);
    }
  });

  it("una compra sin orden que aún no entra al stock no tiene etiquetas", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const { id } = await crearRecepcionSinOrden(
      compras,
      {
        proveedorId: await proveedorNuevo(),
        almacenId: central,
        conCreditoFiscal: true,
        guiaProveedor: "",
        observacion: "",
        lineas: [linea(pelota)],
      },
      null,
    );
    expect(await codigoDe(obtenerRecepcionParaEtiquetas(compras, id))).toBe(
      "RECEPCION_SIN_INGRESO",
    );
  });

  it("una recepción que no existe", async () => {
    expect(
      await codigoDe(
        obtenerRecepcionParaEtiquetas(compras, "0190a000-0000-7000-8000-000000000000"),
      ),
    ).toBe("RECEPCION_NO_EXISTE");
  });
});
