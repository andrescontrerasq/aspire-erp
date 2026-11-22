// Órdenes de compra, liberación y recepciones contra PostgreSQL (docs/modulos/compras.md,
// secciones 5 y 6). Se corren con `pnpm test:integracion`.
//
// Los montos de las pruebas quedan lejos de los límites de liberación (S/ 1,000 y S/ 5,000) y
// también de los que pone por un momento la prueba de montos de `compras-tablas` (S/ 1,500 y
// S/ 8,000.50), porque los archivos corren en paralelo: S/ 236 (1 liberación), S/ 2,950 (2) y
// S/ 9,440 (3).
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  existencia,
  movimientoKardex,
  recepcionLinea,
  registroAuditoria,
  sku,
} from "@aspire/db/schema";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { cargarStockDePrueba } from "../inventario/stock-de-prueba";
import {
  actorDemo,
  almacenDeLocal,
  codigoDe,
  crearSkuDePrueba,
  rucAlAzar,
} from "../pruebas/integracion";
import {
  anularOrden,
  cambiarEstadoProveedor,
  cerrarOrden,
  copiarOrden,
  crearOrden,
  crearProveedor,
  crearRecepcionSinOrden,
  editarOrden,
  enviarOrdenALiberacion,
  liberarOrden,
  liberarRecepcion,
  listarPorLiberar,
  obtenerOrden,
  obtenerOrdenParaRecibir,
  obtenerRecepcion,
  rechazarOrden,
  rechazarRecepcion,
  recibirOrden,
  retirarOrdenABorrador,
  type DatosLineaCompra,
} from ".";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let compras: ActorConDatos;
let gerente: ActorConDatos;
let encargada: ActorConDatos;
let contador: ActorConDatos;
let central: string;
let tienda1: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  compras = await actorDemo("demo.compras");
  gerente = await actorDemo("demo.gerente");
  encargada = await actorDemo("demo.encargada");
  contador = await actorDemo("demo.contador");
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

/** Línea con precio sin IGV. 10 × S/ 20.00 → base 200.00, IGV 36.00, total 236.00. */
function linea(skuId: string, cantidad: number, valorUnitario = "20.00"): DatosLineaCompra {
  return {
    skuId,
    cantidad,
    afectacionIgv: "10",
    precio: { tipo: "valor_unitario", monto: valorUnitario },
  };
}

interface OpcionesOrden {
  almacenId?: string;
  conCreditoFiscal?: boolean;
}

async function datosOrden(lineas: DatosLineaCompra[], opciones: OpcionesOrden = {}) {
  return {
    proveedorId: await proveedorNuevo(),
    almacenDestinoId: opciones.almacenId ?? central,
    fecha: "2026-11-14",
    conCreditoFiscal: opciones.conCreditoFiscal ?? true,
    observacion: "",
    lineas,
  };
}

/** Orden creada por compras, enviada y con todas sus liberaciones: queda `emitida`. */
async function ordenEmitida(
  lineas: DatosLineaCompra[],
  opciones: OpcionesOrden = {},
): Promise<string> {
  const { id } = await crearOrden(compras, await datosOrden(lineas, opciones), null);
  const { nivelesRequeridos } = await enviarOrdenALiberacion(compras, id, null);
  for (const quien of [operaciones, admin, gerente].slice(0, nivelesRequeridos)) {
    await liberarOrden(quien, id, null);
  }
  return id;
}

async function saldo(almacenId: string, skuId: string) {
  const [f] = await obtenerDb()
    .select({ cantidad: existencia.cantidad, costoPromedio: existencia.costoPromedio })
    .from(existencia)
    .where(and(eq(existencia.almacenId, almacenId), eq(existencia.skuId, skuId)));
  return f ?? { cantidad: 0, costoPromedio: null };
}

/** Los movimientos de kardex que salieron de una recepción. */
async function movimientosDe(recepcionId: string) {
  return obtenerDb()
    .select({
      tipo: movimientoKardex.tipo,
      skuId: movimientoKardex.skuId,
      almacenId: movimientoKardex.almacenId,
      cantidad: movimientoKardex.cantidad,
      costoUnitario: movimientoKardex.costoUnitario,
      saldoCantidad: movimientoKardex.saldoCantidad,
    })
    .from(movimientoKardex)
    .innerJoin(recepcionLinea, eq(recepcionLinea.id, movimientoKardex.recepcionLineaId))
    .where(eq(recepcionLinea.recepcionId, recepcionId));
}

async function accionesAuditadas(entidad: string, entidadId: string): Promise<string[]> {
  const filas = await obtenerDb()
    .select({ accion: registroAuditoria.accion })
    .from(registroAuditoria)
    .where(and(eq(registroAuditoria.entidad, entidad), eq(registroAuditoria.entidadId, entidadId)))
    .orderBy(registroAuditoria.fecha, registroAuditoria.id);
  return filas.map((f) => f.accion);
}

