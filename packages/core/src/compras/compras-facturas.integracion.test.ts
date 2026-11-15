// Factura del proveedor contra PostgreSQL (docs/modulos/compras.md, sección 7, y sección 14,
// puntos 26 y 29 a 33). Se corren con `pnpm test:integracion`.
//
// Cada prueba usa un proveedor nuevo, así las series y números no chocan entre pruebas. Los
// montos quedan en S/ 236 (una liberación), lejos de los límites que mueve `compras-tablas`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  existencia,
  facturaProveedor,
  movimientoKardex,
  registroAuditoria,
} from "@aspire/db/schema";
import { and, count, eq } from "drizzle-orm";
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
  anularFactura,
  crearOrden,
  crearProveedor,
  crearRecepcionSinOrden,
  enviarOrdenALiberacion,
  liberarOrden,
  liberarRecepcion,
  listarDiferenciasDeFacturas,
  listarFacturas,
  listarRecepciones,
  obtenerFactura,
  obtenerRecepcion,
  proponerFactura,
  rechazarRecepcion,
  recibirOrden,
  registrarFactura,
  type DatosFactura,
  type DatosLineaCompra,
} from ".";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let compras: ActorConDatos;
let encargada: ActorConDatos;
let contador: ActorConDatos;
let gerente: ActorConDatos;
let central: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  compras = await actorDemo("demo.compras");
  encargada = await actorDemo("demo.encargada");
  contador = await actorDemo("demo.contador");
  gerente = await actorDemo("demo.gerente");
  central = await almacenDeLocal("CEN");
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

/** Orden de compras al proveedor, liberada (S/ 236 → una liberación) y emitida. */
async function ordenEmitida(
  proveedorId: string,
  lineas: DatosLineaCompra[],
  conCreditoFiscal = true,
): Promise<string> {
  const { id } = await crearOrden(
    compras,
    {
      proveedorId,
      almacenDestinoId: central,
      fecha: "2026-11-14",
      conCreditoFiscal,
      observacion: "",
      lineas,
    },
    null,
  );
  await enviarOrdenALiberacion(compras, id, null);
  await liberarOrden(operaciones, id, null);
  return id;
}

/** Una recepción ya ingresada (`liberada`): orden de 10 × S/ 20.00 recibida completa. */
async function recepcionIngresada(
  proveedorId: string,
  skuId: string,
  cantidad = 10,
  valorUnitario = "20.00",
): Promise<string> {
  const ordenId = await ordenEmitida(proveedorId, [linea(skuId, cantidad, valorUnitario)]);
  const { id } = await recibirOrden(
    operaciones,
    { ordenId, guiaProveedor: "", observacion: "", lecturas: [{ skuId, cantidad }] },
    null,
  );
  return id;
}

/** La factura del papel: 10 × S/ 20.00 sin IGV, total impreso 236.00. */
function datosFactura(
  proveedorId: string,
  recepcionIds: string[],
  lineas: DatosFactura["lineas"],
  extra: Partial<DatosFactura> = {},
): DatosFactura {
  return {
    proveedorId,
    tipoDocumento: "01",
    serie: "F001",
    numero: "123",
    fechaEmision: "2026-11-14",
    fechaVencimiento: "2026-12-14",
    totalImpreso: "236.00",
    recepcionIds,
    lineas,
    ...extra,
  };
}

const lineaFactura = (skuId: string, cantidad = 10, valorUnitario = "20.00") => ({
  ...linea(skuId, cantidad, valorUnitario),
  descripcion: "",
});

const flete = (total: string) => ({
  skuId: null,
  descripcion: "Flete Lima centro",
  cantidad: 1,
  afectacionIgv: "10" as const,
  precio: { tipo: "total_linea" as const, monto: total },
});

const AHORA = new Date("2026-11-14T17:00:00Z");

async function facturasDelProveedor(proveedorId: string): Promise<number> {
  const [f] = await obtenerDb()
    .select({ n: count() })
    .from(facturaProveedor)
    .where(eq(facturaProveedor.proveedorId, proveedorId));
  return f?.n ?? 0;
}

