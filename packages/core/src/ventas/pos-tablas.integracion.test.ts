// Restricciones y triggers de las tablas del POS contra PostgreSQL (docs/modulos/pos.md,
// sección 14; migraciones 0012 a 0014). Son redes de seguridad: los servicios (B2 y B3) validan
// antes. Se corren con `pnpm test:integracion`.
import { cerrarDb, obtenerDb } from "@aspire/db";
import {
  aprobacion,
  caja,
  cliente,
  comprobante,
  comprobanteLinea,
  devolucion,
  devolucionLinea,
  envioSunat,
  MENSAJE_ENVIO_SUNAT_MAX,
  ESTADOS_SUNAT,
  listaPrecio,
  local,
  movimientoKardex,
  NUMERO_DOCUMENTO_VARIOS,
  precio,
  serie,
  turnoCaja,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActorConDatos } from "../acceso/servicio";
import { actorDemo, almacenDeLocal, crearSkuDePrueba } from "../pruebas/integracion";

let vendedora: ActorConDatos;
let encargada: ActorConDatos;
let localId: string;
let almacenId: string;
let clienteVarios: string;
let skuId: string;

beforeAll(async () => {
  vendedora = await actorDemo("demo.vendedora");
  encargada = await actorDemo("demo.encargada");
  const db = obtenerDb();
  // Cada corrida deja cajas y series nuevas: van a TDA2 (la tienda de las pruebas de integración) y
  // no a TDA1, cuya pantalla de Locales usan las e2e y se vuelve lenta con miles de cajas.
  const [tienda] = await db.select({ id: local.id }).from(local).where(eq(local.codigo, "TDA2"));
  if (!tienda) throw new Error("Falta TDA2: corre pnpm db:seed:demo.");
  localId = tienda.id;
  almacenId = await almacenDeLocal("TDA2");
  const [varios] = await db
    .select({ id: cliente.id })
    .from(cliente)
    .where(
      and(eq(cliente.tipoDocumento, "0"), eq(cliente.numeroDocumento, NUMERO_DOCUMENTO_VARIOS)),
    );
  if (!varios) throw new Error("Falta el cliente VARIOS: corre pnpm db:seed.");
  clienteVarios = varios.id;
  skuId = await crearSkuDePrueba(encargada.id);
});

afterAll(async () => {
  await cerrarDb();
});

/**
 * La restricción que rechazó la operación, buscando en las causas del error. Un trigger de
 * registro protegido (código 42501) devuelve `registro_protegido`.
 */
async function rechazo(promesa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promesa;
    return undefined;
  } catch (error) {
    let actual: unknown = error;
    while (actual instanceof Error) {
      const datos = actual as { constraint_name?: string; code?: string };
      if (datos.constraint_name) return datos.constraint_name;
      if (datos.code === "42501") return "registro_protegido";
      actual = actual.cause;
    }
    return String(error);
  }
}

const sufijo = () => randomBytes(3).toString("hex").toUpperCase();

/** Una caja nueva en TDA2 (los datos de prueba se acumulan; así no choca con la Caja 1). */
async function crearCaja(): Promise<string> {
  const [fila] = await obtenerDb()
    .insert(caja)
    .values({ localId, nombre: `Caja prueba ${sufijo()}`, createdBy: encargada.id })
    .returning({ id: caja.id });
  if (!fila) throw new Error("No se creó la caja.");
  return fila.id;
}

/** Serie nueva de la caja, con letras al azar (`serie` es única por tipo). */
async function crearSerie(cajaId: string, tipo: "03" | "07"): Promise<string> {
  const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  for (let intento = 0; intento < 20; intento++) {
    const letras = [...randomBytes(3)].map((b) => ALFABETO[b % ALFABETO.length]).join("");
    const [fila] = await obtenerDb()
      .insert(serie)
      .values({
        localId,
        cajaId,
        tipoDocumento: tipo,
        serie: `B${letras}`,
        createdBy: encargada.id,
      })
      .onConflictDoNothing()
      .returning({ id: serie.id });
    if (fila) return fila.id;
  }
  throw new Error("No se creó la serie.");
}

async function abrirTurno(cajaId: string) {
  return obtenerDb()
    .insert(turnoCaja)
    .values({ cajaId, abiertoPor: encargada.id, fondoInicial: "100.00" })
    .returning({ id: turnoCaja.id });
}

