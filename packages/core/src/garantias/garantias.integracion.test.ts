// Garantía y número de serie contra PostgreSQL (docs/modulos/garantias.md, secciones 4 a 9 y 11;
// entrega 10.5c). Usa la tienda TDA2 con usuarios propios (it.gar.*). Se corre con
// `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  almacen,
  existencia,
  garantiaCaso,
  garantiaEvento,
  garantiaUnidad,
  movimientoKardex,
  numeroSerie,
  sku,
  ventaLinea,
} from "@aspire/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { analisisGarantias } from "../analisis/servicio-garantias";
import {
  costoDeCaso,
  fijarPlazosProducto,
  liquidarUnidad,
  liquidarUnidadDevuelta,
  unidadesOlvidadas,
} from "../garantias";
import { aprobarAjuste, crearAjusteEn } from "../inventario/servicio-ajustes";
import { actorDemo, codigoDe } from "../pruebas/integracion";
import { cajaLista, prepararPos, skuConStock, ventaSimple } from "../pruebas/pos";
import { activarSerie, descuadresDeSeries } from "../series/servicio-activacion";
import { registrarDevolucion } from "../ventas/servicio-devolucion";
import { registrarVenta } from "../ventas/servicio-venta";
import { almacenGarantia } from "./almacen";
import {
  anularCaso,
  cerrarCaso,
  cerrarCasoConNotaCredito,
  consultarGarantia,
  enviarCaso,
  recibirCaso,
  responderCaso,
  verCaso,
} from "./servicio-casos";
import {
  bandejaGarantias,
  detalleCasoGarantia,
  plazosGarantiaMarcas,
  plazosGarantiaProducto,
  unidadesEnAlmacenGarantia,
} from "./servicio-lecturas";

const db = () => obtenerDb();

let admin: ActorConDatos;
let encargada1: ActorConDatos;
let vendedora: ActorConDatos;
let operaciones: ActorConDatos;
let compras: ActorConDatos;
let tienda2: string;
let almacenTda2: string;

beforeAll(async () => {
  const ctx = await prepararPos("it.gar");
  ({ admin, encargada1, vendedora, tienda2, almacenTda2 } = ctx);
  operaciones = await actorDemo("demo.operaciones");
  compras = await actorDemo("demo.compras");
});

afterAll(async () => {
  await cerrarDb();
});

const nuevaSerie = () => `SN-${randomBytes(5).toString("hex").toUpperCase()}`;

async function productoDe(skuId: string): Promise<string> {
  const [f] = await db().select({ p: sku.productoId }).from(sku).where(eq(sku.id, skuId));
  return f?.p ?? "";
}

/** SKU con serie y 12 meses de garantía, con `series` en TDA2 a costo S/ 100 (inventario inicial). */
async function skuConSerie(series: readonly string[], meses: number | null = 12): Promise<string> {
  const skuId = await skuConStock({ precio: "236.00", stock: 0, costo: "100.000000" });
  const productoId = await productoDe(skuId);
  await activarSerie(admin, { productoId, series: [] }, null);
  if (meses !== null) {
    await fijarPlazosProducto(
      admin,
      productoId,
      { garantiaMeses: meses, garantiaProveedorMeses: null },
      null,
    );
  }
  if (series.length > 0) {
    const { id } = await db().transaction((tx) =>
      crearAjusteEn(tx, {
        actorId: operaciones.id,
        almacenId: almacenTda2,
        motivo: "inventario_inicial",
        observacion: "Series de prueba",
        lineas: [
          {
            skuId,
            cantidadContada: series.length,
            costoUnitario: "100.000000",
            series: series.map((serie) => ({ serie, sentido: "entra" as const })),
          },
        ],
        ip: null,
      }),
    );
    await aprobarAjuste(admin, id, null);
  }
  return skuId;
}