async function cargarStock(skuId: string, cantidad: number, costo: string): Promise<void> {
  const [f] = await obtenerDb().select({ c: sku.codigoSku }).from(sku).where(eq(sku.id, skuId));
  await cargarStockDePrueba({
    codigoSku: f?.c ?? "",
    codigoLocal: "CEN",
    cantidad,
    costo,
    creadoPor: "demo.operaciones",
    aprobadoPor: "demo.admin",
  });
}

describe("orden de compra: borrador", () => {
  it("crea el borrador con los montos de cada línea y los totales como suma de líneas", async () => {
    const [pelota, camiseta] = [await crearSkuDePrueba(admin.id), await crearSkuDePrueba(admin.id)];
    const { id, numero } = await crearOrden(
      compras,
      await datosOrden([
        linea(pelota, 10),
        // 3 unidades a S/ 25.00 con IGV: total 75.00, base 63.56, IGV 11.44.
        { ...linea(camiseta, 3), precio: { tipo: "precio_unitario", monto: "25.00" } },
      ]),
      null,
    );
    expect(numero).toMatch(/^OC-\d{6}$/);

    const orden = await obtenerOrden(compras, id);
    expect(orden).toMatchObject({
      estado: "borrador",
      nivelesRequeridos: null,
      ronda: 0,
      conCreditoFiscal: true,
      baseImponible: "263.56",
      igv: "47.44",
      total: "311.00",
    });
    expect(orden.lineas.find((l) => l.skuId === camiseta)).toMatchObject({
      cantidad: 3,
      cantidadRecibida: 0,
      pendiente: 3,
      valorUnitario: "21.186441",
      baseImponible: "63.56",
      igv: "11.44",
      total: "75.00",
    });
    // El borrador no mueve stock.
    expect(await saldo(central, pelota)).toEqual({ cantidad: 0, costoPromedio: null });
    expect(await accionesAuditadas("orden_compra", id)).toEqual(["crear"]);
  });

  it("no admite un proveedor inactivo, un SKU repetido ni un precio cero", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const datos = await datosOrden([linea(pelota, 10)]);
    expect(
      await codigoDe(
        crearOrden(compras, { ...datos, lineas: [linea(pelota, 1), linea(pelota, 2)] }, null),
      ),
    ).toBe("SKU_REPETIDO");
    expect(
      await codigoDe(crearOrden(compras, { ...datos, lineas: [linea(pelota, 1, "0")] }, null)),
    ).toBe("PRECIO_INVALIDO");
    await cambiarEstadoProveedor(admin, datos.proveedorId, false, null);
    expect(await codigoDe(crearOrden(compras, datos, null))).toBe("PROVEEDOR_INACTIVO");
  });

  it("solo la crean los roles con compras.gestionar", async () => {
    const datos = await datosOrden([linea(await crearSkuDePrueba(admin.id), 10)]);
    for (const actor of [gerente, encargada, contador]) {
      expect(await codigoDe(crearOrden(actor, datos, null))).toBe("NO_AUTORIZADO");
    }
  });

  it("solo quien la creó la edita y la envía; enviada ya no se edita", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const datos = await datosOrden([linea(pelota, 10)]);
    const { id } = await crearOrden(compras, datos, null);

    const cambio = { ...datos, lineas: [linea(pelota, 12)] };
    expect(await codigoDe(editarOrden(operaciones, id, cambio, null))).toBe("SOLO_QUIEN_LA_CREO");
    expect(await codigoDe(enviarOrdenALiberacion(admin, id, null))).toBe("SOLO_QUIEN_LA_CREO");

    await editarOrden(compras, id, cambio, null);
    expect(await obtenerOrden(compras, id)).toMatchObject({ total: "283.20" });

    await enviarOrdenALiberacion(compras, id, null);
    expect(await codigoDe(editarOrden(compras, id, datos, null))).toBe("ESTADO_NO_PERMITE");
  });
});