/** Una venta de 3 unidades a S/ 59.90 (S/ 179.70) con su línea, su boleta y un pago en efectivo. */
async function crearVenta(extraBoleta: Partial<typeof comprobante.$inferInsert> = {}) {
  const db = obtenerDb();
  const cajaId = await crearCaja();
  const [turno] = await abrirTurno(cajaId);
  if (!turno) throw new Error("No se abrió el turno.");
  const [v] = await db
    .insert(venta)
    .values({
      localId,
      cajaId,
      turnoCajaId: turno.id,
      almacenId,
      clienteId: clienteVarios,
      vendedoraId: vendedora.id,
      tipoComprobante: "03",
      baseImponible: "152.29",
      igv: "27.41",
      total: "179.70",
      createdBy: vendedora.id,
    })
    .returning({ id: venta.id });
  if (!v) throw new Error("No se creó la venta.");
  const [linea] = await db
    .insert(ventaLinea)
    .values({
      ventaId: v.id,
      skuId,
      cantidad: 3,
      precioLista: "59.90",
      origenPrecio: "base",
      precioUnitario: "59.90",
      valorUnitario: "50.762712",
      baseImponible: "152.29",
      igv: "27.41",
      total: "179.70",
      costoUnitario: "20.000000",
      costoTotal: "60.00",
    })
    .returning({ id: ventaLinea.id });
  if (!linea) throw new Error("No se creó la línea.");
  const serieBoleta = await crearSerie(cajaId, "03");
  const [boleta] = await db
    .insert(comprobante)
    .values({
      tipoDocumento: "03",
      serieId: serieBoleta,
      serie: "B001",
      correlativo: 1,
      fechaEmision: "2026-11-15",
      ventaId: v.id,
      clienteTipoDocumento: "0",
      clienteNumeroDocumento: NUMERO_DOCUMENTO_VARIOS,
      clienteNombre: "VARIOS",
      baseImponible: "152.29",
      igv: "27.41",
      total: "179.70",
      createdBy: vendedora.id,
      ...extraBoleta,
    })
    .returning({ id: comprobante.id });
  if (!boleta) throw new Error("No se creó la boleta.");
  const [pago] = await db
    .insert(ventaPago)
    .values({
      ventaId: v.id,
      medioPago: "efectivo",
      monto: "179.70",
      montoRecibido: "200.00",
      vuelto: "20.30",
      createdBy: vendedora.id,
    })
    .returning({ id: ventaPago.id });
  if (!pago) throw new Error("No se creó el pago.");
  return {
    cajaId,
    turnoId: turno.id,
    ventaId: v.id,
    lineaId: linea.id,
    boletaId: boleta.id,
    pagoId: pago.id,
  };
}

type VentaCreada = Awaited<ReturnType<typeof crearVenta>>;

/** Devolución por cambio de 1 unidad (S/ 59.90) con su nota de crédito. */
async function crearDevolucion(v: VentaCreada) {
  const db = obtenerDb();
  const [dev] = await db
    .insert(devolucion)
    .values({
      ventaId: v.ventaId,
      almacenId,
      motivo: "cambio",
      tipo: "parcial",
      condicionesConfirmadas: true,
      saldoVenceEn: new Date(Date.now() + 15 * 24 * 3_600_000),
      baseImponible: "50.76",
      igv: "9.14",
      total: "59.90",
      createdBy: encargada.id,
    })
    .returning({ id: devolucion.id });
  if (!dev) throw new Error("No se creó la devolución.");
  const [linea] = await db
    .insert(devolucionLinea)
    .values({
      devolucionId: dev.id,
      ventaLineaId: v.lineaId,
      cantidad: 1,
      costoUnitario: "20.000000",
      baseImponible: "50.76",
      igv: "9.14",
      total: "59.90",
    })
    .returning({ id: devolucionLinea.id });
  if (!linea) throw new Error("No se creó la línea devuelta.");
  const serieNota = await crearSerie(v.cajaId, "07");
  const [nota] = await db
    .insert(comprobante)
    .values({
      tipoDocumento: "07",
      serieId: serieNota,
      serie: "B001",
      correlativo: 1,
      fechaEmision: "2026-11-15",
      devolucionId: dev.id,
      comprobanteReferenciaId: v.boletaId,
      motivoNota: "07",
      clienteTipoDocumento: "0",
      clienteNumeroDocumento: NUMERO_DOCUMENTO_VARIOS,
      clienteNombre: "VARIOS",
      baseImponible: "50.76",
      igv: "9.14",
      total: "59.90",
      createdBy: encargada.id,
    })
    .returning({ id: comprobante.id });
  if (!nota) throw new Error("No se creó la nota de crédito.");
  return { devolucionId: dev.id, devolucionLineaId: linea.id, notaId: nota.id };
}