async function accionesAuditadas(entidadId: string): Promise<string[]> {
  const filas = await obtenerDb()
    .select({ accion: registroAuditoria.accion })
    .from(registroAuditoria)
    .where(
      and(
        eq(registroAuditoria.entidad, "factura_proveedor"),
        eq(registroAuditoria.entidadId, entidadId),
      ),
    )
    .orderBy(registroAuditoria.fecha, registroAuditoria.id);
  return filas.map((f) => f.accion);
}

describe("registrar la factura del proveedor", () => {
  it("guarda cabecera, líneas y recepciones ligadas, y queda en auditoría", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);

    const { id, cuadre } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]),
      null,
      AHORA,
    );
    expect(cuadre).toEqual({ diferencia: "0.00", porRedondeo: false, totalAPagar: "236.00" });

    const factura = await obtenerFactura(compras, id);
    expect(factura).toMatchObject({
      tipoDocumento: "01",
      serie: "F001",
      numero: "123",
      estado: "registrada",
      baseImponible: "200.00",
      igv: "36.00",
      total: "236.00",
      totalImpreso: "236.00",
      diferenciaRedondeo: "0.00",
      percepcion: null,
      totalAPagar: "236.00",
      recepciones: [{ id: recepcionId }],
      lineasGasto: [],
      diferencias: { costo: [], cantidad: [] },
    });
    expect(factura.lineas).toMatchObject([
      { skuId: pelota, cantidad: 10, valorUnitario: "20.000000", total: "236.00" },
    ]);
    expect(await accionesAuditadas(id)).toEqual(["crear"]);
  });

  it("la recepción deja de figurar «sin factura»", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const sinFactura = () => listarRecepciones(compras, { proveedorId, sinFactura: true });

    expect((await sinFactura()).map((r) => r.id)).toEqual([recepcionId]);
    await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]),
      null,
      AHORA,
    );
    expect(await sinFactura()).toEqual([]);
    expect(await listarRecepciones(compras, { proveedorId })).toMatchObject([
      { id: recepcionId, conFactura: true },
    ]);
  });

  it("normaliza serie y número: «f001-00123» es el mismo documento que «F001-123»", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const { id } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], {
        serie: " f001 ",
        numero: "00123",
      }),
      null,
      AHORA,
    );
    expect(await obtenerFactura(compras, id)).toMatchObject({ serie: "F001", numero: "123" });
  });

  it("la fecha de emisión no puede ser futura (en Lima)", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    // 2026-11-15 a las 03:00 UTC aún es 14 en Lima.
    const deNoche = new Date("2026-11-15T03:00:00Z");
    expect(
      await codigoDe(
        registrarFactura(
          compras,
          datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], {
            fechaEmision: "2026-11-15",
          }),
          null,
          deNoche,
        ),
      ),
    ).toBe("FECHA_FUTURA");
    expect(await facturasDelProveedor(proveedorId)).toBe(0);
  });

  it("la percepción no entra al cuadre: se suma a lo que hay que pagar", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const { id } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], { percepcion: "4.72" }),
      null,
      AHORA,
    );
    expect(await obtenerFactura(compras, id)).toMatchObject({
      total: "236.00",
      percepcion: "4.72",
      totalAPagar: "240.72",
    });
  });
});