describe("orden de compra: liberación por monto", () => {
  it("S/ 2,950 creada por compras: operaciones y luego gerencia; antes no se emite ni se recibe", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const { id } = await crearOrden(compras, await datosOrden([linea(pelota, 100, "25.00")]), null);
    expect(await enviarOrdenALiberacion(compras, id, null)).toEqual({ nivelesRequeridos: 2 });
    expect(await obtenerOrden(compras, id)).toMatchObject({
      estado: "por_liberar",
      nivelesRequeridos: 2,
      total: "2950.00",
    });

    // «Por liberar»: solo le aparece a quien le toca el nivel que sigue.
    const enLista = async (actor: ActorConDatos) =>
      (await listarPorLiberar(actor)).some((c) => c.tipo === "orden" && c.id === id);
    expect(await enLista(operaciones)).toBe(true);
    expect(await enLista(admin)).toBe(false);

    // Nadie se adelanta ni libera lo suyo; el rol compras no libera.
    expect(await codigoDe(liberarOrden(admin, id, null))).toBe("NIVEL_ES_DE_OPERACIONES");
    expect(await codigoDe(liberarOrden(compras, id, null))).toBe("NO_AUTORIZADO");

    expect(await liberarOrden(operaciones, id, null)).toEqual({ nivel: 1, completa: false });
    expect((await obtenerOrden(compras, id)).estado).toBe("por_liberar");
    expect(
      await codigoDe(
        recibirOrden(admin, { ordenId: id, lecturas: [{ skuId: pelota, cantidad: 1 }] }, null),
      ),
    ).toBe("ESTADO_NO_PERMITE");
    expect(await enLista(operaciones)).toBe(false);
    expect(await enLista(admin)).toBe(true);
    expect(await enLista(gerente)).toBe(true);

    expect(await codigoDe(liberarOrden(operaciones, id, null))).toBe("YA_LIBERO");
    expect(await liberarOrden(gerente, id, null)).toEqual({ nivel: 2, completa: true });
    const orden = await obtenerOrden(compras, id);
    expect(orden.estado).toBe("emitida");
    expect(orden.liberaciones.map((l) => [l.nivel, l.decision, l.usuarioId])).toEqual([
      [1, "liberada", operaciones.id],
      [2, "liberada", gerente.id],
    ]);
    expect(await accionesAuditadas("orden_compra", id)).toEqual([
      "crear",
      "modificar",
      "liberar",
      "liberar",
    ]);
  });

  it("S/ 9,440 creada por compras: operaciones, admin y gerente", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const { id } = await crearOrden(compras, await datosOrden([linea(pelota, 400)]), null);
    expect(await enviarOrdenALiberacion(compras, id, null)).toEqual({ nivelesRequeridos: 3 });
    await liberarOrden(operaciones, id, null);
    expect(await liberarOrden(gerente, id, null)).toEqual({ nivel: 2, completa: false });
    expect(await codigoDe(liberarOrden(gerente, id, null))).toBe("YA_LIBERO");
    expect(await liberarOrden(admin, id, null)).toEqual({ nivel: 3, completa: true });
    expect((await obtenerOrden(compras, id)).estado).toBe("emitida");
  });

  it("creada por operaciones: no la libera quien la creó; la primera la da gerencia", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const { id } = await crearOrden(operaciones, await datosOrden([linea(pelota, 10)]), null);
    expect(await enviarOrdenALiberacion(operaciones, id, null)).toEqual({ nivelesRequeridos: 1 });
    await expect(liberarOrden(operaciones, id, null)).rejects.toMatchObject({
      motivo: "separacion_funciones",
    });
    expect(await liberarOrden(gerente, id, null)).toEqual({ nivel: 1, completa: true });
  });

  it("creada por el admin, de hasta S/ 1,000: gerencia no da la primera; la da operaciones", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const { id } = await crearOrden(admin, await datosOrden([linea(pelota, 10)]), null);
    await enviarOrdenALiberacion(admin, id, null);
    expect(await codigoDe(liberarOrden(gerente, id, null))).toBe("NIVEL_ES_DE_OPERACIONES");
    expect(await liberarOrden(operaciones, id, null)).toEqual({ nivel: 1, completa: true });
  });

  it("rechazo con motivo: la orden no sigue y se copia a un borrador nuevo", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const { id } = await crearOrden(compras, await datosOrden([linea(pelota, 100, "25.00")]), null);
    await enviarOrdenALiberacion(compras, id, null);
    await liberarOrden(operaciones, id, null);

    expect(await codigoDe(rechazarOrden(admin, id, "  ", null))).toBe("MOTIVO_OBLIGATORIO");
    expect(await codigoDe(rechazarOrden(operaciones, id, "Muy caro", null))).toBe("YA_LIBERO");
    await rechazarOrden(admin, id, "Precio más alto que el de la última compra", null);

    const rechazada = await obtenerOrden(compras, id);
    expect(rechazada.estado).toBe("rechazada");
    expect(rechazada.liberaciones.at(-1)).toMatchObject({
      nivel: 2,
      decision: "rechazada",
      motivo: "Precio más alto que el de la última compra",
      usuarioId: admin.id,
    });
    expect(await codigoDe(liberarOrden(gerente, id, null))).toBe("NO_ESTA_POR_LIBERAR");
    expect(await codigoDe(retirarOrdenABorrador(compras, id, null))).toBe("ESTADO_NO_PERMITE");
    expect((await accionesAuditadas("orden_compra", id)).at(-1)).toBe("rechazar");

    const copia = await copiarOrden(compras, id, null);
    expect(copia.id).not.toBe(id);
    const borrador = await obtenerOrden(compras, copia.id);
    expect(borrador).toMatchObject({ estado: "borrador", ronda: 0, total: "2950.00" });
    expect(borrador.liberaciones).toEqual([]);
    expect(borrador.lineas.map((l) => [l.skuId, l.cantidad])).toEqual([[pelota, 100]]);
  });

  it("retirar a borrador: sube la ronda, lo liberado antes ya no cuenta y se libera de nuevo", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const datos = await datosOrden([linea(pelota, 100, "25.00")]);
    const { id } = await crearOrden(compras, datos, null);
    await enviarOrdenALiberacion(compras, id, null);
    await liberarOrden(operaciones, id, null);

    expect(await codigoDe(retirarOrdenABorrador(operaciones, id, null))).toBe("SOLO_QUIEN_LA_CREO");
    await retirarOrdenABorrador(compras, id, null);
    expect(await obtenerOrden(compras, id)).toMatchObject({ estado: "borrador", ronda: 1 });

    await editarOrden(compras, id, { ...datos, lineas: [linea(pelota, 120, "25.00")] }, null);
    expect(await enviarOrdenALiberacion(compras, id, null)).toEqual({ nivelesRequeridos: 2 });
    // La liberación de operaciones era de la ronda anterior: toca darla otra vez.
    expect(await codigoDe(liberarOrden(admin, id, null))).toBe("NIVEL_ES_DE_OPERACIONES");
    expect(await liberarOrden(operaciones, id, null)).toEqual({ nivel: 1, completa: false });
    expect(await liberarOrden(admin, id, null)).toEqual({ nivel: 2, completa: true });

    const orden = await obtenerOrden(compras, id);
    expect(orden).toMatchObject({ estado: "emitida", ronda: 1, total: "3540.00" });
    expect(orden.liberaciones.map((l) => [l.ronda, l.nivel, l.vigente])).toEqual([
      [0, 1, false],
      [1, 1, true],
      [1, 2, true],
    ]);
  });

  it("dos personas de gerencia liberan a la vez el mismo nivel: entra una sola", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const { id } = await crearOrden(operaciones, await datosOrden([linea(pelota, 10)]), null);
    await enviarOrdenALiberacion(operaciones, id, null);

    const resultados = await Promise.allSettled([
      liberarOrden(admin, id, null),
      liberarOrden(gerente, id, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const fallo = resultados.find((r) => r.status === "rejected");
    expect((fallo as PromiseRejectedResult).reason).toMatchObject({
      codigo: "NO_ESTA_POR_LIBERAR",
    });
    const orden = await obtenerOrden(operaciones, id);
    expect(orden.estado).toBe("emitida");
    expect(orden.liberaciones).toHaveLength(1);
  });
});