describe("turno de caja", () => {
  it("una caja no tiene dos turnos abiertos; cerrado el primero, se abre otro", async () => {
    const cajaId = await crearCaja();
    const [primero] = await abrirTurno(cajaId);
    expect(await rechazo(abrirTurno(cajaId))).toBe("turno_un_abierto_por_caja");

    await obtenerDb()
      .update(turnoCaja)
      .set({
        estado: "cerrado",
        cerradoPor: encargada.id,
        cerradoEn: sql`clock_timestamp()`,
        fondoQueda: "100.00",
      })
      .where(eq(turnoCaja.id, primero!.id));
    expect(await rechazo(abrirTurno(cajaId))).toBeUndefined();
  });

  it("cerrar exige quién, cuándo y el fondo que queda", async () => {
    const cajaId = await crearCaja();
    const [turno] = await abrirTurno(cajaId);
    const cerrarIncompleto = obtenerDb()
      .update(turnoCaja)
      .set({ estado: "cerrado", cerradoPor: encargada.id, cerradoEn: sql`clock_timestamp()` })
      .where(eq(turnoCaja.id, turno!.id));
    expect(await rechazo(cerrarIncompleto)).toBe("turno_cierre_completo");
  });
});

describe("venta", () => {
  it("la línea de venta no se edita ni se borra", async () => {
    const v = await crearVenta();
    const db = obtenerDb();
    expect(
      await rechazo(db.update(ventaLinea).set({ cantidad: 1 }).where(eq(ventaLinea.id, v.lineaId))),
    ).toBe("registro_protegido");
    expect(await rechazo(db.delete(ventaLinea).where(eq(ventaLinea.id, v.lineaId)))).toBe(
      "registro_protegido",
    );
  });

  it("la venta solo se anula, una vez y con quién, cuándo y motivo", async () => {
    const v = await crearVenta();
    const db = obtenerDb();
    expect(
      await rechazo(db.update(venta).set({ total: "1.00" }).where(eq(venta.id, v.ventaId))),
    ).toBe("registro_protegido");
    expect(
      await rechazo(db.update(venta).set({ estado: "anulada" }).where(eq(venta.id, v.ventaId))),
    ).toBe("venta_anulacion_completa");

    const anular = (motivo: string) =>
      db
        .update(venta)
        .set({
          estado: "anulada",
          anuladaPor: encargada.id,
          anuladaEn: new Date(),
          motivoAnulacion: motivo,
        })
        .where(eq(venta.id, v.ventaId));
    expect(await rechazo(anular("Se cobró otro producto"))).toBeUndefined();
    expect(await rechazo(anular("Otra vez"))).toBe("registro_protegido");
    expect(await rechazo(db.delete(venta).where(eq(venta.id, v.ventaId)))).toBe(
      "registro_protegido",
    );
  });

  it("un descuento lleva motivo, y el motivo «otro» lleva texto", async () => {
    const v = await crearVenta();
    const linea = (extra: Partial<typeof ventaLinea.$inferInsert>) =>
      obtenerDb()
        .insert(ventaLinea)
        .values({
          ventaId: v.ventaId,
          skuId,
          cantidad: 1,
          precioLista: "59.90",
          origenPrecio: "base",
          precioUnitario: "59.90",
          valorUnitario: "48.305085",
          baseImponible: "48.31",
          igv: "8.69",
          total: "57.00",
          descuento: "2.90",
          costoUnitario: "20.000000",
          costoTotal: "20.00",
          ...extra,
        });
    expect(await rechazo(linea({}))).toBe("venta_linea_descuento_con_motivo");
    expect(await rechazo(linea({ descuentoMotivo: "otro" }))).toBe(
      "venta_linea_motivo_otro_con_texto",
    );
    expect(await rechazo(linea({ descuentoMotivo: "cliente_frecuente" }))).toBeUndefined();
  });
});