async function serieDe(productoId: string, serie: string) {
  const [f] = await db()
    .select()
    .from(numeroSerie)
    .where(and(eq(numeroSerie.productoId, productoId), eq(numeroSerie.serie, serie)));
  return f;
}

async function saldo(almacenId: string, skuId: string): Promise<number> {
  const [f] = await db()
    .select({ cantidad: existencia.cantidad })
    .from(existencia)
    .where(and(eq(existencia.almacenId, almacenId), eq(existencia.skuId, skuId)));
  return f?.cantidad ?? 0;
}

/** La existencia es la suma del kardex (regla de oro 3), por SKU y almacén. */
async function cuadraConKardex(skuId: string): Promise<boolean> {
  const filas = await db().execute<{ diferencia: number }>(sql`
    SELECT e.cantidad - coalesce((
      SELECT sum(m.cantidad) FROM erp.movimiento_kardex m
      WHERE m.almacen_id = e.almacen_id AND m.sku_id = e.sku_id
    ), 0) AS diferencia
    FROM erp.existencia e WHERE e.sku_id = ${skuId}
  `);
  return filas.every((f) => Number(f.diferencia) === 0);
}

async function venderSerie(skuId: string, serie: string) {
  const { token } = await cajaLista();
  const venta = await registrarVenta(
    vendedora,
    token,
    {
      ...ventaSimple(skuId, 1, "236.00"),
      lineas: [{ skuId, cantidad: 1, series: [serie] }],
    },
    null,
  );
  const [linea] = await db()
    .select({ id: ventaLinea.id })
    .from(ventaLinea)
    .where(eq(ventaLinea.ventaId, venta.ventaId));
  return { token, venta, ventaLineaId: linea?.id ?? "" };
}

const recibir = (ventaLineaId: string, serie: string, extra: object = {}) =>
  recibirCaso(
    vendedora,
    {
      localId: tienda2,
      ventaLineaId,
      serie,
      cantidad: 1,
      telefono: "987654321",
      contactoNombre: "Cliente de prueba",
      consentimientoContacto: true,
      falla: "No enciende",
      accesorios: "Caja y cargador",
      ...extra,
    },
    null,
  );