describe("orden de compra: anular y cerrar", () => {
  it("se anula sin recepciones; con mercadería recibida no se anula, se cierra", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const sinRecibir = await ordenEmitida([linea(pelota, 10)]);
    expect(await codigoDe(cerrarOrden(compras, sinRecibir, null))).toBe("ESTADO_NO_PERMITE");
    await anularOrden(compras, sinRecibir, null);
    expect((await obtenerOrden(compras, sinRecibir)).estado).toBe("anulada");
    expect(
      await codigoDe(
        recibirOrden(
          admin,
          { ordenId: sinRecibir, lecturas: [{ skuId: pelota, cantidad: 1 }] },
          null,
        ),
      ),
    ).toBe("ESTADO_NO_PERMITE");

    const conParte = await ordenEmitida([linea(pelota, 10)]);
    await recibirOrden(
      admin,
      { ordenId: conParte, lecturas: [{ skuId: pelota, cantidad: 4 }] },
      null,
    );
    expect(await codigoDe(anularOrden(compras, conParte, null))).toBe("ESTADO_NO_PERMITE");
    expect(await codigoDe(cerrarOrden(encargada, conParte, null))).toBe("NO_AUTORIZADO");
    await cerrarOrden(compras, conParte, null);

    const cerrada = await obtenerOrden(compras, conParte);
    expect(cerrada.estado).toBe("cerrada");
    expect(cerrada.lineas[0]).toMatchObject({ cantidad: 10, cantidadRecibida: 4, pendiente: 6 });
    expect(
      await codigoDe(
        recibirOrden(
          admin,
          { ordenId: conParte, lecturas: [{ skuId: pelota, cantidad: 1 }] },
          null,
        ),
      ),
    ).toBe("ESTADO_NO_PERMITE");
    expect((await accionesAuditadas("orden_compra", conParte)).at(-1)).toBe("cerrar");
    // Lo que entró, entró: cerrar no toca el stock.
    expect((await saldo(central, pelota)).cantidad).toBe(4);
  });
});