describe("documento duplicado", () => {
  it("rechaza el mismo documento del mismo proveedor", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const datos = datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]);
    await registrarFactura(compras, datos, null, AHORA);
    expect(await codigoDe(registrarFactura(compras, datos, null, AHORA))).toBe("FACTURA_DUPLICADA");
    expect(await facturasDelProveedor(proveedorId)).toBe(1);
  });

  it("dos registros a la vez del mismo documento: entra uno solo", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const datos = datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]);
    const codigos = await Promise.all([
      codigoDe(registrarFactura(compras, datos, null, AHORA)),
      codigoDe(registrarFactura(operaciones, datos, null, AHORA)),
    ]);
    expect(codigos.sort()).toEqual(["FACTURA_DUPLICADA", undefined]);
    expect(await facturasDelProveedor(proveedorId)).toBe(1);
  });

  it("después de anularla, el mismo documento se registra bien", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const datos = datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]);
    const { id } = await registrarFactura(compras, datos, null, AHORA);
    await anularFactura(compras, id, "Se digitó mal el precio", null);
    const nueva = await registrarFactura(compras, datos, null, AHORA);
    expect(nueva.id).not.toBe(id);
  });

  it("el mismo número de otro proveedor no es duplicado", async () => {
    const [prov1, prov2] = [await proveedorNuevo(), await proveedorNuevo()];
    const pelota = await crearSkuDePrueba(admin.id);
    const [rc1, rc2] = [
      await recepcionIngresada(prov1, pelota),
      await recepcionIngresada(prov2, pelota),
    ];
    await registrarFactura(
      compras,
      datosFactura(prov1, [rc1], [lineaFactura(pelota)]),
      null,
      AHORA,
    );
    await registrarFactura(
      compras,
      datosFactura(prov2, [rc2], [lineaFactura(pelota)]),
      null,
      AHORA,
    );
    expect(await facturasDelProveedor(prov2)).toBe(1);
  });
});

describe("cuadre con el total impreso", () => {
  it("acepta S/ 0.10 de diferencia y la deja anotada", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const { id, cuadre } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], { totalImpreso: "236.10" }),
      null,
      AHORA,
    );
    expect(cuadre).toMatchObject({ diferencia: "0.10", porRedondeo: true });
    expect(await obtenerFactura(contador, id)).toMatchObject({
      total: "236.00",
      totalImpreso: "236.10",
      diferenciaRedondeo: "0.10",
      totalAPagar: "236.10",
    });
  });

  it("rechaza S/ 0.11 de diferencia y no guarda nada", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    expect(
      await codigoDe(
        registrarFactura(
          compras,
          datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], {
            totalImpreso: "235.89",
          }),
          null,
          AHORA,
        ),
      ),
    ).toBe("FACTURA_NO_CUADRA");
    expect(await facturasDelProveedor(proveedorId)).toBe(0);
  });
});

describe("recepciones que se pueden facturar", () => {
  it("rechaza una recepción de otro proveedor", async () => {
    const [proveedorId, otro] = [await proveedorNuevo(), await proveedorNuevo()];
    const pelota = await crearSkuDePrueba(admin.id);
    const ajena = await recepcionIngresada(otro, pelota);
    expect(
      await codigoDe(
        registrarFactura(
          compras,
          datosFactura(proveedorId, [ajena], [lineaFactura(pelota)]),
          null,
          AHORA,
        ),
      ),
    ).toBe("RECEPCION_DE_OTRO_PROVEEDOR");
    expect(await codigoDe(proponerFactura(compras, { proveedorId, recepcionIds: [ajena] }))).toBe(
      "RECEPCION_DE_OTRO_PROVEEDOR",
    );
  });

  it("rechaza una compra sin orden que aún espera liberación, y una rechazada", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const sinOrden = () =>
      crearRecepcionSinOrden(
        compras,
        {
          proveedorId,
          almacenId: central,
          conCreditoFiscal: true,
          guiaProveedor: "",
          observacion: "",
          lineas: [linea(pelota, 10)],
        },
        null,
      );
    const porLiberar = await sinOrden();
    const rechazada = await sinOrden();
    await rechazarRecepcion(operaciones, rechazada.id, "Precio mal digitado", null);

    for (const recepcionId of [porLiberar.id, rechazada.id]) {
      expect(
        await codigoDe(
          registrarFactura(
            compras,
            datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]),
            null,
            AHORA,
          ),
        ),
      ).toBe("RECEPCION_NO_INGRESADA");
    }
  });

  it("acepta una compra sin orden ya liberada", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const { id: recepcionId } = await crearRecepcionSinOrden(
      compras,
      {
        proveedorId,
        almacenId: central,
        conCreditoFiscal: true,
        guiaProveedor: "",
        observacion: "",
        lineas: [linea(pelota, 10)],
      },
      null,
    );
    await liberarRecepcion(operaciones, recepcionId, null);
    const { id } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]),
      null,
      AHORA,
    );
    expect((await obtenerFactura(compras, id)).recepciones).toMatchObject([{ id: recepcionId }]);
  });
});