describe("venta por mensaje (pedidos-mensaje.md, secciones 9 y 11)", () => {
  /** Una venta por chat sin caja ni turno, con el pago por Yape. */
  async function ventaPorChat(canal: "whatsapp" | "tienda", conTurno: boolean) {
    const db = obtenerDb();
    const cajaId = conTurno ? await crearCaja() : null;
    const turno = cajaId ? (await abrirTurno(cajaId))[0] : undefined;
    return db
      .insert(venta)
      .values({
        localId,
        cajaId,
        turnoCajaId: turno?.id ?? null,
        almacenId,
        clienteId: clienteVarios,
        vendedoraId: vendedora.id,
        canal,
        tipoComprobante: "03",
        baseImponible: "84.75",
        igv: "15.25",
        total: "100.00",
        createdBy: vendedora.id,
      })
      .returning({ id: venta.id });
  }

  it("una venta por mensaje no tiene turno ni caja; una de tienda sí los exige", async () => {
    expect(await rechazo(ventaPorChat("whatsapp", false))).toBeUndefined();
    expect(await rechazo(ventaPorChat("tienda", false))).toBe("venta_turno_segun_canal");
    expect(await rechazo(ventaPorChat("whatsapp", true))).toBe("venta_turno_segun_canal");
    expect(await rechazo(ventaPorChat("tienda", true))).toBeUndefined();
  });

  const servicio = (ventaId: string) => ({
    ventaId,
    tipo: "servicio" as const,
    skuId: null,
    cantidad: 1,
    precioLista: "11.80",
    origenPrecio: "base" as const,
    precioUnitario: "11.80",
    valorUnitario: "10.000000",
    baseImponible: "10.00",
    igv: "1.80",
    total: "11.80",
    costoUnitario: "0.000000",
    costoTotal: "0.00",
  });

  it("la línea de servicio va sin SKU; la de producto exige SKU; el anticipo, sin costo", async () => {
    const [v] = await ventaPorChat("whatsapp", false);
    if (!v) throw new Error("No se creó la venta.");
    const db = obtenerDb();
    expect(await rechazo(db.insert(ventaLinea).values(servicio(v.id)))).toBeUndefined();
    expect(await rechazo(db.insert(ventaLinea).values({ ...servicio(v.id), skuId }))).toBe(
      "venta_linea_servicio_sin_sku",
    );
    // Desde la 0054 un servicio puede llevar costo: el sublimado (personalizacion.md, §6.4). El
    // envío sigue sin costo porque core lo arma así.
    expect(
      await rechazo(
        db
          .insert(ventaLinea)
          .values({ ...servicio(v.id), costoUnitario: "1.000000", costoTotal: "1.00" }),
      ),
    ).toBeUndefined();
    expect(
      await rechazo(
        db.insert(ventaLinea).values({
          ...servicio(v.id),
          tipo: "anticipo",
          costoUnitario: "1.000000",
          costoTotal: "1.00",
        }),
      ),
    ).toBe("venta_linea_servicio_sin_sku");
    expect(
      await rechazo(
        db.insert(ventaLinea).values({ ...servicio(v.id), tipo: "anticipo", cantidad: 2 }),
      ),
    ).toBe("venta_linea_servicio_sin_sku");
    expect(
      await rechazo(db.insert(ventaLinea).values({ ...servicio(v.id), tipo: "producto" })),
    ).toBe("venta_linea_servicio_sin_sku");
  });

  it("en el comprobante, una línea sin SKU solo puede ser de servicio (unidad ZZ)", async () => {
    const v = await crearVenta();
    const db = obtenerDb();
    const base = {
      comprobanteId: v.boletaId,
      skuId: null,
      descripcion: "Envío",
      cantidad: 1,
      valorUnitario: "10.000000",
      precioUnitario: "11.80",
      afectacionIgv: "10" as const,
      baseImponible: "10.00",
      igv: "1.80",
      total: "11.80",
    };
    expect(
      await rechazo(db.insert(comprobanteLinea).values({ ...base, unidadMedida: "NIU" })),
    ).toBe("comprobante_linea_servicio_sin_sku");
    expect(
      await rechazo(db.insert(comprobanteLinea).values({ ...base, unidadMedida: "ZZ" })),
    ).toBeUndefined();
  });
});

describe("pagos", () => {
  it("tarjeta sin número de operación y efectivo con vuelto mal calculado se rechazan", async () => {
    const v = await crearVenta();
    const db = obtenerDb();
    const tarjeta = db.insert(ventaPago).values({
      ventaId: v.ventaId,
      medioPago: "tarjeta",
      monto: "10.00",
      createdBy: vendedora.id,
    });
    expect(await rechazo(tarjeta)).toBe("venta_pago_datos_segun_medio");
    const efectivo = db.insert(ventaPago).values({
      ventaId: v.ventaId,
      medioPago: "efectivo",
      monto: "10.00",
      montoRecibido: "20.00",
      vuelto: "5.00",
      createdBy: vendedora.id,
    });
    expect(await rechazo(efectivo)).toBe("venta_pago_datos_segun_medio");
  });

  it("un pago no se edita: solo se marca reemplazado, una vez", async () => {
    const v = await crearVenta();
    const db = obtenerDb();
    expect(
      await rechazo(db.update(ventaPago).set({ monto: "1.00" }).where(eq(ventaPago.id, v.pagoId))),
    ).toBe("registro_protegido");
    const marcar = () =>
      db.update(ventaPago).set({ reemplazadoEn: new Date() }).where(eq(ventaPago.id, v.pagoId));
    expect(await rechazo(marcar())).toBeUndefined();
    expect(await rechazo(marcar())).toBe("registro_protegido");
    expect(await rechazo(db.delete(ventaPago).where(eq(ventaPago.id, v.pagoId)))).toBe(
      "registro_protegido",
    );
  });

  it("la nota de crédito se usa entera y una sola vez", async () => {
    const original = await crearVenta();
    const { notaId } = await crearDevolucion(original);
    const nueva = await crearVenta();
    const pagarConNota = (monto: string) =>
      obtenerDb().insert(ventaPago).values({
        ventaId: nueva.ventaId,
        medioPago: "nota_credito",
        monto,
        comprobanteId: notaId,
        createdBy: vendedora.id,
      });
    expect(await rechazo(pagarConNota("50.00"))).toBe("venta_pago_nota_entera");
    expect(await rechazo(pagarConNota("59.90"))).toBeUndefined();
    expect(await rechazo(pagarConNota("59.90"))).toBe("venta_pago_nota_una_vez");
  });

  it("una boleta no sirve como nota de crédito", async () => {
    const v = await crearVenta();
    const pago = obtenerDb().insert(ventaPago).values({
      ventaId: v.ventaId,
      medioPago: "nota_credito",
      monto: "179.70",
      comprobanteId: v.boletaId,
      createdBy: vendedora.id,
    });
    expect(await rechazo(pago)).toBe("venta_pago_nota_vigente");
  });
});