describe("recepción contra una orden", () => {
  it("entra al kardex al costo de la orden y recalcula el promedio sobre el stock que había", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    await cargarStock(pelota, 10, "30.00");
    const ordenId = await ordenEmitida([linea(pelota, 10)]);

    const recepcion = await recibirOrden(
      admin,
      {
        ordenId,
        guiaProveedor: "T001-123",
        lecturas: [
          { skuId: pelota, cantidad: 6 },
          { skuId: pelota, cantidad: 4 },
        ],
      },
      null,
    );
    expect(recepcion).toMatchObject({ estadoOrden: "recibida", excedentes: [], fueraDeOrden: [] });
    expect(recepcion.numero).toMatch(/^RC-\d{6}$/);

    // 10 a S/ 30.00 + 10 a S/ 20.00 → 20 a S/ 25.00.
    expect(await saldo(central, pelota)).toEqual({ cantidad: 20, costoPromedio: "25.000000" });
    expect(await movimientosDe(recepcion.id)).toEqual([
      {
        tipo: "ingreso_compra",
        skuId: pelota,
        almacenId: central,
        cantidad: 10,
        costoUnitario: "20.000000",
        saldoCantidad: 20,
      },
    ]);

    const guardada = await obtenerRecepcion(admin, recepcion.id);
    expect(guardada).toMatchObject({
      estado: "liberada",
      ordenCompraId: ordenId,
      conCreditoFiscal: true,
      guiaProveedor: "T001-123",
      baseImponible: "200.00",
      igv: "36.00",
      total: "236.00",
    });
    expect(guardada.ingresadaEn).not.toBeNull();
    expect(guardada.lineas).toMatchObject([
      { skuId: pelota, cantidad: 10, costoUnitario: "20.000000", costoOrigen: "orden" },
    ]);

    const orden = await obtenerOrden(compras, ordenId);
    expect(orden.estado).toBe("recibida");
    expect(orden.lineas[0]).toMatchObject({ cantidadRecibida: 10, pendiente: 0 });
    expect(orden.recepciones.map((r) => r.id)).toEqual([recepcion.id]);
    expect(await accionesAuditadas("recepcion", recepcion.id)).toEqual(["crear"]);
  });

  it("llega una parte y después el resto; lo de más y lo que no era de la orden no entran", async () => {
    const [pelota, camiseta, ajeno] = [
      await crearSkuDePrueba(admin.id),
      await crearSkuDePrueba(admin.id),
      await crearSkuDePrueba(admin.id),
    ];
    // 7 camisetas con total de línea S/ 100.00 (sección 14, punto 24).
    const ordenId = await ordenEmitida([
      linea(pelota, 10),
      { ...linea(camiseta, 7), precio: { tipo: "total_linea", monto: "100.00" } },
    ]);

    const primera = await recibirOrden(
      operaciones,
      {
        ordenId,
        lecturas: [
          { skuId: pelota, cantidad: 12 },
          { skuId: camiseta, cantidad: 3 },
          { skuId: ajeno, cantidad: 2 },
        ],
      },
      null,
    );
    expect(primera).toMatchObject({
      estadoOrden: "recibida_parcial",
      excedentes: [{ skuId: pelota, cantidad: 2 }],
      fueraDeOrden: [{ skuId: ajeno, cantidad: 2 }],
    });
    expect((await saldo(central, pelota)).cantidad).toBe(10);
    expect(await saldo(central, camiseta)).toEqual({ cantidad: 3, costoPromedio: "12.106538" });
    expect(await saldo(central, ajeno)).toEqual({ cantidad: 0, costoPromedio: null });
    expect((await obtenerOrden(compras, ordenId)).estado).toBe("recibida_parcial");

    const segunda = await recibirOrden(
      operaciones,
      { ordenId, lecturas: [{ skuId: camiseta, cantidad: 4 }] },
      null,
    );
    expect(segunda.estadoOrden).toBe("recibida");
    expect(await saldo(central, camiseta)).toEqual({ cantidad: 7, costoPromedio: "12.106538" });

    // La que completa la línea lleva el saldo: 42.86 + 57.14 = 100.00.
    const lineaDe = async (recepcionId: string) =>
      (await obtenerRecepcion(admin, recepcionId)).lineas?.find((l) => l.skuId === camiseta);
    expect(await lineaDe(primera.id)).toMatchObject({
      cantidad: 3,
      baseImponible: "36.32",
      igv: "6.54",
      total: "42.86",
    });
    expect(await lineaDe(segunda.id)).toMatchObject({
      cantidad: 4,
      baseImponible: "48.43",
      igv: "8.71",
      total: "57.14",
    });
    expect(
      await codigoDe(
        recibirOrden(operaciones, { ordenId, lecturas: [{ skuId: pelota, cantidad: 1 }] }, null),
      ),
    ).toBe("ESTADO_NO_PERMITE");
  });

  it("si nada de lo contado está pendiente, no se crea la recepción", async () => {
    const [pelota, ajeno] = [await crearSkuDePrueba(admin.id), await crearSkuDePrueba(admin.id)];
    const ordenId = await ordenEmitida([linea(pelota, 10)]);
    expect(
      await codigoDe(
        recibirOrden(admin, { ordenId, lecturas: [{ skuId: ajeno, cantidad: 5 }] }, null),
      ),
    ).toBe("NADA_QUE_RECIBIR");
    expect((await obtenerOrden(compras, ordenId)).recepciones).toEqual([]);
  });

  it("dos personas reciben a la vez toda la orden: entra una sola vez", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const ordenId = await ordenEmitida([linea(pelota, 10)]);
    const recibir = (actor: ActorConDatos) =>
      recibirOrden(actor, { ordenId, lecturas: [{ skuId: pelota, cantidad: 10 }] }, null);

    const resultados = await Promise.allSettled([recibir(admin), recibir(operaciones)]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const fallo = resultados.find((r) => r.status === "rejected");
    expect((fallo as PromiseRejectedResult).reason).toMatchObject({ codigo: "ESTADO_NO_PERMITE" });

    expect((await saldo(central, pelota)).cantidad).toBe(10);
    const orden = await obtenerOrden(compras, ordenId);
    expect(orden.recepciones).toHaveLength(1);
    expect(orden.lineas[0]).toMatchObject({ cantidadRecibida: 10 });
  });

  it("dos recepciones parciales a la vez no pasan de lo pedido", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const ordenId = await ordenEmitida([linea(pelota, 10)]);
    const recibir = (actor: ActorConDatos) =>
      recibirOrden(actor, { ordenId, lecturas: [{ skuId: pelota, cantidad: 6 }] }, null);

    const resultados = await Promise.all([recibir(admin), recibir(operaciones)]);
    // Una recibe 6 y la otra solo las 4 que quedaban, con 2 de excedente.
    expect(resultados.map((r) => r.excedentes.length).sort()).toEqual([0, 1]);
    expect((await saldo(central, pelota)).cantidad).toBe(10);
    expect((await obtenerOrden(compras, ordenId)).estado).toBe("recibida");
  });

  it("orden con boleta o sin comprobante: el costo es todo lo pagado", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    // 10 pelotas a S/ 23.60: no hay crédito fiscal, así que cuestan S/ 23.60 y no S/ 20.00.
    const ordenId = await ordenEmitida(
      [{ ...linea(pelota, 10), precio: { tipo: "precio_unitario", monto: "23.60" } }],
      { conCreditoFiscal: false },
    );
    const recepcion = await recibirOrden(
      admin,
      { ordenId, lecturas: [{ skuId: pelota, cantidad: 10 }] },
      null,
    );
    expect(await saldo(central, pelota)).toEqual({ cantidad: 10, costoPromedio: "23.600000" });
    expect(await obtenerRecepcion(admin, recepcion.id)).toMatchObject({
      conCreditoFiscal: false,
      total: "236.00",
    });
  });

  it("la encargada recibe a ciegas en su tienda: no ve cantidades pedidas ni costos", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const ordenId = await ordenEmitida([linea(pelota, 10)], { almacenId: tienda1 });

    // No tiene compras.ver_documentos: solo la vista para recibir.
    expect(await codigoDe(obtenerOrden(encargada, ordenId))).toBe("NO_AUTORIZADO");
    const vista = await obtenerOrdenParaRecibir(encargada, ordenId);
    expect(vista.lineas.map((l) => l.skuId)).toEqual([pelota]);
    expect(JSON.stringify(vista)).not.toMatch(/cantidad|pendiente|valor|costo|base|igv|total/i);

    const recepcion = await recibirOrden(
      encargada,
      { ordenId, lecturas: [{ skuId: pelota, cantidad: 12 }] },
      null,
    );
    expect(recepcion).toMatchObject({
      estadoOrden: "recibida",
      excedentes: [{ skuId: pelota, cantidad: 2 }],
    });
    expect(JSON.stringify(recepcion)).not.toMatch(/valor|costo|base|igv|total/i);
    expect((await saldo(tienda1, pelota)).cantidad).toBe(10);
    expect(await codigoDe(obtenerRecepcion(encargada, recepcion.id))).toBe("NO_AUTORIZADO");
  });

  it("no reciben: la encargada en otro local ni el rol compras; operaciones sí, aunque la orden sea suya", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const lecturas = [{ skuId: pelota, cantidad: 10 }];
    const enCentral = await ordenEmitida([linea(pelota, 10)]);
    expect(await codigoDe(obtenerOrdenParaRecibir(encargada, enCentral))).toBe("NO_AUTORIZADO");
    expect(await codigoDe(recibirOrden(encargada, { ordenId: enCentral, lecturas }, null))).toBe(
      "NO_AUTORIZADO",
    );
    expect(await codigoDe(recibirOrden(compras, { ordenId: enCentral, lecturas }, null))).toBe(
      "NO_AUTORIZADO",
    );

    const { id: propia } = await crearOrden(
      operaciones,
      await datosOrden([linea(pelota, 10)]),
      null,
    );
    await enviarOrdenALiberacion(operaciones, propia, null);
    await liberarOrden(admin, propia, null);
    await recibirOrden(operaciones, { ordenId: propia, lecturas }, null);
    expect((await obtenerOrden(operaciones, propia)).estado).toBe("recibida");
  });

  it("una orden en borrador o por liberar no se recibe", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const lecturas = [{ skuId: pelota, cantidad: 1 }];
    const { id } = await crearOrden(compras, await datosOrden([linea(pelota, 10)]), null);
    expect(await codigoDe(recibirOrden(admin, { ordenId: id, lecturas }, null))).toBe(
      "ESTADO_NO_PERMITE",
    );
    await enviarOrdenALiberacion(compras, id, null);
    expect(await codigoDe(recibirOrden(admin, { ordenId: id, lecturas }, null))).toBe(
      "ESTADO_NO_PERMITE",
    );
    expect((await saldo(central, pelota)).cantidad).toBe(0);
  });
});