describe("una factura con varias recepciones y una recepción con varias facturas", () => {
  it("propone las líneas juntando el mismo SKU de dos entregas de una orden", async () => {
    const proveedorId = await proveedorNuevo();
    const camiseta = await crearSkuDePrueba(admin.id);
    // 7 camisetas con total S/ 100.00; llegan 3 y luego 4 (sección 14, punto 24).
    const ordenId = await ordenEmitida(proveedorId, [
      { ...linea(camiseta, 7), precio: { tipo: "total_linea", monto: "100.00" } },
    ]);
    const recibir = async (cantidad: number) =>
      (
        await recibirOrden(
          operaciones,
          {
            ordenId,
            guiaProveedor: "",
            observacion: "",
            lecturas: [{ skuId: camiseta, cantidad }],
          },
          null,
        )
      ).id;
    const [primera, segunda] = [await recibir(3), await recibir(4)];

    const { lineas } = await proponerFactura(compras, {
      proveedorId,
      recepcionIds: [primera, segunda],
    });
    expect(lineas).toEqual([
      {
        skuId: camiseta,
        afectacionIgv: "10",
        cantidad: 7,
        precio: { tipo: "total_linea", monto: "100.00" },
        baseImponible: "84.75",
        igv: "15.25",
        total: "100.00",
      },
    ]);

    const { id } = await registrarFactura(
      compras,
      datosFactura(
        proveedorId,
        [primera, segunda],
        lineas.map((l) => ({ ...l, descripcion: "" })),
        { totalImpreso: "100.00" },
      ),
      null,
      AHORA,
    );
    expect(await obtenerFactura(compras, id)).toMatchObject({
      total: "100.00",
      recepciones: [{ id: primera }, { id: segunda }],
      diferencias: { costo: [], cantidad: [] },
    });
  });

  it("una entrega con dos facturas: la diferencia de cantidad se va con la segunda", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);

    // 6 × S/ 20.00 → 141.60; 4 × S/ 20.00 → 94.40.
    const primera = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota, 6)], {
        numero: "1",
        totalImpreso: "141.60",
      }),
      null,
      AHORA,
    );
    expect((await obtenerFactura(compras, primera.id)).diferencias?.cantidad).toMatchObject([
      { skuId: pelota, porFacturar: 10, facturado: 6, diferencia: -4 },
    ]);

    const segunda = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota, 4)], {
        numero: "2",
        totalImpreso: "94.40",
      }),
      null,
      AHORA,
    );
    expect((await obtenerFactura(compras, primera.id)).diferencias?.cantidad).toEqual([]);
    expect((await obtenerFactura(compras, segunda.id)).diferencias?.cantidad).toEqual([]);
    expect(await listarRecepciones(compras, { proveedorId })).toMatchObject([
      { id: recepcionId, conFactura: true },
    ]);
  });
});