describe("devolución", () => {
  it("no se devuelve más de lo vendido menos lo ya devuelto, y al costo de la venta", async () => {
    const v = await crearVenta();
    const { devolucionId } = await crearDevolucion(v);
    const db = obtenerDb();
    const otra = (cantidad: number, costoUnitario = "20.000000") =>
      db.insert(devolucionLinea).values({
        devolucionId,
        ventaLineaId: v.lineaId,
        cantidad,
        costoUnitario,
        baseImponible: "50.76",
        igv: "9.14",
        total: "59.90",
      });
    // La misma devolución no repite la línea.
    expect(await rechazo(otra(1))).toBe("devolucion_linea_una_por_linea");

    const [segunda] = await db
      .insert(devolucion)
      .values({
        ventaId: v.ventaId,
        almacenId,
        motivo: "cambio",
        tipo: "parcial",
        condicionesConfirmadas: true,
        saldoVenceEn: new Date(),
        baseImponible: "101.53",
        igv: "18.27",
        total: "119.80",
        createdBy: encargada.id,
      })
      .returning({ id: devolucion.id });
    const enSegunda = (cantidad: number, costoUnitario = "20.000000") =>
      db.insert(devolucionLinea).values({
        devolucionId: segunda!.id,
        ventaLineaId: v.lineaId,
        cantidad,
        costoUnitario,
        baseImponible: "101.53",
        igv: "18.27",
        total: "119.80",
      });
    expect(await rechazo(enSegunda(3))).toBe("devolucion_linea_no_mas_de_lo_vendido");
    expect(await rechazo(enSegunda(2, "25.000000"))).toBe("devolucion_linea_costo_de_la_venta");
    expect(await rechazo(enSegunda(2))).toBeUndefined();
  });

  it("sin condiciones confirmadas solo por falla, y solo la falla se reembolsa", async () => {
    const v = await crearVenta();
    const base = {
      ventaId: v.ventaId,
      almacenId,
      tipo: "parcial" as const,
      baseImponible: "50.76",
      igv: "9.14",
      total: "59.90",
      createdBy: encargada.id,
    };
    const db = obtenerDb();
    expect(
      await rechazo(
        db.insert(devolucion).values({ ...base, motivo: "cambio", saldoVenceEn: new Date() }),
      ),
    ).toBe("devolucion_condiciones");
    expect(
      await rechazo(
        db.insert(devolucion).values({
          ...base,
          motivo: "cambio",
          condicionesConfirmadas: true,
          reembolsoMedioPago: "efectivo",
          reembolsoMonto: "59.90",
          turnoCajaId: v.turnoId,
        }),
      ),
    ).toBe("devolucion_reembolso_solo_falla");
    expect(
      await rechazo(
        db.insert(devolucion).values({
          ...base,
          motivo: "falla",
          reembolsoMedioPago: "efectivo",
          reembolsoMonto: "59.90",
          turnoCajaId: v.turnoId,
        }),
      ),
    ).toBeUndefined();
  });
});

describe("comprobante", () => {
  it("solo cambia su estado ante SUNAT; la marca de baja no se retira", async () => {
    const v = await crearVenta();
    const db = obtenerDb();
    const donde = eq(comprobante.id, v.boletaId);
    expect(await rechazo(db.update(comprobante).set({ total: "1.00" }).where(donde))).toBe(
      "registro_protegido",
    );
    expect(
      await rechazo(
        db.update(comprobante).set({ estadoSunat: "enviado", porDarDeBaja: true }).where(donde),
      ),
    ).toBeUndefined();
    expect(await rechazo(db.update(comprobante).set({ porDarDeBaja: false }).where(donde))).toBe(
      "registro_protegido",
    );
    expect(await rechazo(db.delete(comprobante).where(donde))).toBe("registro_protegido");
  });
});

