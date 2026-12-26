// Importaciones contra la base (docs/modulos/importaciones.md, sección 12): migración 0057,
// liberación (IM-37, IM-43, IM-44, IM-46), recepción con costo provisional (IM-17 a IM-20,
// IM-39), liquidación con ajuste de costo en el kardex (IM-21, IM-22, IM-27, IM-31, IM-33 a
// IM-36, IM-45), Margen real (IM-32) y permisos del contador (IM-38). Se corren con
// `pnpm test:integracion`.
//
// El ejemplo base de la spec (IM-000001): A 200 × USD 4.00, B 100 × USD 9.00, C 300 × USD 1.00;
// DUA con TC 3.750 y ad valorem S/ 544.50 en una sola serie; flete USD 400.00 y seguro USD 20.00
// con TC 3.750; agente S/ 500.00 (primero estimado); almacén S/ 380.00 y transporte S/ 300.00
// por cantidad. El destino es la Tienda 2, para poder vender antes de liquidar.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  existencia,
  importacionAjuste,
  importacionLiquidacionLinea,
  movimientoKardex,
  recepcionLinea,
  ventaLinea,
} from "@aspire/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { obtenerActor, prepararUsuarioDePrueba, type ActorConDatos } from "../acceso/servicio";
import { diaEnLima } from "../acceso/vigencia";
import { reporteImportaciones, reporteMargen } from "../analisis";
import { actorDemo, almacenDeLocal, codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { registrarVenta } from "../ventas/servicio-venta";
import {
  anularGasto,
  cerrarPendienteImportacion,
  crearImportacion,
  crearProveedorExterior,
  enviarImportacionALiberacion,
  liberarImportacion,
  liquidarImportacion,
  obtenerImportacion,
  obtenerImportacionParaRecibir,
  obtenerLiquidacionImportacion,
  recibirImportacion,
  registrarDua,
  registrarGasto,
  verLiquidacionPropuesta,
  type DatosGasto,
} from ".";

let admin: ActorConDatos;
let operaciones: ActorConDatos;
let compras: ActorConDatos;
let gerente: ActorConDatos;
let gerente2: ActorConDatos;
let contador: ActorConDatos;
let encargadaTda2: ActorConDatos;
let vendedora: ActorConDatos;
let tienda2: string;
let almacenTda2: string;
let proveedorId: string;

beforeAll(async () => {
  admin = await actorDemo("demo.admin");
  operaciones = await actorDemo("demo.operaciones");
  compras = await actorDemo("demo.compras");
  gerente = await actorDemo("demo.gerente");
  contador = await actorDemo("demo.contador");
  const pos = await prepararPos(`it.im${String(randomInt(1_000_000))}`);
  encargadaTda2 = pos.encargada1;
  vendedora = pos.vendedora;
  tienda2 = pos.tienda2;
  almacenTda2 = await almacenDeLocal("TDA2");
  const idGerente2 = await prepararUsuarioDePrueba({
    nombre: "IT Importaciones gerente 2",
    usuario: `it.im.gerente2.${randomBytes(3).toString("hex")}`,
    rol: "gerente",
    locales: [],
    localesPorCodigo: [],
    claveInicial: `Clave-${randomBytes(8).toString("hex")}`,
  });
  const g2 = await obtenerActor(idGerente2);
  if (!g2) throw new Error("No se creó el segundo gerente.");
  gerente2 = g2;
  ({ id: proveedorId } = await crearProveedorExterior(
    admin,
    { razonSocial: "Fábrica Ningbo (prueba)", pais: "cn", identificadorFiscal: "91330200" },
    null,
  ));
});

afterAll(async () => {
  await cerrarDb();
});

const db = () => obtenerDb();

async function skuNuevo(): Promise<string> {
  return skuConStock({ precio: "49.90", stock: 0, costo: "1.00" });
}

interface Ejemplo {
  id: string;
  a: string;
  b: string;
  c: string;
}

/** El expediente del ejemplo base, creado por `compras` y en borrador. */
async function expedienteBase(creador: ActorConDatos = compras): Promise<Ejemplo> {
  const [a, b, c] = [await skuNuevo(), await skuNuevo(), await skuNuevo()];
  const linea = (skuId: string, cantidad: number, fob: string) => ({
    skuId,
    cantidad,
    fob: { tipo: "unitario" as const, monto: fob },
  });
  const { id } = await crearImportacion(
    creador,
    {
      proveedorId,
      moneda: "USD",
      almacenDestinoId: almacenTda2,
      fechaPedido: "2026-10-01",
      observacion: "",
      lineas: [linea(a, 200, "4.00"), linea(b, 100, "9.00"), linea(c, 300, "1.00")],
    },
    null,
  );
  return { id, a, b, c };
}

/** Enviado con TC 3.760 (S/ 7,520.00, tramo de gerencia) y liberado por gerente y admin. */
async function emitido(creador: ActorConDatos = compras): Promise<Ejemplo> {
  const e = await expedienteBase(creador);
  await enviarImportacionALiberacion(creador, e.id, { tipoCambio: "3.760" }, null);
  await liberarImportacion(gerente, e.id, null);
  await liberarImportacion(admin, e.id, null);
  return e;
}

async function conDua(e: Ejemplo): Promise<void> {
  await registrarDua(
    operaciones,
    e.id,
    {
      numero: "118-2026-10-012345",
      fechaNumeracion: "2026-12-01",
      tipoCambio: "3.750",
      tasaDespacho: "0.00",
      igv: "1539.12",
      ipm: "192.39",
      percepcion: "397.29",
      series: [{ numero: 1, adValorem: "544.50", skuIds: [] }],
    },
    null,
  );
}

const gastoUsd = (concepto: "flete" | "seguro", base: string): DatosGasto => ({
  concepto,
  comprobante: "factura",
  numeroComprobante: "F001-123",
  fechaEmision: "2026-12-01",
  moneda: "USD",
  tipoCambio: "3.750",
  base,
  igv: "0.00",
});
const gastoSoles = (
  concepto: DatosGasto["concepto"],
  base: string,
  extra: Partial<DatosGasto> = {},
): DatosGasto => ({
  concepto,
  comprobante: "factura",
  numeroComprobante: `F001-${String(randomInt(100_000))}`,
  fechaEmision: "2026-12-02",
  moneda: "PEN",
  base,
  igv: (Number(base) * 0.18).toFixed(2),
  ...extra,
});

/** Flete, seguro, la DUA y el agente estimado (IM-18). Devuelve el id del estimado. */
async function gastosAlRecibir(e: Ejemplo): Promise<string> {
  await conDua(e);
  await registrarGasto(operaciones, e.id, gastoUsd("flete", "400.00"), null);
  await registrarGasto(operaciones, e.id, gastoUsd("seguro", "20.00"), null);
  const { id } = await registrarGasto(
    operaciones,
    e.id,
    gastoSoles("agente_aduanas", "500.00", {
      estimado: true,
      numeroComprobante: null,
      igv: "90.00",
    }),
    null,
  );
  return id;
}

/** Los gastos reales que faltan: el agente que reemplaza al estimado, el almacén y el transporte. */
async function gastosReales(e: Ejemplo, estimadoId: string, agente = "500.00"): Promise<void> {
  await registrarGasto(
    compras,
    e.id,
    gastoSoles("agente_aduanas", agente, { reemplazaA: estimadoId }),
    null,
  );
  await registrarGasto(compras, e.id, gastoSoles("almacen", "380.00"), null);
  await registrarGasto(
    compras,
    e.id,
    gastoSoles("transporte_local", "300.00", { metodo: "cantidad" }),
    null,
  );
}

async function recibir(e: Ejemplo, lecturas: { skuId: string; cantidad: number }[]) {
  return recibirImportacion(operaciones, { importacionId: e.id, lecturas }, null);
}

async function saldo(skuId: string) {
  const [fila] = await db()
    .select({ cantidad: existencia.cantidad, costoPromedio: existencia.costoPromedio })
    .from(existencia)
    .where(and(eq(existencia.skuId, skuId), eq(existencia.almacenId, almacenTda2)));
  return fila;
}

async function vender(skuId: string, unidades: number): Promise<void> {
  const { token } = await cajaLista();
  // De a 10 (S/ 499.00): una boleta por debajo del monto que exige identificar al cliente.
  for (let vendidas = 0; vendidas < unidades; vendidas += 10) {
    const n = Math.min(10, unidades - vendidas);
    await registrarVenta(vendedora, token, ventaSimple(skuId, n, (49.9 * n).toFixed(2)), null);
  }
}

describe("liberación del expediente (IM-P6)", () => {
  it("IM-37 creado por compras, S/ 7,520.00: operaciones no libera; gerente y admin sí", async () => {
    const e = await expedienteBase();
    const plan = await enviarImportacionALiberacion(compras, e.id, { tipoCambio: "3.760" }, null);
    expect(plan).toEqual({ montoSoles: "7520.00", tramo: "gerencia", nivelesRequeridos: 2 });
    expect(await codigoDe(liberarImportacion(operaciones, e.id, null))).toBe("TRAMO_DE_GERENCIA");
    expect(await liberarImportacion(gerente, e.id, null)).toEqual({ nivel: 1, completa: false });
    expect(await liberarImportacion(admin, e.id, null)).toEqual({ nivel: 2, completa: true });
    expect((await obtenerImportacion(admin, e.id)).estado).toBe("emitida");
  });

  it("IM-43 creado por operaciones: gerente y luego admin; el mismo gerente no da la segunda", async () => {
    const e = await expedienteBase(operaciones);
    await enviarImportacionALiberacion(operaciones, e.id, { tipoCambio: "3.760" }, null);
    await liberarImportacion(gerente, e.id, null);
    expect(await codigoDe(liberarImportacion(gerente, e.id, null))).toBe("YA_LIBERO");
    await liberarImportacion(admin, e.id, null);
    const exp = await obtenerImportacion(admin, e.id);
    expect(exp.estado).toBe("emitida");
    expect(exp.liberaciones).toHaveLength(2);
  });

  it("IM-44 creado por el admin: una liberación, solo del gerente", async () => {
    const e = await expedienteBase(admin);
    const plan = await enviarImportacionALiberacion(admin, e.id, { tipoCambio: "3.760" }, null);
    expect(plan.nivelesRequeridos).toBe(1);
    expect(await codigoDe(liberarImportacion(admin, e.id, null))).toBe("NO_AUTORIZADO");
    expect(await liberarImportacion(gerente, e.id, null)).toEqual({ nivel: 1, completa: true });
  });

  it("IM-46 dos gerentes distintos bastan", async () => {
    const e = await expedienteBase();
    await enviarImportacionALiberacion(compras, e.id, { tipoCambio: "3.760" }, null);
    await liberarImportacion(gerente, e.id, null);
    expect(await liberarImportacion(gerente2, e.id, null)).toEqual({ nivel: 2, completa: true });
  });
});

describe("recepción con costo provisional", () => {
  it("IM-17 sin DUA no se recibe", async () => {
    const e = await emitido();
    expect(await codigoDe(recibir(e, [{ skuId: e.a, cantidad: 10 }]))).toBe("SIN_DUA");
  });

  it("IM-18, IM-19 e IM-20: entra al provisional, en partes y sin lo de más", async () => {
    const e = await emitido();
    await gastosAlRecibir(e);

    const primera = await recibir(e, [{ skuId: e.a, cantidad: 120 }]);
    expect(primera.estadoImportacion).toBe("recibida_parcial");
    const [l1] = await db()
      .select({ costo: recepcionLinea.costoUnitario, base: recepcionLinea.baseImponible })
      .from(recepcionLinea)
      .where(eq(recepcionLinea.recepcionId, primera.id));
    expect(l1).toEqual({ costo: "20.239000", base: "2428.68" });

    const segunda = await recibir(e, [
      { skuId: e.a, cantidad: 90 },
      { skuId: e.b, cantidad: 100 },
      { skuId: e.c, cantidad: 300 },
    ]);
    expect(segunda.estadoImportacion).toBe("recibida");
    expect(segunda.excedentes).toEqual([{ skuId: e.a, cantidad: 10 }]);
    expect(await saldo(e.a)).toEqual({ cantidad: 200, costoPromedio: "20.239000" });
    // Lo que entró de A al kardex: 2,428.68 + 1,619.12 = 4,047.80 (IM-18).
    const [ingresado] = await db()
      .select({ total: sql<string>`sum(${movimientoKardex.costoTotal})::text` })
      .from(movimientoKardex)
      .where(and(eq(movimientoKardex.skuId, e.a), eq(movimientoKardex.tipo, "ingreso_compra")));
    expect(ingresado?.total).toBe("4047.80");
  });

  it("IM-39 la encargada recibe a ciegas: sin cantidades, FOB ni costos", async () => {
    const e = await emitido();
    await conDua(e);
    const vista = await obtenerImportacionParaRecibir(encargadaTda2, e.id);
    expect(vista.productos).toHaveLength(3);
    const SIN_PEDIDO_NI_COSTOS = /cantidad|fob|valor|costo|total|precio/i;
    for (const p of vista.productos) {
      expect(Object.keys(p).some((k) => SIN_PEDIDO_NI_COSTOS.test(k))).toBe(false);
    }
    const r = await recibirImportacion(
      encargadaTda2,
      { importacionId: e.id, lecturas: [{ skuId: e.a, cantidad: 5 }] },
      null,
    );
    expect(Object.keys(r).some((k) => /costo|valor|total|precio/i.test(k))).toBe(false);
    // `compras` no recibe.
    expect(
      await codigoDe(
        recibirImportacion(
          compras,
          { importacionId: e.id, lecturas: [{ skuId: e.a, cantidad: 1 }] },
          null,
        ),
      ),
    ).toBe("NO_AUTORIZADO");
  });
});

describe("liquidación con ventas intercaladas (ejemplo base)", () => {
  let e: Ejemplo;
  let estimado: string;

  beforeAll(async () => {
    e = await emitido();
    estimado = await gastosAlRecibir(e);
    await recibir(e, [
      { skuId: e.a, cantidad: 200 },
      { skuId: e.b, cantidad: 100 },
      { skuId: e.c, cantidad: 300 },
    ]);
    await vender(e.a, 80);
  });

  it("IM-33 con el agente aún estimado no se liquida", async () => {
    expect(await codigoDe(liquidarImportacion(gerente, e.id, null))).toBe(
      "GASTO_ESTIMADO_PENDIENTE",
    );
  });

  it("IM-36 quien no tiene el permiso o creó el expediente no liquida", async () => {
    expect(await codigoDe(liquidarImportacion(compras, e.id, null))).toBe("NO_AUTORIZADO");
    const delAdmin = await expedienteBase(admin);
    expect(await codigoDe(liquidarImportacion(admin, delAdmin.id, null))).toBe(
      "LIQUIDA_OTRA_PERSONA",
    );
  });

  it("IM-22, IM-31 e IM-13: ajuste al stock, al costo de ventas y el kardex cuadra", async () => {
    await gastosReales(e, estimado);
    const propuesta = await verLiquidacionPropuesta(gerente, e.id);
    const a = propuesta.lineas.find((l) => l.skuId === e.a);
    expect(a).toMatchObject({
      costoIngresado: "4047.80",
      costoFinal: "4299.80",
      costoUnitarioFinal: "21.499000",
      diferencia: "252.00",
      unidadesAplicadas: 120,
      parteStock: "151.20",
      parteCostoVentas: "100.80",
    });

    const liquidacion = await liquidarImportacion(gerente, e.id, null);
    const porSku = new Map(liquidacion.lineas.map((l) => [l.skuId, l]));
    expect(porSku.get(e.b)).toMatchObject({
      costoFinal: "4774.78",
      costoUnitarioFinal: "47.747800",
    });
    expect(porSku.get(e.c)).toMatchObject({
      costoFinal: "1724.92",
      costoUnitarioFinal: "5.749733",
    });

    // A: 120 en stock al promedio final; las 80 ventas conservan su costo.
    expect(await saldo(e.a)).toEqual({ cantidad: 120, costoPromedio: "21.499000" });
    const ventas = await db()
      .select({ costo: ventaLinea.costoUnitario })
      .from(ventaLinea)
      .where(eq(ventaLinea.skuId, e.a));
    expect(ventas.length).toBeGreaterThan(0);
    expect(new Set(ventas.map((v) => v.costo))).toEqual(new Set(["20.239000"]));

    // IM-31: un `ajuste_costo` con cantidad 0, el saldo igual y existencia = último saldo.
    const [ultimo] = await db()
      .select()
      .from(movimientoKardex)
      .where(and(eq(movimientoKardex.skuId, e.a), eq(movimientoKardex.almacenId, almacenTda2)))
      .orderBy(desc(movimientoKardex.id))
      .limit(1);
    expect(ultimo).toMatchObject({
      tipo: "ajuste_costo",
      cantidad: 0,
      costoTotal: "151.20",
      saldoCantidad: 120,
      saldoCostoPromedio: "21.499000",
    });
    const salidas = await db()
      .select({ costo: movimientoKardex.costoUnitario })
      .from(movimientoKardex)
      .where(and(eq(movimientoKardex.skuId, e.a), eq(movimientoKardex.tipo, "salida_venta")));
    expect(new Set(salidas.map((s) => s.costo))).toEqual(new Set(["20.239000"]));

    // El contador no ve la liquidación (IM-38).
    expect(await codigoDe(obtenerLiquidacionImportacion(contador, e.id))).toBe("NO_AUTORIZADO");
    const liq = await obtenerLiquidacionImportacion(gerente, e.id);
    expect(liq).toHaveLength(3);
  });

  it("IM-32 Margen real del mes suma la parte al costo de ventas de A", async () => {
    const hoy = diaEnLima(new Date());
    const r = await reporteMargen(admin, {
      desde: hoy,
      hasta: hoy,
      localId: tienda2,
      agrupar: "producto",
    });
    expect(r.total.ajusteImportacion).not.toBe("0.00");
    const a = (await obtenerImportacion(admin, e.id)).lineas.find((l) => l.skuId === e.a);
    const fila = r.filas.find((f) => f.nombre === a?.producto);
    expect(fila?.ajusteImportacion).toBe("100.80");
  });

  it("IM-35 liquidado: ni gastos nuevos ni otra liquidación", async () => {
    expect(await codigoDe(registrarGasto(compras, e.id, gastoSoles("estiba", "50.00"), null))).toBe(
      "EXPEDIENTE_LIQUIDADO",
    );
    expect(await codigoDe(liquidarImportacion(admin, e.id, null))).toBe("EXPEDIENTE_LIQUIDADO");
  });

  it("IM-38 el contador ve la DUA y los gastos con su IGV, sin costos por SKU", async () => {
    const vista = await obtenerImportacion(contador, e.id);
    expect(vista.dua?.igv).toBe("1539.12");
    expect(vista.gastos.some((g) => g.igv === "90.00")).toBe(true);
    expect(vista.costos).toBeNull();
    expect(await codigoDe(verLiquidacionPropuesta(contador, e.id))).toBe("NO_AUTORIZADO");
  });

  it("la lectura de Análisis → Importaciones trae el expediente con su factor", async () => {
    const r = await reporteImportaciones(gerente);
    const fila = r.liquidados.find((l) => l.id === e.id);
    const a = fila?.skus.find((s) => s.skuId === e.a);
    // IM-40: 4,299.80 ÷ 3,000.00.
    expect(a).toMatchObject({ factor: "1.43", gastosSobreFob: "43.3" });
    expect(a?.margenLista).toMatchObject({ precioSinIgv: "42.29", margen: "20.79" });
    expect(await codigoDe(reporteImportaciones(contador))).toBe("NO_AUTORIZADO");
  });

  it("la base no deja editar la liquidación ni sus ajustes", async () => {
    const [linea] = await db()
      .select({ id: importacionLiquidacionLinea.id })
      .from(importacionLiquidacionLinea)
      .where(eq(importacionLiquidacionLinea.importacionId, e.id))
      .limit(1);
    await expect(
      db()
        .update(importacionLiquidacionLinea)
        .set({ parteStock: "0.00" })
        .where(eq(importacionLiquidacionLinea.id, linea?.id ?? "")),
    ).rejects.toThrow();
    const [ajuste] = await db()
      .select({ id: importacionAjuste.id })
      .from(importacionAjuste)
      .limit(1);
    await expect(
      db()
        .delete(importacionAjuste)
        .where(eq(importacionAjuste.id, ajuste?.id ?? "")),
    ).rejects.toThrow();
  });
});

describe("casos de cierre", () => {
  /** Expediente en soles de 1 o 2 SKU, sin gastos, liberado por operaciones (tramo de compras). */
  async function chico(
    lineas: { cantidad: number; fob: string }[],
  ): Promise<{ id: string; skus: string[] }> {
    const skus: string[] = [];
    while (skus.length < lineas.length) skus.push(await skuNuevo());
    const { id } = await crearImportacion(
      compras,
      {
        proveedorId,
        moneda: "PEN",
        almacenDestinoId: almacenTda2,
        fechaPedido: "2026-11-01",
        observacion: "",
        lineas: lineas.map((l, i) => ({
          skuId: skus[i] ?? "",
          cantidad: l.cantidad,
          fob: { tipo: "unitario" as const, monto: l.fob },
        })),
      },
      null,
    );
    await enviarImportacionALiberacion(compras, id, { tipoCambio: null }, null);
    await liberarImportacion(operaciones, id, null);
    await registrarDua(
      operaciones,
      id,
      {
        numero: "118-2026-10-000001",
        fechaNumeracion: "2026-12-01",
        tipoCambio: "3.750",
        tasaDespacho: "0.00",
        igv: "0.00",
        ipm: "0.00",
        percepcion: "0.00",
        series: [{ numero: 1, adValorem: "0.00", skuIds: [] }],
      },
      null,
    );
    return { id, skus };
  }

  it("IM-27 todo vendido antes de liquidar: ningún ajuste, todo al costo de ventas", async () => {
    const { id, skus } = await chico([{ cantidad: 10, fob: "10.00" }]);
    const [x = ""] = skus;
    await recibirImportacion(
      operaciones,
      { importacionId: id, lecturas: [{ skuId: x, cantidad: 10 }] },
      null,
    );
    await vender(x, 10);
    await registrarGasto(
      compras,
      id,
      gastoSoles("estiba", "20.00", { comprobante: "ninguno", numeroComprobante: null, igv: "0" }),
      null,
    );
    const r = await liquidarImportacion(admin, id, null);
    expect(r.lineas[0]).toMatchObject({
      costoIngresado: "100.00",
      costoFinal: "120.00",
      parteStock: "0.00",
      parteCostoVentas: "20.00",
      ajustes: [],
    });
    const ajustes = await db()
      .select({ id: movimientoKardex.id })
      .from(movimientoKardex)
      .where(and(eq(movimientoKardex.skuId, x), eq(movimientoKardex.tipo, "ajuste_costo")));
    expect(ajustes).toHaveLength(0);
  });

  it("IM-34 e IM-45 lo que no llegó: se cierra lo pendiente y su FOB va a lo recibido", async () => {
    const { id, skus } = await chico([
      { cantidad: 10, fob: "10.00" },
      { cantidad: 5, fob: "20.00" },
    ]);
    const [x = "", y = ""] = skus;
    await recibirImportacion(
      operaciones,
      { importacionId: id, lecturas: [{ skuId: x, cantidad: 8 }] },
      null,
    );
    expect(await codigoDe(liquidarImportacion(admin, id, null))).toBe("EXPEDIENTE_NO_RECIBIDO");
    await cerrarPendienteImportacion(compras, id, null);
    const r = await liquidarImportacion(admin, id, null);
    // X: 100.00 pagado (8 de 10 llegaron) + 100.00 de Y, que no llegó (IM-45) = 200.00 ÷ 8.
    expect(r.lineas).toHaveLength(1);
    expect(r.lineas[0]).toMatchObject({
      skuId: x,
      costoIngresado: "80.00",
      costoFinal: "200.00",
      costoUnitarioFinal: "25.000000",
      parteStock: "120.00",
    });
    expect(await saldo(x)).toEqual({ cantidad: 8, costoPromedio: "25.000000" });
    expect(await saldo(y)).toBeUndefined();
  });

  it("un gasto mal digitado se anula; el estimado se reemplaza una sola vez", async () => {
    const { id } = await chico([{ cantidad: 10, fob: "10.00" }]);
    const est = await registrarGasto(
      compras,
      id,
      gastoSoles("almacen", "50.00", { estimado: true, numeroComprobante: null }),
      null,
    );
    const real = await registrarGasto(
      compras,
      id,
      gastoSoles("almacen", "45.00", { reemplazaA: est.id }),
      null,
    );
    expect(
      await codigoDe(
        registrarGasto(compras, id, gastoSoles("almacen", "40.00", { reemplazaA: est.id }), null),
      ),
    ).toBe("YA_REEMPLAZADO");
    expect(await codigoDe(anularGasto(compras, est.id, "duplicado", null))).toBe(
      "GASTO_REEMPLAZADO",
    );
    await anularGasto(compras, real.id, "monto errado", null);
    await registrarGasto(compras, id, gastoSoles("almacen", "40.00", { reemplazaA: est.id }), null);
  });

  it("dos liquidaciones a la vez del mismo expediente: gana una", async () => {
    const { id, skus } = await chico([{ cantidad: 10, fob: "10.00" }]);
    const [x = ""] = skus;
    await recibirImportacion(
      operaciones,
      { importacionId: id, lecturas: [{ skuId: x, cantidad: 10 }] },
      null,
    );
    await registrarGasto(
      compras,
      id,
      gastoSoles("estiba", "10.00", { comprobante: "ninguno", numeroComprobante: null, igv: "0" }),
      null,
    );
    const resultados = await Promise.allSettled([
      liquidarImportacion(admin, id, null),
      liquidarImportacion(gerente, id, null),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const fallida = resultados.find((r) => r.status === "rejected");
    expect((fallida?.reason as { codigo?: string } | undefined)?.codigo).toBe(
      "EXPEDIENTE_LIQUIDADO",
    );
    const lineas = await db()
      .select({ id: importacionLiquidacionLinea.id })
      .from(importacionLiquidacionLinea)
      .where(eq(importacionLiquidacionLinea.importacionId, id));
    expect(lineas).toHaveLength(1);
    // Un solo ajuste de +10.00: promedio 10.000000 → 11.000000.
    expect(await saldo(x)).toEqual({ cantidad: 10, costoPromedio: "11.000000" });
  });
});