describe("series en la venta (4.2 y 4.7)", () => {
  it("la venta exige la serie y la deja vendida en su línea", async () => {
    const a = nuevaSerie();
    const skuId = await skuConSerie([a, nuevaSerie()]);
    const { token } = await cajaLista();
    expect(
      await codigoDe(registrarVenta(vendedora, token, ventaSimple(skuId, 1, "236.00"), null)),
    ).toBe("SERIES_INCOMPLETAS");
    const { ventaLineaId } = await venderSerie(skuId, a);
    const s = await serieDe(await productoDe(skuId), a);
    expect(s?.estado).toBe("vendida");
    expect(s?.ventaLineaId).toBe(ventaLineaId);
    expect(await cuadraConKardex(skuId)).toBe(true);
    expect(await descuadresDeSeries(db(), await productoDe(skuId))).toEqual([]);
  });

  it("dos cajas venden la misma serie a la vez: gana una", async () => {
    const a = nuevaSerie();
    const skuId = await skuConSerie([a, nuevaSerie()]);
    const [c1, c2] = [await cajaLista(), await cajaLista()];
    const vender = (token: string) =>
      registrarVenta(
        vendedora,
        token,
        { ...ventaSimple(skuId, 1, "236.00"), lineas: [{ skuId, cantidad: 1, series: [a] }] },
        null,
      );
    const r = await Promise.allSettled([vender(c1.token), vender(c2.token)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const fallo = r.find((x) => x.status === "rejected");
    expect((fallo?.reason as { codigo?: string }).codigo).toBe("SERIE_NO_DISPONIBLE");
    expect(await saldo(almacenTda2, skuId)).toBe(1);
    expect(await descuadresDeSeries(db(), await productoDe(skuId))).toEqual([]);
  });
});

describe("caso de garantía (6.2 y 11)", () => {
  it("recibe, consulta, no abre dos casos por unidad y oculta el cliente a operaciones", async () => {
    const a = nuevaSerie();
    const skuId = await skuConSerie([a]);
    const { ventaLineaId } = await venderSerie(skuId, a);

    const [consulta] = await consultarGarantia(vendedora, { serie: a.toLowerCase() });
    expect(consulta?.vigente).toBe(true);
    expect(consulta?.serie).toBe(a);

    // Venta sin cliente (VARIOS): pide nombre y consentimiento.
    expect(
      await codigoDe(
        recibir(ventaLineaId, a, { contactoNombre: undefined, consentimientoContacto: false }),
      ),
    ).toBe("CONTACTO_REQUERIDO");
    const caso = await recibir(ventaLineaId, a);
    expect(caso.numero).toMatch(/^GR-\d{6}$/);
    expect(caso.porExcepcion).toBe(false);
    expect(await codigoDe(recibir(ventaLineaId, a))).toBe("CASO_YA_ABIERTO");

    // 11.3: operaciones y compras ven el caso sin nombre ni teléfono; la encargada, con ellos.
    const visto = await verCaso(operaciones, caso.id);
    expect(visto.clienteNombre).toBeNull();
    expect(visto.contactoTelefono).toBe("");
    expect((await verCaso(compras, caso.id)).clienteNombre).toBeNull();
    expect((await verCaso(encargada1, caso.id)).clienteNombre).toBe("Cliente de prueba");
    const bandeja = await bandejaGarantias(operaciones, { localId: tienda2 });
    expect(bandeja.find((c) => c.id === caso.id)?.clienteTelefono).toBeNull();

    // La vendedora recibe pero no resuelve (GS-40).
    expect(await codigoDe(cerrarCaso(vendedora, caso.id, { resolucion: "reparado" }, null))).toBe(
      "NO_AUTORIZADO",
    );
    // Enviar, responder y cerrar «reparado»: no mueve stock y la serie sigue vendida.
    const proveedorId = await proveedorDePrueba();
    await enviarCaso(operaciones, caso.id, { proveedorId, referencia: "GUIA-1" }, null);
    await responderCaso(
      operaciones,
      caso.id,
      { respuesta: "reparado", reparacion: { monto: "30.00", paga: "empresa" } },
      null,
    );
    await cerrarCaso(encargada1, caso.id, { resolucion: "reparado" }, null);
    expect((await serieDe(await productoDe(skuId), a))?.estado).toBe("vendida");
    expect((await costoDeCaso(admin, caso.id)).costoTotal).toBe("30.00");
    const eventos = await db()
      .select({ accion: garantiaEvento.accion })
      .from(garantiaEvento)
      .where(eq(garantiaEvento.casoId, caso.id));
    expect(eventos.map((e) => e.accion)).toEqual(["recibir", "enviar", "responder", "cerrar"]);
    // Un caso cerrado no se edita (trigger de la 0058).
    expect(
      await codigoDe(
        db().update(garantiaCaso).set({ falla: "Otra" }).where(eq(garantiaCaso.id, caso.id)),
      ),
    ).not.toBeUndefined();
  });

  it("GS-P10: sin garantía solo por excepción del admin, con motivo", async () => {
    const a = nuevaSerie();
    const skuId = await skuConSerie([a], null);
    const { ventaLineaId } = await venderSerie(skuId, a);
    expect(await codigoDe(recibir(ventaLineaId, a))).toBe("GARANTIA_NO_APLICA");
    expect(
      await codigoDe(recibir(ventaLineaId, a, { excepcion: { motivo: "Cliente frecuente" } })),
    ).toBe("NO_AUTORIZADO");
    const caso = await recibirCaso(
      admin,
      {
        localId: tienda2,
        ventaLineaId,
        serie: a,
        cantidad: 1,
        telefono: "987654321",
        contactoNombre: "Cliente",
        consentimientoContacto: true,
        falla: "Pantalla rota",
        accesorios: "",
        excepcion: { motivo: "Cliente frecuente" },
      },
      null,
    );
    expect(caso.porExcepcion).toBe(true);
    // Anula quien lo creó (o el admin), solo en recibido y con motivo.
    expect(await codigoDe(anularCaso(admin, caso.id, " ", null))).toBe("MOTIVO_REQUERIDO");
    await anularCaso(admin, caso.id, "Error de registro", null);
  });
});

async function proveedorDePrueba(): Promise<string> {
  const [p] = await db().execute<{ id: string }>(
    sql`SELECT id FROM erp.proveedor WHERE activo LIMIT 1`,
  );
  if (!p) throw new Error("Falta un proveedor: corre pnpm db:seed:demo.");
  return p.id;
}

describe("resoluciones con stock (6.3 y 6.4)", () => {
  it("cambio por la misma unidad: sale la buena, entra la fallada a garantía (GS-P6, GS-P8)", async () => {
    const [a, b] = [nuevaSerie(), nuevaSerie()];
    const skuId = await skuConSerie([a, b]);
    const productoId = await productoDe(skuId);
    const { ventaLineaId } = await venderSerie(skuId, a);
    const caso = await recibir(ventaLineaId, a);
    const garantia = await db().transaction((tx) => almacenGarantia(tx, tienda2, admin.id));

    await cerrarCaso(
      encargada1,
      caso.id,
      { resolucion: "cambio_misma_unidad", seriesNuevas: [b] },
      null,
    );
    expect(await saldo(almacenTda2, skuId)).toBe(0);
    expect(await saldo(garantia, skuId)).toBe(1);
    expect((await serieDe(productoId, a))?.estado).toBe("en_garantia");
    const nueva = await serieDe(productoId, b);
    expect(nueva?.estado).toBe("vendida");
    expect(nueva?.ventaLineaId).toBe(ventaLineaId);
    // La fallada entra al costo de la venta; el movimiento lleva el caso.
    const [ingreso] = await db()
      .select()
      .from(movimientoKardex)
      .where(
        and(
          eq(movimientoKardex.garantiaCasoId, caso.id),
          eq(movimientoKardex.tipo, "ingreso_garantia"),
        ),
      );
    expect(ingreso?.costoUnitario).toBe("100.000000");
    // GS-P8: la unidad nueva conserva el vencimiento de la original.
    const [consulta] = await consultarGarantia(vendedora, { serie: b });
    expect(consulta?.vence).toBe(caso.vence);
    expect(await cuadraConKardex(skuId)).toBe(true);
    expect(await descuadresDeSeries(db(), productoId)).toEqual([]);

    // El proveedor repone (6.4): sale la fallada y entra la buena al mismo costo; costo cero.
    const c = nuevaSerie();
    const r = await liquidarUnidad(
      operaciones,
      caso.id,
      {
        destino: "repuesta",
        almacenId: almacenTda2,
        series: [c],
        proveedorId: await proveedorDePrueba(),
      },
      null,
    );
    expect(r.numeroSerieRepuestaId).not.toBeNull();
    expect(await saldo(garantia, skuId)).toBe(0);
    expect(await saldo(almacenTda2, skuId)).toBe(1);
    expect((await serieDe(productoId, a))?.estado).toBe("devuelta_proveedor");
    expect((await serieDe(productoId, c))?.origen).toBe("reposicion_proveedor");
    expect((await costoDeCaso(admin, caso.id)).costoTotal).toBe("0.00");
    expect(await descuadresDeSeries(db(), productoId)).toEqual([]);
  });

  it("nota de crédito por la devolución del POS: reingresa a garantía y cierra el caso", async () => {
    const a = nuevaSerie();
    const skuId = await skuConSerie([a]);
    const productoId = await productoDe(skuId);
    const { token, ventaLineaId } = await venderSerie(skuId, a);
    const caso = await recibir(ventaLineaId, a);
    const garantia = await db().transaction((tx) => almacenGarantia(tx, tienda2, admin.id));

    const nota = await cerrarCasoConNotaCredito(
      encargada1,
      token,
      caso.id,
      {
        resolucion: "nota_credito",
        condicionesConfirmadas: true,
        reembolso: { medio: "efectivo" },
      },
      null,
    );
    expect(nota.total).toBe("236.00");
    const [cerrado] = await db().select().from(garantiaCaso).where(eq(garantiaCaso.id, caso.id));
    expect(cerrado?.estado).toBe("cerrado");
    expect(cerrado?.devolucionId).toBe(nota.devolucionId);
    expect(cerrado?.unidadDestino).toBe("en_garantia");
    expect(await saldo(garantia, skuId)).toBe(1);
    expect((await serieDe(productoId, a))?.estado).toBe("en_garantia");

    // El proveedor da una nota menor al costo (S/ 100): la diferencia es costo (sección 7).
    await liquidarUnidad(
      operaciones,
      caso.id,
      { destino: "nota_credito_proveedor", numero: "NC-77", monto: "60.00" },
      null,
    );
    expect(await saldo(garantia, skuId)).toBe(0);
    expect((await costoDeCaso(admin, caso.id)).costoUnidades).toBe("40.00");
    expect(await codigoDe(liquidarUnidad(operaciones, caso.id, { destino: "danado" }, null))).toBe(
      "UNIDAD_NO_EN_GARANTIA",
    );
    expect(await cuadraConKardex(skuId)).toBe(true);
    expect(await descuadresDeSeries(db(), productoId)).toEqual([]);
  });

  it("GS-42: la unidad de una devolución por falla del POS se liquida como la de un caso", async () => {
    const a = nuevaSerie();
    const skuId = await skuConSerie([a]);
    const productoId = await productoDe(skuId);
    const { token, venta, ventaLineaId } = await venderSerie(skuId, a);
    const garantia = await db().transaction((tx) => almacenGarantia(tx, tienda2, admin.id));

    // «Va a garantía con el proveedor» en la devolución del POS, sin caso (6.1).
    const devolucion = await registrarDevolucion(
      encargada1,
      token,
      {
        ventaId: venta.ventaId,
        lineas: [{ ventaLineaId, cantidad: 1, series: [a] }],
        motivo: "falla",
        condicionesConfirmadas: true,
        aGarantia: true,
        reembolso: { medio: "efectivo" },
      },
      null,
    );
    expect(devolucion.total).toBe("236.00");
    expect(await saldo(garantia, skuId)).toBe(1);
    expect((await serieDe(productoId, a))?.estado).toBe("en_garantia");
    const [unidad] = await db()
      .select()
      .from(garantiaUnidad)
      .where(eq(garantiaUnidad.ventaLineaId, ventaLineaId));
    if (!unidad) throw new Error("La devolución no registró la unidad en garantía.");
    expect(unidad.unidadDestino).toBe("en_garantia");
    expect(unidad.costoUnitario).toBe("100.000000");
    // Sin caso: no hay un caso falso de esa venta.
    expect(
      await db().select().from(garantiaCaso).where(eq(garantiaCaso.ventaLineaId, ventaLineaId)),
    ).toEqual([]);

    // Sale en el aviso de 60 días (GS-P11) para operaciones.
    const en61 = new Date(unidad.unidadEnGarantiaDesde.getTime() + 61 * 86_400_000);
    const olvidadas = await unidadesOlvidadas(operaciones, en61);
    expect(olvidadas.some((o) => o.origen === "devolucion" && o.id === unidad.id)).toBe(true);
    const en59 = new Date(unidad.unidadEnGarantiaDesde.getTime() + 59 * 86_400_000);
    expect((await unidadesOlvidadas(operaciones, en59)).some((o) => o.id === unidad.id)).toBe(
      false,
    );

    // Cuenta en la tasa de fallas de su modelo y en el costo (sección 9).
    const dia = (dias: number) =>
      new Date(Date.now() + dias * 86_400_000).toISOString().slice(0, 10);
    const analisis = await analisisGarantias(admin, { desde: dia(-1), hasta: dia(1) });
    expect(analisis.porModelo.find((f) => f.clave === productoId)?.procedentes).toBe(1);

    // La vendedora no gestiona con el proveedor; operaciones sí (garantias.gestionar).
    expect(
      await codigoDe(
        liquidarUnidadDevuelta(
          vendedora,
          unidad.id,
          { destino: "nota_credito_proveedor", numero: "NC-1", monto: "1.00" },
          null,
        ),
      ),
    ).toBe("NO_AUTORIZADO");

    // El proveedor repone: sale la fallada y entra la buena al mismo costo, con serie nueva.
    const b = nuevaSerie();
    const r = await liquidarUnidadDevuelta(
      operaciones,
      unidad.id,
      {
        destino: "repuesta",
        almacenId: almacenTda2,
        series: [b],
        proveedorId: await proveedorDePrueba(),
      },
      null,
    );
    expect(r.numeroSerieRepuestaId).not.toBeNull();
    expect(await saldo(garantia, skuId)).toBe(0);
    expect(await saldo(almacenTda2, skuId)).toBe(1);
    expect((await serieDe(productoId, a))?.estado).toBe("devuelta_proveedor");
    expect((await serieDe(productoId, b))?.origen).toBe("reposicion_proveedor");
    const [ingreso] = await db()
      .select()
      .from(movimientoKardex)
      .where(
        and(
          eq(movimientoKardex.garantiaUnidadId, unidad.id),
          eq(movimientoKardex.tipo, "ingreso_garantia_proveedor"),
        ),
      );
    expect(ingreso?.costoUnitario).toBe("100.000000");
    const [liquidada] = await db()
      .select()
      .from(garantiaUnidad)
      .where(eq(garantiaUnidad.id, unidad.id));
    expect(liquidada?.unidadDestino).toBe("repuesta");
    expect(liquidada?.liquidadaPor).toBe(operaciones.id);
    expect(
      await codigoDe(liquidarUnidadDevuelta(operaciones, unidad.id, { destino: "danado" }, null)),
    ).toBe("UNIDAD_NO_EN_GARANTIA");
    expect((await unidadesOlvidadas(operaciones, en61)).some((o) => o.id === unidad.id)).toBe(
      false,
    );
    expect(await cuadraConKardex(skuId)).toBe(true);
    expect(await descuadresDeSeries(db(), productoId)).toEqual([]);
  });

  it("el almacén de garantía no se vende ni se transfiere: no es de tipo normal", async () => {
    const garantia = await db().transaction((tx) => almacenGarantia(tx, tienda2, admin.id));
    const [a] = await db().select().from(almacen).where(eq(almacen.id, garantia));
    expect(a?.tipo).toBe("garantia");
  });
});

describe("lecturas de las pantallas (10.5d)", () => {
  it("bandeja y detalle: nombres para mostrar, filtro por tienda y sin datos del cliente", async () => {
    const [a, b] = [nuevaSerie(), nuevaSerie()];
    const skuId = await skuConSerie([a, b]);
    const { ventaLineaId } = await venderSerie(skuId, a);
    const caso = await recibir(ventaLineaId, a);

    const bandeja = await bandejaGarantias(operaciones, { localId: tienda2 });
    const fila = bandeja.find((c) => c.id === caso.id);
    expect(fila?.productoNombre).not.toBe("");
    expect(fila?.serie).toBe(a);
    expect(fila?.comprobante).toMatch(/^[A-Z0-9]{4}-\d+$/);
    expect(fila?.diasAbierto).toBe(0);
    expect(fila?.clienteNombre).toBeNull();
    expect(fila?.clienteTelefono).toBeNull();
    // La encargada de la tienda sí ve al cliente.
    const propia = await bandejaGarantias(encargada1, { localId: tienda2 });
    expect(propia.find((c) => c.id === caso.id)?.clienteNombre).toBe("Cliente de prueba");
    // La encargada de otra tienda no ve los casos de TDA2.
    const otra = await actorDemo("demo.encargada");
    expect((await bandejaGarantias(otra)).some((c) => c.id === caso.id)).toBe(false);
    expect(await codigoDe(bandejaGarantias(otra, { localId: tienda2 }))).toBe("NO_AUTORIZADO");

    const det = await detalleCasoGarantia(operaciones, caso.id);
    expect(det.serie).toBe(a);
    expect(det.clienteNombre).toBeNull();
    expect(det.contactoTelefono).toBe("");
    expect(det.eventos.map((e) => e.accion)).toEqual(["recibir"]);
    // Costo solo con costos.ver: operaciones lo ve, la encargada no.
    expect(det.costo?.costoTotal).toBe("0.00");
    expect((await detalleCasoGarantia(encargada1, caso.id)).costo).toBeNull();
    expect((await detalleCasoGarantia(encargada1, caso.id)).clienteNombre).toBe(
      "Cliente de prueba",
    );
    expect(await codigoDe(detalleCasoGarantia(otra, caso.id))).toBe("NO_AUTORIZADO");
  });

  it("unidades en el almacén de garantía: del caso y de la devolución del POS, con su costo en riesgo", async () => {
    const [a, b] = [nuevaSerie(), nuevaSerie()];
    const skuId = await skuConSerie([a, b]);
    const { ventaLineaId } = await venderSerie(skuId, a);
    const caso = await recibir(ventaLineaId, a);
    await cerrarCaso(
      encargada1,
      caso.id,
      { resolucion: "cambio_misma_unidad", seriesNuevas: [b] },
      null,
    );

    const lista = await unidadesEnAlmacenGarantia(operaciones);
    const u = lista.find((x) => x.id === caso.id);
    expect(u?.origen).toBe("caso");
    expect(u?.serie).toBe(a);
    expect(u?.costoEnRiesgo).toBe("100.00");
    expect(u?.olvidada).toBe(false);
    // 60 días después, sin proveedor: olvidada (GS-P11).
    const mas60 = new Date(Date.now() + 61 * 86_400_000);
    expect(
      (await unidadesEnAlmacenGarantia(operaciones, mas60)).find((x) => x.id === caso.id)?.olvidada,
    ).toBe(true);
    // La encargada de la tienda la ve, pero sin costo; la de otra tienda no la ve.
    expect(
      (await unidadesEnAlmacenGarantia(encargada1)).find((x) => x.id === caso.id)?.costoEnRiesgo,
    ).toBeNull();
    const otra = await actorDemo("demo.encargada");
    expect((await unidadesEnAlmacenGarantia(otra)).some((x) => x.id === caso.id)).toBe(false);
    // La vendedora no gestiona garantías.
    expect(await codigoDe(unidadesEnAlmacenGarantia(vendedora))).toBe("NO_AUTORIZADO");
  });
});

describe("plazos para las pantallas de marca y producto (10.5d)", () => {
  it("se leen con el plazo del producto y el de su marca", async () => {
    const skuId = await skuConSerie([], 18);
    const productoId = await productoDe(skuId);
    const p = await plazosGarantiaProducto(encargada1, productoId);
    expect(p.garantiaMeses).toBe(18);
    expect((await plazosGarantiaMarcas(encargada1)).length).toBeGreaterThan(0);
    expect(await codigoDe(plazosGarantiaProducto(encargada1, crypto.randomUUID()))).toBe(
      "PRODUCTO_NO_EXISTE",
    );
  });
});