describe("aprobación", () => {
  it("nadie se aprueba a sí mismo", async () => {
    const pedida = obtenerDb().insert(aprobacion).values({
      tipo: "descuento_sobre_tope",
      estado: "aprobada",
      canal: "pin",
      solicitadoPor: encargada.id,
      aprobadoPor: encargada.id,
      respondidaEn: new Date(),
      skuId,
      cantidad: 1,
      precioUnitario: "59.90",
      totalLinea: "50.00",
    });
    expect(await rechazo(pedida)).toBe("aprobacion_no_propia");
  });
});

describe("kardex y precios", () => {
  it("un movimiento de kardex tiene un solo origen", async () => {
    const v = await crearVenta();
    const { devolucionLineaId } = await crearDevolucion(v);
    const movimiento = obtenerDb().insert(movimientoKardex).values({
      almacenId,
      skuId,
      tipo: "ingreso_devolucion",
      cantidad: 1,
      costoUnitario: "20.000000",
      costoTotal: "20.00",
      saldoCantidad: 1,
      saldoCostoPromedio: "20.000000",
      ventaLineaId: v.lineaId,
      devolucionLineaId,
      createdBy: encargada.id,
    });
    expect(await rechazo(movimiento)).toBe("kardex_un_solo_origen");
  });

  it("un precio que no es múltiplo de S/ 0.10 se rechaza", async () => {
    const db = obtenerDb();
    const [base] = await db
      .select({ id: listaPrecio.id })
      .from(listaPrecio)
      .where(eq(listaPrecio.tipo, "base"));
    const nuevo = (valor: string) =>
      db.insert(precio).values({
        listaPrecioId: base!.id,
        skuId,
        cantidadMinima: 99,
        precio: valor,
        createdBy: encargada.id,
      });
    expect(await rechazo(nuevo("59.95"))).toBe("precio_multiplo_010");
    expect(await rechazo(nuevo("59.90"))).toBeUndefined();
  });
});

// Estado del comprobante ante SUNAT (hallazgo de la revisión del 2026-11-26). Lo que fijan estas
// pruebas (el grafo depende del PSE/OSE que se elija en el paso 8; ampliarlo es un cambio aprobado):
//  - pendiente → enviado | aceptado | observado | rechazado (el PSE puede responder en el mismo paso)
//  - enviado → aceptado | observado | rechazado | pendiente (pendiente: reintento tras una caída)
//  - aceptado → de_baja · observado → de_baja · rechazado y de_baja son terminales
//  - repetir el mismo estado se permite (para actualizar el código y la descripción de la respuesta)
//  - hash, enlace_xml y enlace_cdr se fijan una vez: de vacío a un valor; después no cambian ni se
//    vacían. enlace_pdf es una representación y puede regenerarse.
//  - Un UPDATE que mezcla un cambio permitido con uno prohibido se rechaza entero.
type EstadoSunat = (typeof ESTADOS_SUNAT)[number];

const TRANSICIONES: Record<EstadoSunat, readonly EstadoSunat[]> = {
  pendiente: ["enviado", "aceptado", "observado", "rechazado"],
  enviado: ["pendiente", "aceptado", "observado", "rechazado"],
  aceptado: ["de_baja"],
  observado: ["de_baja"],
  rechazado: [],
  de_baja: [],
};

/** Una boleta nueva, llevada a `estado` por un camino permitido. */
async function boletaEn(estado: EstadoSunat): Promise<SQL> {
  const v = await crearVenta();
  const donde = eq(comprobante.id, v.boletaId);
  const camino: EstadoSunat[] =
    estado === "pendiente" ? [] : estado === "de_baja" ? ["aceptado", "de_baja"] : [estado];
  for (const paso of camino) {
    await obtenerDb().update(comprobante).set({ estadoSunat: paso }).where(donde);
  }
  return donde;
}

async function estadoDe(donde: SQL): Promise<EstadoSunat | undefined> {
  const [fila] = await obtenerDb()
    .select({ estado: comprobante.estadoSunat })
    .from(comprobante)
    .where(donde);
  return fila?.estado;
}