describe("compra sin orden", () => {
  async function datosSinOrden(lineas: DatosLineaCompra[], conCreditoFiscal = true) {
    return {
      proveedorId: await proveedorNuevo(),
      almacenId: central,
      conCreditoFiscal,
      guiaProveedor: "",
      observacion: "",
      lineas,
    };
  }

  it("S/ 236: no hay stock hasta que operaciones la libera", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const creada = await crearRecepcionSinOrden(
      compras,
      await datosSinOrden([linea(pelota, 10)]),
      null,
    );
    expect(creada.nivelesRequeridos).toBe(1);
    expect(await obtenerRecepcion(compras, creada.id)).toMatchObject({
      estado: "por_liberar",
      ordenCompraId: null,
      ingresadaEn: null,
      nivelesRequeridos: 1,
      total: "236.00",
    });
    expect(await saldo(central, pelota)).toEqual({ cantidad: 0, costoPromedio: null });
    expect(await movimientosDe(creada.id)).toEqual([]);
    expect(
      (await listarPorLiberar(operaciones)).some(
        (c) => c.tipo === "recepcion" && c.id === creada.id,
      ),
    ).toBe(true);

    expect(await codigoDe(liberarRecepcion(compras, creada.id, null))).toBe("NO_AUTORIZADO");
    expect(await liberarRecepcion(operaciones, creada.id, null)).toEqual({
      nivel: 1,
      completa: true,
    });

    expect(await saldo(central, pelota)).toEqual({ cantidad: 10, costoPromedio: "20.000000" });
    expect(await movimientosDe(creada.id)).toMatchObject([
      { tipo: "ingreso_compra", cantidad: 10, costoUnitario: "20.000000" },
    ]);
    const liberada = await obtenerRecepcion(compras, creada.id);
    expect(liberada.estado).toBe("liberada");
    expect(liberada.ingresadaEn).not.toBeNull();
    expect(liberada.lineas).toMatchObject([{ costoOrigen: "manual", costoUnitario: "20.000000" }]);
    expect(await accionesAuditadas("recepcion", creada.id)).toEqual(["crear", "liberar"]);
    expect(await codigoDe(liberarRecepcion(admin, creada.id, null))).toBe("NO_ESTA_POR_LIBERAR");
  });

  it("S/ 2,950: entra recién con la segunda liberación", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const creada = await crearRecepcionSinOrden(
      compras,
      await datosSinOrden([linea(pelota, 100, "25.00")]),
      null,
    );
    expect(creada.nivelesRequeridos).toBe(2);
    expect(await liberarRecepcion(operaciones, creada.id, null)).toEqual({
      nivel: 1,
      completa: false,
    });
    expect((await saldo(central, pelota)).cantidad).toBe(0);
    expect(await liberarRecepcion(admin, creada.id, null)).toEqual({ nivel: 2, completa: true });
    expect(await saldo(central, pelota)).toEqual({ cantidad: 100, costoPromedio: "25.000000" });
  });

  it("rechazada: no entra al stock y ya no se libera", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const creada = await crearRecepcionSinOrden(
      compras,
      await datosSinOrden([linea(pelota, 10)]),
      null,
    );
    await rechazarRecepcion(operaciones, creada.id, "Se digitó mal la cantidad", null);
    expect(await obtenerRecepcion(compras, creada.id)).toMatchObject({
      estado: "rechazada",
      ingresadaEn: null,
    });
    expect(await codigoDe(liberarRecepcion(operaciones, creada.id, null))).toBe(
      "NO_ESTA_POR_LIBERAR",
    );
    expect(await saldo(central, pelota)).toEqual({ cantidad: 0, costoPromedio: null });
    expect(await movimientosDe(creada.id)).toEqual([]);
    expect(await accionesAuditadas("recepcion", creada.id)).toEqual(["crear", "rechazar"]);
  });

  it("sin factura: el costo es todo lo pagado", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const creada = await crearRecepcionSinOrden(
      compras,
      await datosSinOrden(
        [{ ...linea(pelota, 12), precio: { tipo: "total_linea", monto: "259.60" } }],
        false,
      ),
      null,
    );
    await liberarRecepcion(operaciones, creada.id, null);
    // 12 al precio de 11: S/ 259.60 ÷ 12 = 21.633333.
    expect(await saldo(central, pelota)).toEqual({ cantidad: 12, costoPromedio: "21.633333" });
  });

  it("la registra quien tiene compras.gestionar y no la libera quien la registró", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const datos = await datosSinOrden([linea(pelota, 10)]);
    for (const actor of [encargada, gerente, contador]) {
      expect(await codigoDe(crearRecepcionSinOrden(actor, datos, null))).toBe("NO_AUTORIZADO");
    }
    const creada = await crearRecepcionSinOrden(operaciones, datos, null);
    await expect(liberarRecepcion(operaciones, creada.id, null)).rejects.toMatchObject({
      motivo: "separacion_funciones",
    });
    expect((await saldo(central, pelota)).cantidad).toBe(0);
  });
});