describe("diferencias entre recepción y factura", () => {
  it("reporta la diferencia de costo y no toca el kardex", async () => {
    const proveedorId = await proveedorNuevo();
    const camiseta = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, camiseta, 10, "21.50");
    const kardexAntes = await obtenerDb()
      .select({ n: count() })
      .from(movimientoKardex)
      .where(eq(movimientoKardex.skuId, camiseta));
    const [saldoAntes] = await obtenerDb()
      .select({ cantidad: existencia.cantidad, costo: existencia.costoPromedio })
      .from(existencia)
      .where(and(eq(existencia.almacenId, central), eq(existencia.skuId, camiseta)));

    // 10 × S/ 22.00 → 259.60.
    const { id } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(camiseta, 10, "22.00")], {
        totalImpreso: "259.60",
      }),
      null,
      AHORA,
    );
    expect((await obtenerFactura(compras, id)).diferencias?.costo).toMatchObject([
      {
        skuId: camiseta,
        costoRecibido: "21.500000",
        costoFacturado: "22.000000",
        diferencia: "0.500000",
      },
    ]);
    expect(await listarDiferenciasDeFacturas(gerente, { proveedorId })).toMatchObject([
      {
        facturaId: id,
        tipo: "costo",
        skuId: camiseta,
        recibido: "21.500000",
        facturado: "22.000000",
      },
    ]);

    const kardexDespues = await obtenerDb()
      .select({ n: count() })
      .from(movimientoKardex)
      .where(eq(movimientoKardex.skuId, camiseta));
    const [saldoDespues] = await obtenerDb()
      .select({ cantidad: existencia.cantidad, costo: existencia.costoPromedio })
      .from(existencia)
      .where(and(eq(existencia.almacenId, central), eq(existencia.skuId, camiseta)));
    expect(kardexDespues).toEqual(kardexAntes);
    expect(saldoDespues).toEqual(saldoAntes);
  });

  it("se recibió «con factura» y llegó boleta: el costo facturado es todo lo pagado", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const { id } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], {
        tipoDocumento: "03",
        serie: "B001",
      }),
      null,
      AHORA,
    );
    expect((await obtenerFactura(compras, id)).diferencias?.costo).toMatchObject([
      { costoRecibido: "20.000000", costoFacturado: "23.600000", diferencia: "3.600000" },
    ]);
  });

  it("un SKU facturado que no llegó, y el flete, que no se compara", async () => {
    const proveedorId = await proveedorNuevo();
    const [pelota, short] = [await crearSkuDePrueba(admin.id), await crearSkuDePrueba(admin.id)];
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    // 236.00 + 2 shorts × S/ 15.00 (35.40) + flete 23.60 = 295.00.
    const { id } = await registrarFactura(
      compras,
      datosFactura(
        proveedorId,
        [recepcionId],
        [lineaFactura(pelota), lineaFactura(short, 2, "15.00"), flete("23.60")],
        { totalImpreso: "295.00" },
      ),
      null,
      AHORA,
    );
    const factura = await obtenerFactura(compras, id);
    expect(factura.lineasGasto).toMatchObject([
      { descripcion: "Flete Lima centro", cantidad: 1, total: "23.60" },
    ]);
    expect(factura.lineas?.map((l) => l.skuId)).toEqual([pelota, short]);
    expect(factura.diferencias).toEqual({
      costo: [],
      cantidad: [
        expect.objectContaining({ skuId: short, porFacturar: 0, facturado: 2, diferencia: 2 }),
      ],
    });
  });

  it("una línea de gasto sin descripción no se acepta", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    await expect(
      registrarFactura(
        compras,
        datosFactura(
          proveedorId,
          [recepcionId],
          [lineaFactura(pelota), { ...flete("23.60"), descripcion: "  " }],
        ),
        null,
        AHORA,
      ),
    ).rejects.toThrow("descripción");
  });
});

describe("anular la factura", () => {
  it("con motivo; queda en auditoría y la recepción vuelve a figurar sin factura", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const { id } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]),
      null,
      AHORA,
    );

    expect(await codigoDe(anularFactura(compras, id, "   ", null))).toBe("MOTIVO_REQUERIDO");
    await anularFactura(operaciones, id, "Número mal digitado", null);
    expect(await obtenerFactura(compras, id)).toMatchObject({
      estado: "anulada",
      diferencias: null,
    });
    expect(await codigoDe(anularFactura(compras, id, "Otra vez", null))).toBe("FACTURA_ANULADA");
    expect(await accionesAuditadas(id)).toEqual(["crear", "anular"]);
    expect(
      (await listarRecepciones(compras, { proveedorId, sinFactura: true })).map((r) => r.id),
    ).toEqual([recepcionId]);
    expect(await listarFacturas(compras, { proveedorId, estado: "anulada" })).toMatchObject([
      { id, estado: "anulada" },
    ]);
  });
});