describe("comprobante: transiciones de estado ante SUNAT", () => {
  const pares = ESTADOS_SUNAT.flatMap((desde) =>
    TRANSICIONES[desde].map((hacia) => [desde, hacia] as const),
  );

  it.each(pares)("%s → %s se permite", async (desde, hacia) => {
    const donde = await boletaEn(desde);
    expect(
      await rechazo(obtenerDb().update(comprobante).set({ estadoSunat: hacia }).where(donde)),
    ).toBeUndefined();
    expect(await estadoDe(donde)).toBe(hacia);
  });

  it.each(ESTADOS_SUNAT)(
    "desde %s, todo lo demás se rechaza y el estado no cambia",
    async (desde) => {
      const donde = await boletaEn(desde);
      const prohibidos = ESTADOS_SUNAT.filter(
        (e) => e !== desde && !TRANSICIONES[desde].includes(e),
      );
      for (const hacia of prohibidos) {
        expect(
          await rechazo(obtenerDb().update(comprobante).set({ estadoSunat: hacia }).where(donde)),
          `${desde} → ${hacia}`,
        ).toBe("registro_protegido");
      }
      expect(await estadoDe(donde)).toBe(desde);
    },
  );

  it.each(ESTADOS_SUNAT)(
    "en %s se puede repetir el estado y actualizar la respuesta",
    async (e) => {
      const donde = await boletaEn(e);
      expect(
        await rechazo(
          obtenerDb()
            .update(comprobante)
            .set({ estadoSunat: e, codigoRespuesta: "0", descripcionRespuesta: "Procesado" })
            .where(donde),
        ),
      ).toBeUndefined();
    },
  );

  it("un UPDATE que mezcla un cambio permitido con uno prohibido se rechaza entero", async () => {
    const donde = await boletaEn("rechazado");
    expect(
      await rechazo(
        obtenerDb()
          .update(comprobante)
          .set({ estadoSunat: "aceptado", codigoRespuesta: "0" })
          .where(donde),
      ),
    ).toBe("registro_protegido");
    const [fila] = await obtenerDb()
      .select({ estado: comprobante.estadoSunat, codigo: comprobante.codigoRespuesta })
      .from(comprobante)
      .where(donde);
    expect(fila).toEqual({ estado: "rechazado", codigo: null });
  });

  it("la marca de baja de una anulación sigue funcionando junto con el estado", async () => {
    const donde = await boletaEn("aceptado");
    expect(
      await rechazo(
        obtenerDb()
          .update(comprobante)
          .set({ porDarDeBaja: true, estadoSunat: "de_baja" })
          .where(donde),
      ),
    ).toBeUndefined();
  });
});

describe("comprobante: hash y enlaces se fijan una vez", () => {
  it.each(["hash", "enlaceXml", "enlaceCdr", "qrCadena", "ticketBaja"] as const)(
    "%s pasa de vacío a un valor y después ni cambia ni se vacía",
    async (campo) => {
      const donde = await boletaEn("pendiente");
      const db = obtenerDb();
      expect(
        await rechazo(
          db
            .update(comprobante)
            .set({ [campo]: "valor-1" })
            .where(donde),
        ),
      ).toBeUndefined();
      // Repetir el mismo valor no es un cambio.
      expect(
        await rechazo(
          db
            .update(comprobante)
            .set({ [campo]: "valor-1" })
            .where(donde),
        ),
      ).toBeUndefined();
      expect(
        await rechazo(
          db
            .update(comprobante)
            .set({ [campo]: "valor-2" })
            .where(donde),
        ),
      ).toBe("registro_protegido");
      expect(
        await rechazo(
          db
            .update(comprobante)
            .set({ [campo]: null })
            .where(donde),
        ),
      ).toBe("registro_protegido");
      const [fila] = await db.select().from(comprobante).where(donde);
      expect(fila?.[campo]).toBe("valor-1");
    },
  );

  it("el hash fijado no se cambia aunque el comprobante esté rechazado o dado de baja", async () => {
    for (const estado of ["rechazado", "de_baja"] as const) {
      const donde = await boletaEn(estado);
      const db = obtenerDb();
      await db.update(comprobante).set({ hash: "h1" }).where(donde);
      expect(await rechazo(db.update(comprobante).set({ hash: "h2" }).where(donde))).toBe(
        "registro_protegido",
      );
    }
  });

  it("enlace_pdf es una representación: se fija, se cambia y se vacía", async () => {
    const donde = await boletaEn("aceptado");
    const db = obtenerDb();
    for (const valor of ["pdf-1", "pdf-2", null]) {
      expect(
        await rechazo(db.update(comprobante).set({ enlacePdf: valor }).where(donde)),
      ).toBeUndefined();
    }
  });
});