describe("listarPorLiberar", () => {
  it("lista órdenes y compras sin orden con su nivel, en orden, y según el rol de quien mira", async () => {
    const pelota = await crearSkuDePrueba(admin.id);
    const datos = await datosOrden([linea(pelota, 10)]); // S/ 236: 1 liberación.
    const ordenDeCompras = (await crearOrden(compras, datos, null)).id;
    const ordenDeOperaciones = (
      await crearOrden(operaciones, await datosOrden([linea(pelota, 10)]), null)
    ).id;
    const ordenDeDosNiveles = (
      await crearOrden(compras, await datosOrden([linea(pelota, 100, "25.00")]), null)
    ).id; // S/ 2,950: 2 liberaciones.
    const borrador = (await crearOrden(compras, await datosOrden([linea(pelota, 1)]), null)).id;
    for (const [actor, id] of [
      [compras, ordenDeCompras],
      [operaciones, ordenDeOperaciones],
      [compras, ordenDeDosNiveles],
    ] as const) {
      await enviarOrdenALiberacion(actor, id, null);
    }
    const sinOrden = (
      await crearRecepcionSinOrden(
        compras,
        {
          proveedorId: await proveedorNuevo(),
          almacenId: central,
          conCreditoFiscal: true,
          guiaProveedor: "",
          observacion: "",
          lineas: [linea(pelota, 10)],
        },
        null,
      )
    ).id;
    const mios = new Set([
      ordenDeCompras,
      ordenDeOperaciones,
      ordenDeDosNiveles,
      borrador,
      sinOrden,
    ]);
    const vista = async (actor: ActorConDatos) =>
      (await listarPorLiberar(actor))
        .filter((c) => mios.has(c.id))
        .map((c) => [c.tipo, c.id, c.nivel, c.nivelesRequeridos] as const);

    // Operaciones da la 1.ª de lo que crearon otros; lo suyo no. Las órdenes van antes que las
    // compras sin orden, cada grupo por id; el borrador no aparece.
    const deOperaciones = [
      ["orden", ordenDeCompras, 1, 1] as const,
      ["orden", ordenDeDosNiveles, 1, 2] as const,
    ].sort((a, b) => a[1].localeCompare(b[1]));
    expect(await vista(operaciones)).toEqual([...deOperaciones, ["recepcion", sinOrden, 1, 1]]);
    // Gerencia solo da la 1.ª de lo creado por operaciones.
    expect(await vista(gerente)).toEqual([["orden", ordenDeOperaciones, 1, 1]]);
    expect(await vista(admin)).toEqual([["orden", ordenDeOperaciones, 1, 1]]);

    // Los datos de la fila.
    const fila = (await listarPorLiberar(operaciones)).find((c) => c.id === ordenDeDosNiveles);
    expect(fila).toMatchObject({
      tipo: "orden",
      total: "2950.00",
      creadoPor: compras.nombre,
      nivel: 1,
      nivelesRequeridos: 2,
    });

    // Tras la 1.ª liberación la 2.ª pasa a gerencia y sale de la lista de operaciones.
    await liberarOrden(operaciones, ordenDeDosNiveles, null);
    expect((await vista(operaciones)).map((f) => f[1])).not.toContain(ordenDeDosNiveles);
    expect(await vista(gerente)).toContainEqual(["orden", ordenDeDosNiveles, 2, 2]);

    // Quien no libera no ve la lista.
    for (const actor of [compras, encargada, contador]) {
      expect(await codigoDe(listarPorLiberar(actor))).toBe("NO_AUTORIZADO");
    }
  });
});