describe("quién ve y quién registra", () => {
  it("el contador ve cabecera, totales, gastos y recepciones, pero no las líneas por SKU", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const { id } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota), flete("23.60")], {
        totalImpreso: "259.60",
      }),
      null,
      AHORA,
    );

    const vista = await obtenerFactura(contador, id);
    expect(vista).toMatchObject({
      baseImponible: "220.00",
      igv: "39.60",
      total: "259.60",
      recepciones: [{ id: recepcionId }],
      lineasGasto: [{ descripcion: "Flete Lima centro" }],
      lineas: null,
      diferencias: null,
    });
    expect(await listarFacturas(contador, { proveedorId })).toMatchObject([{ id }]);
    expect(await codigoDe(listarDiferenciasDeFacturas(contador, { proveedorId }))).toBe(
      "NO_AUTORIZADO",
    );
    expect(
      await codigoDe(
        registrarFactura(
          contador,
          datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], { numero: "9" }),
          null,
          AHORA,
        ),
      ),
    ).toBe("NO_AUTORIZADO");
    expect(await codigoDe(anularFactura(contador, id, "No me toca", null))).toBe("NO_AUTORIZADO");
  });

  it("el contador ve los totales de la recepción, pero no sus líneas por SKU", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    expect(await obtenerRecepcion(contador, recepcionId)).toMatchObject({
      baseImponible: "200.00",
      igv: "36.00",
      total: "236.00",
      lineas: null,
    });
    expect((await obtenerRecepcion(compras, recepcionId)).lineas).toMatchObject([
      { skuId: pelota, valorUnitario: "20.000000", costoUnitario: "20.000000" },
    ]);
  });

  it("la recepción lista sus facturas, también las anuladas", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    expect((await obtenerRecepcion(contador, recepcionId)).facturas).toEqual([]);
    const { id: mal } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], { numero: "000123" }),
      null,
      AHORA,
    );
    await anularFactura(compras, mal, "Número mal digitado", null);
    const { id: bien } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], { numero: "124" }),
      null,
      AHORA,
    );
    const { facturas, conFactura } = await obtenerRecepcion(contador, recepcionId);
    expect(conFactura).toBe(true);
    expect(facturas).toHaveLength(2);
    expect(facturas).toEqual(
      expect.arrayContaining([
        { id: mal, tipoDocumento: "01", documento: "F001-123", estado: "anulada" },
        { id: bien, tipoDocumento: "01", documento: "F001-124", estado: "registrada" },
      ]),
    );
  });

  it("la encargada no ve ni registra facturas", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const { id } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]),
      null,
      AHORA,
    );
    for (const intento of [
      listarFacturas(encargada),
      obtenerFactura(encargada, id),
      listarDiferenciasDeFacturas(encargada),
      proponerFactura(encargada, { proveedorId, recepcionIds: [recepcionId] }),
      registrarFactura(
        encargada,
        datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], { numero: "8" }),
        null,
        AHORA,
      ),
    ]) {
      expect(await codigoDe(intento)).toBe("NO_AUTORIZADO");
    }
  });

  it("el gerente consulta facturas y diferencias, pero no registra", async () => {
    const proveedorId = await proveedorNuevo();
    const pelota = await crearSkuDePrueba(admin.id);
    const recepcionId = await recepcionIngresada(proveedorId, pelota);
    const { id } = await registrarFactura(
      compras,
      datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)]),
      null,
      AHORA,
    );
    expect((await obtenerFactura(gerente, id)).lineas).toHaveLength(1);
    expect(
      await codigoDe(
        registrarFactura(
          gerente,
          datosFactura(proveedorId, [recepcionId], [lineaFactura(pelota)], { numero: "7" }),
          null,
          AHORA,
        ),
      ),
    ).toBe("NO_AUTORIZADO");
  });
});