// Paso 8, entrega D1 (migración 0020; docs/modulos/facturacion.md, secciones 7 y 12).
describe("comprobante: correo de la cliente", () => {
  it("se guarda al emitir solo si la cliente aceptó, y con un correo con forma de correo", async () => {
    expect(
      await rechazo(crearVenta({ clienteEmail: "ana@correo.pe", enviarAlCliente: true })),
    ).toBeUndefined();
    // Dio el correo pero no aceptó el envío: se guarda la copia sin enviar.
    expect(await rechazo(crearVenta({ clienteEmail: "ana@correo.pe" }))).toBeUndefined();
    expect(await rechazo(crearVenta({ enviarAlCliente: true }))).toBe(
      "comprobante_envio_con_correo",
    );
    for (const malo of ["ana", "ana@", "@correo.pe", "ana@correo", `${"a".repeat(250)}@x.pe`]) {
      expect(await rechazo(crearVenta({ clienteEmail: malo })), malo).toBe(
        "comprobante_correo_valido",
      );
    }
  });

  it("no cambia después de emitir", async () => {
    const v = await crearVenta({ clienteEmail: "ana@correo.pe", enviarAlCliente: true });
    const donde = eq(comprobante.id, v.boletaId);
    expect(
      await rechazo(
        obtenerDb().update(comprobante).set({ clienteEmail: "otra@correo.pe" }).where(donde),
      ),
    ).toBe("registro_protegido");
    expect(
      await rechazo(obtenerDb().update(comprobante).set({ enviarAlCliente: false }).where(donde)),
    ).toBe("registro_protegido");
  });
});

describe("envio_sunat: bitácora de intentos", () => {
  const intento = (comprobanteId: string, datos: Partial<typeof envioSunat.$inferInsert> = {}) =>
    obtenerDb()
      .insert(envioSunat)
      .values({
        comprobanteId,
        operacion: "emitir",
        origen: "worker",
        intento: 1,
        exito: false,
        codigoRespuesta: "timeout",
        mensaje: "Nubefact no respondió en 5000 ms",
        duracionMs: 5000,
        siguiente: "reintentar",
        ...datos,
      })
      .returning({ id: envioSunat.id });

  it("guarda cada intento: de la caja, del worker y el reintento manual con quien lo pidió", async () => {
    const v = await crearVenta();
    expect(await rechazo(intento(v.boletaId, { origen: "caja" }))).toBeUndefined();
    expect(
      await rechazo(intento(v.boletaId, { intento: 2, exito: true, codigoRespuesta: "0" })),
    ).toBeUndefined();
    expect(
      await rechazo(intento(v.boletaId, { origen: "manual", intento: 3, createdBy: encargada.id })),
    ).toBeUndefined();
    for (const operacion of ["consultar", "baja", "consultar_baja"] as const) {
      expect(await rechazo(intento(v.boletaId, { operacion })), operacion).toBeUndefined();
    }
    const filas = await obtenerDb()
      .select({ id: envioSunat.id })
      .from(envioSunat)
      .where(eq(envioSunat.comprobanteId, v.boletaId));
    expect(filas).toHaveLength(6);
  });

  it("rechaza datos inválidos", async () => {
    const v = await crearVenta();
    const casos: [Partial<typeof envioSunat.$inferInsert>, string][] = [
      [{ intento: 0 }, "envio_sunat_intento_positivo"],
      [{ duracionMs: -1 }, "envio_sunat_duracion_valida"],
      [{ mensaje: "x".repeat(MENSAJE_ENVIO_SUNAT_MAX + 1) }, "envio_sunat_mensaje_corto"],
      [{ origen: "manual" }, "envio_sunat_manual_con_usuario"],
      [{ origen: "worker", createdBy: encargada.id }, "envio_sunat_manual_con_usuario"],
    ];
    for (const [datos, restriccion] of casos) {
      expect(await rechazo(intento(v.boletaId, datos)), restriccion).toBe(restriccion);
    }
    expect(
      await rechazo(intento(v.boletaId, { mensaje: "x".repeat(MENSAJE_ENVIO_SUNAT_MAX) })),
    ).toBeUndefined();
    const operacionInvalida = obtenerDb().execute(sql`
      insert into erp.envio_sunat (comprobante_id, operacion, origen, intento, exito, duracion_ms, siguiente)
      values (${v.boletaId}, 'reenviar', 'worker', 1, false, 0, 'reintentar')`);
    expect(await rechazo(operacionInvalida)).toBe("envio_sunat_operacion_valida");
  });

  it("no se edita ni se borra", async () => {
    const v = await crearVenta();
    const [fila] = await intento(v.boletaId);
    if (!fila) throw new Error("No se guardó el intento.");
    const donde = eq(envioSunat.id, fila.id);
    expect(await rechazo(obtenerDb().update(envioSunat).set({ exito: true }).where(donde))).toBe(
      "registro_protegido",
    );
    expect(await rechazo(obtenerDb().delete(envioSunat).where(donde))).toBe("registro_protegido");
  });
});
