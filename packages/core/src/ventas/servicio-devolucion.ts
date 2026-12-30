// Devolución con nota de crédito (docs/modulos/pos.md, sección 9; entrega B3). Todo en una
// transacción: devolución y sus líneas, reingreso al kardex al costo de la venta, nota de crédito
// (07) con su correlativo y, solo por falla, el reembolso como salida del turno.
// Orden de los candados: turno (compartido) → venta → existencias (ADR 0010) → serie.
import { obtenerDb } from "@aspire/db";
import {
  aprobacion,
  comprobante,
  comprobanteLinea,
  devolucion,
  devolucionLinea,
  garantiaUnidad,
  pagoPasarela,
  pedidoMensaje,
  pedidoWeb,
  producto,
  sku,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { autorizar, ErrorNoAutorizado, localesPermitidos, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { puntosAlDevolver } from "../puntos/servicio-venta";
import { obtenerActor } from "../acceso/servicio";
import { verificarPinAprobador } from "../acceso/servicio-pin";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { exigirTurnoParaVender } from "../caja/servicio-turnos";
import { aTexto, comparar, monto, restar, sumar } from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";
import { esRestriccionViolada } from "../errores/bd";
import { almacenGarantia } from "../garantias/almacen";
import { bloquearExistencias, registrarMovimientos, type Tx } from "../inventario/servicio-kardex";
import { validarSeriesDeDevolucion } from "../series/reglas";
import { seriesVendidasDeLinea, skuControlaSerie } from "../series/servicio";
import { necesitaAprobadorParaDevolver, validarAprobadorDeDevolucion } from "./anulacion";
import { sinBolsas } from "./bolsas";
import { calcularDevolucion, type LineaVendida, type MontosDevueltos } from "./devolucion";
import type { MedioPago } from "./pagos";
import { validarReembolso } from "./saldo-nota";
import { tomarCorrelativo } from "./servicio-correlativo";

const esquemaComprobanteBuscado = z.object({
  serie: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[BF][A-Z0-9]{3}$/, "Escribe la serie del comprobante (por ejemplo B001)."),
  correlativo: z.coerce.number().int().min(1).max(99999999),
});

const esquemaDevolucion = z.object({
  ventaId: z.uuid(),
  lineas: z
    .array(
      z.object({
        ventaLineaId: z.uuid(),
        cantidad: z.number().int().positive().max(9999),
        /** Las series que vuelven, de esa venta (garantias.md 4.3): una por unidad. */
        series: z.array(z.string().max(60)).max(9999).optional(),
      }),
    )
    .min(1, "Marca lo que el cliente devuelve.")
    .max(100),
  motivo: z.enum(["cambio", "falla"]),
  condicionesConfirmadas: z.boolean(),
  /**
   * Solo en una venta por chat y solo por falla de la empresa: la nota también devuelve el envío
   * (pedidos-mensaje.md, punto 19).
   */
  incluirEnvio: z.boolean().optional(),
  /**
   * Solo por falla: «Va a garantía con el proveedor» (garantias.md 6.1). La mercadería entra al
   * almacén de garantía de la tienda y no queda como vendible.
   */
  aGarantia: z.boolean().optional(),
  /**
   * Solo por falla: el dinero vuelve en efectivo o por un medio con que se pagó la venta. En una
   * venta web, `pasarela` (a la tarjeta), también en un cambio (pago-web.md, DW-11 y P15); su
   * número de operación lo pone el servidor (la transacción del cobro).
   */
  reembolso: z
    .object({
      medio: z.enum(["efectivo", "yape", "plin", "tarjeta", "transferencia", "pasarela"]),
      numeroOperacion: z.string().trim().max(40).nullish(),
    })
    .nullish(),
  /**
   * Si quien está en la caja no puede devolver (la vendedora): quién aprueba y su PIN (revisión,
   * punto 42). La encargada o el admin en la caja no lo necesitan.
   */
  aprobacion: z.object({ aprobadorId: z.uuid(), pin: z.string().max(20) }).nullish(),
});
export type DatosDevolucion = z.input<typeof esquemaDevolucion>;

/**
 * La nota de crédito de un caso de garantía (garantias.md 6.1, GS-P7): la misma devolución del POS,
 * con el plazo de la garantía en vez de los 15 días y la mercadería al almacén de garantía. El
 * caso se valida y se cierra en la misma transacción.
 */
export interface DevolucionPorGarantia {
  /** Con la venta bloqueada: bloquea y valida el caso contra lo que se devuelve. */
  preparar(
    tx: Tx,
    d: {
      ventaId: string;
      localId: string;
      lineas: readonly { ventaLineaId: string; cantidad: number; series: readonly string[] }[];
    },
  ): Promise<void>;
  /** Después del reingreso: cierra el caso con su nota. */
  cerrar(tx: Tx, d: { devolucionId: string; notaCreditoId: string; ahora: Date }): Promise<void>;
}

export interface LineaParaDevolver {
  ventaLineaId: string;
  skuId: string;
  descripcion: string;
  cantidadVendida: number;
  cantidadDevuelta: number;
  total: string;
  admiteCambio: boolean;
  enLiquidacion: boolean;
  /** Producto con serie: las que vuelven se escanean y deben ser de esta línea (garantias.md 4.3). */
  controlaSerie: boolean;
  /** Las series de la línea que siguen vendidas (las que pueden volver). */
  seriesVendidas: string[];
}

export interface VentaParaDevolver {
  ventaId: string;
  localId: string;
  /** Medios con que se pagó (vigentes, sin nota de crédito): para el reembolso por falla. */
  /** Por donde puede volver el dinero en caja (la pasarela va aparte, en `reembolsoPasarela`). */
  medios: Exclude<MedioPago, "nota_credito" | "pasarela">[];
  /**
   * Venta web cobrada por la pasarela a la que aún le queda algo por devolver por ella (desde la
   * 0041 admite varias devoluciones parciales): la clienta puede elegir que vuelva a su tarjeta
   * (DW-11, P15).
   */
  reembolsoPasarela: boolean;
  estado: "completada" | "anulada";
  fecha: Date;
  comprobante: string;
  total: string;
  clienteNombre: string;
  lineas: LineaParaDevolver[];
  /** `tienda` es una venta de caja; `web`, de la tienda web; las demás, pedidos por chat. */
  canal: "tienda" | "whatsapp" | "instagram" | "facebook" | "telefono" | "web";
  /** El pedido de una venta por chat: solo se devuelve uno `despachado`, y el plazo corre desde ahí. */
  pedido: { estado: string; despachadoEn: Date | null } | null;
  /** La línea del envío de una venta por chat, si todavía no se devolvió (solo por falla). */
  envio: { ventaLineaId: string; total: string } | null;
}

/** Lo que haría la devolución pedida, sin registrarla ni mostrar costos. */
export interface DevolucionCotizada {
  tipo: "parcial" | "total";
  total: string;
  lineas: { ventaLineaId: string; cantidad: number; total: string }[];
  /** Hasta cuándo vale el saldo si no se reembolsa. */
  saldoVenceEn: Date;
}

export interface DevolucionRegistrada {
  devolucionId: string;
  numero: string;
  notaCreditoId: string;
  serie: string;
  correlativo: number;
  tipo: "parcial" | "total";
  total: string;
  /** Nulo si se reembolsó (falla). */
  saldoVenceEn: Date | null;
}

const CERO: MontosDevueltos = { cantidad: 0, total: "0", baseImponible: "0", igv: "0" };

/** Lo ya devuelto por línea de la venta. */
async function devueltoPorLinea(
  db: Ejecutor,
  ventaLineaIds: readonly string[],
): Promise<Map<string, MontosDevueltos>> {
  if (ventaLineaIds.length === 0) return new Map();
  const filas = await db
    .select({
      ventaLineaId: devolucionLinea.ventaLineaId,
      cantidad: sql<number>`sum(${devolucionLinea.cantidad})::int`,
      total: sql<string>`sum(${devolucionLinea.total})::text`,
      baseImponible: sql<string>`sum(${devolucionLinea.baseImponible})::text`,
      igv: sql<string>`sum(${devolucionLinea.igv})::text`,
    })
    .from(devolucionLinea)
    .where(inArray(devolucionLinea.ventaLineaId, [...ventaLineaIds]))
    .groupBy(devolucionLinea.ventaLineaId);
  return new Map(filas.map((f) => [f.ventaLineaId, f]));
}

/** Las líneas de la venta con lo ya devuelto y lo que se copió al comprobante. */
async function leerLineasVendidas(db: Ejecutor, ventaId: string, comprobanteId: string) {
  const filas = await db
    .select({
      ventaLineaId: ventaLinea.id,
      skuId: ventaLinea.skuId,
      cantidad: ventaLinea.cantidad,
      total: ventaLinea.total,
      baseImponible: ventaLinea.baseImponible,
      igv: ventaLinea.igv,
      impuestoBolsas: ventaLinea.impuestoBolsas,
      afectacionIgv: ventaLinea.afectacionIgv,
      costoUnitario: ventaLinea.costoUnitario,
      descuentoMotivo: ventaLinea.descuentoMotivo,
      admiteCambio: producto.admiteCambio,
      descripcion: comprobanteLinea.descripcion,
      unidadMedida: comprobanteLinea.unidadMedida,
      valorUnitario: comprobanteLinea.valorUnitario,
      precioUnitario: comprobanteLinea.precioUnitario,
    })
    .from(ventaLinea)
    .innerJoin(sku, eq(sku.id, ventaLinea.skuId))
    .innerJoin(producto, eq(producto.id, sku.productoId))
    // Un SKU no se repite en dos líneas de la misma venta (LINEA_REPETIDA, entrega B2).
    .innerJoin(
      comprobanteLinea,
      and(
        eq(comprobanteLinea.comprobanteId, comprobanteId),
        eq(comprobanteLinea.skuId, ventaLinea.skuId),
      ),
    )
    // Las líneas de servicio (el envío) no tienen SKU y quedan fuera: su devolución llega con la
    // entrega B2 (pedidos-mensaje.md, 13.19).
    .where(and(eq(ventaLinea.ventaId, ventaId), isNotNull(ventaLinea.skuId)))
    .orderBy(ventaLinea.createdAt, ventaLinea.id);
  const devuelto = await devueltoPorLinea(
    db,
    filas.map((f) => f.ventaLineaId),
  );
  return filas.map((f) => ({
    ...f,
    // Por el impuesto que guardó la venta, no por la marca de hoy del producto.
    esBolsa: comparar(monto(f.impuestoBolsas), monto("0")) > 0,
    devuelto: devuelto.get(f.ventaLineaId) ?? CERO,
  }));
}

async function comprobanteDeVenta(db: Ejecutor, ventaId: string) {
  const [fila] = await db
    .select({
      id: comprobante.id,
      tipoDocumento: comprobante.tipoDocumento,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
      clienteTipoDocumento: comprobante.clienteTipoDocumento,
      clienteNumeroDocumento: comprobante.clienteNumeroDocumento,
      clienteNombre: comprobante.clienteNombre,
      clienteDireccion: comprobante.clienteDireccion,
    })
    .from(comprobante)
    .where(eq(comprobante.ventaId, ventaId));
  if (!fila) throw new Error(`La venta ${ventaId} no tiene comprobante.`);
  return fila;
}

/**
 * Buscar y cotizar: quien devuelve, o la vendedora que la registra con el PIN de la encargada
 * (punto 42), en la tienda de la venta.
 */
function autorizarConsulta(actor: Actor, localId: string, ahora: Date): void {
  try {
    autorizar(actor, "ventas.devolver", { localId, ahora });
  } catch (error) {
    if (!(error instanceof ErrorNoAutorizado)) throw error;
    autorizar(actor, "ventas.vender", { localId, ahora });
  }
}

/**
 * Una venta por chat es del local virtual: la consulta la puede hacer quien devuelve o vende en
 * alguna tienda (la devolución se hace en la caja de su tienda; pedidos-mensaje.md, sección 14).
 */
function autorizarConsultaDeChat(actor: Actor, ahora: Date): void {
  const puede = (accion: "ventas.devolver" | "ventas.vender") => {
    const locales = localesPermitidos(actor, accion, ahora);
    return locales === "todos" || locales.length > 0;
  };
  if (!puede("ventas.devolver") && !puede("ventas.vender")) {
    throw new ErrorNoAutorizado("ventas.devolver", "rol");
  }
}

/** El pedido (por chat o web) de una venta, con lo que la devolución necesita de él. */
export async function pedidoDeLaVenta(db: Ejecutor, ventaId: string, canal: string) {
  if (canal === "web") {
    const [w] = await db
      .select({ estado: pedidoWeb.estado, despachadoEn: pedidoWeb.despachadoEn })
      .from(pedidoWeb)
      .where(eq(pedidoWeb.ventaId, ventaId));
    return w ?? null;
  }
  const [p] = await db
    .select({ estado: pedidoMensaje.estado, despachadoEn: pedidoMensaje.despachadoEn })
    .from(pedidoMensaje)
    .where(eq(pedidoMensaje.ventaId, ventaId));
  return p ?? null;
}

/**
 * El cobro por la pasarela de una venta web y si ya tuvo un reembolso por ella. `pago_pasarela`
 * admite una sola devolución por transacción (único `proveedor`, `transaccion_id`, `tipo`).
 */
async function cobroDeLaVentaWeb(db: Ejecutor, ventaId: string) {
  const [c] = await db
    .select({
      proveedor: pagoPasarela.proveedor,
      transaccionId: pagoPasarela.transaccionId,
      moneda: pagoPasarela.moneda,
      monto: pagoPasarela.monto,
      pedidoWebId: pagoPasarela.pedidoWebId,
    })
    .from(pagoPasarela)
    .innerJoin(pedidoWeb, eq(pedidoWeb.id, pagoPasarela.pedidoWebId))
    .where(
      and(
        eq(pedidoWeb.ventaId, ventaId),
        eq(pagoPasarela.tipo, "cobro"),
        eq(pagoPasarela.resultado, "pagado"),
      ),
    );
  if (!c) return null;
  // Lo ya devuelto por la pasarela de este cobro (pedido, mandado, fallido o hecho a mano).
  const [devuelto] = await db
    .select({ total: sql<string>`coalesce(sum(${pagoPasarela.monto}), 0)::text` })
    .from(pagoPasarela)
    .where(
      and(
        eq(pagoPasarela.tipo, "devolucion"),
        eq(pagoPasarela.proveedor, c.proveedor),
        eq(pagoPasarela.transaccionId, c.transaccionId),
      ),
    );
  const porDevolver = restar(monto(c.monto), monto(devuelto?.total ?? "0"));
  return { ...c, porDevolver };
}

const MENSAJE_EXCEDE_COBRO =
  "Lo devuelto por la pasarela pasaría lo cobrado: esta devolución queda como saldo de nota.";

/**
 * Desde cuándo corre el plazo: en una venta por chat, desde el despacho o la entrega del recojo
 * (antes la cliente no tiene la prenda). Un pedido que no salió se cancela, no se devuelve.
 */
async function fechaParaElPlazo(
  db: Ejecutor,
  v: { id: string; canal: string; fecha: Date },
): Promise<Date> {
  if (v.canal === "tienda") return v.fecha;
  const pedido = await pedidoDeLaVenta(db, v.id, v.canal);
  if (pedido?.estado !== "despachado" || pedido.despachadoEn === null) {
    throw new ErrorDeNegocio(
      "PEDIDO_NO_DESPACHADO",
      "El pedido todavía no salió: se cancela con reembolso, no se devuelve en tienda.",
    );
  }
  return pedido.despachadoEn;
}

/**
 * La línea de envío de una venta por chat (servicio, sin SKU), si queda por devolver. El envío
 * regalado por un cupón (S/ 0.00, P24 de `cupones.md`) no se devuelve: el comprobante no lo lleva
 * y una nota de crédito no admite una línea de S/ 0.00.
 */
async function lineaDeEnvio(db: Ejecutor, ventaId: string) {
  const [l] = await db
    .select({
      ventaLineaId: ventaLinea.id,
      total: ventaLinea.total,
      baseImponible: ventaLinea.baseImponible,
      igv: ventaLinea.igv,
      costoUnitario: ventaLinea.costoUnitario,
    })
    .from(ventaLinea)
    .where(and(eq(ventaLinea.ventaId, ventaId), eq(ventaLinea.tipo, "servicio")));
  if (!l || comparar(monto(l.total), monto("0")) <= 0) return null;
  const [devuelta] = await db
    .select({ id: devolucionLinea.id })
    .from(devolucionLinea)
    .where(eq(devolucionLinea.ventaLineaId, l.ventaLineaId))
    .limit(1);
  return devuelta ? null : l;
}

/** Lo que `calcularDevolucion` necesita de cada línea vendida. */
function aLineaVendida(l: Awaited<ReturnType<typeof leerLineasVendidas>>[number]): LineaVendida {
  return {
    ventaLineaId: l.ventaLineaId,
    cantidad: l.cantidad,
    total: l.total,
    baseImponible: l.baseImponible,
    igv: l.igv,
    afectacionIgv: l.afectacionIgv,
    costoUnitario: l.costoUnitario,
    admiteCambio: l.admiteCambio,
    descuentoMotivo: l.descuentoMotivo,
    devuelto: l.devuelto,
    esBolsa: l.esBolsa,
  };
}

/**
 * La vendedora registra la devolución con el PIN de quien puede devolver (revisión, punto 42).
 * Antes del PIN se revisa que esa persona pueda aprobar, para no gastar sus intentos; después,
 * de nuevo con sus datos al día.
 * Lanza `ErrorDeNegocio`: `APROBACION_REQUERIDA`, `APROBADOR_NO_EXISTE`, los de
 * `validarAprobadorDeDevolucion` y los del PIN.
 */
async function aprobadorConPin(
  solicitante: Actor,
  ambito: { cajaId: string; localId: string },
  pedido: { aprobadorId: string; pin: string } | null,
  ahora: Date,
  ip: string | null,
): Promise<Actor> {
  if (!pedido) {
    throw new ErrorDeNegocio(
      "APROBACION_REQUERIDA",
      "La devolución la aprueba la encargada con su PIN.",
    );
  }
  const candidato = await obtenerActor(pedido.aprobadorId);
  if (!candidato) throw new ErrorDeNegocio("APROBADOR_NO_EXISTE", "Ese usuario no existe.");
  const validar = (aprobador: Actor) => {
    validarAprobadorDeDevolucion({
      aprobador,
      solicitanteId: solicitante.id,
      localId: ambito.localId,
      ahora,
    });
  };
  validar(candidato);
  const aprobador = await verificarPinAprobador({
    aprobadorId: candidato.id,
    solicitanteId: solicitante.id,
    ambito,
    pin: pedido.pin,
    ip,
    ahora,
  });
  validar(aprobador);
  return aprobador;
}

/**
 * Busca una venta por su comprobante (serie y número, o escaneando el ticket) con lo que aún se
 * puede devolver por línea. Quien devuelve o vende en la tienda de la venta. No muestra costos.
 * Lanza `ErrorDeNegocio` `VENTA_NO_ENCONTRADA`.
 */
export async function buscarVentaParaDevolver(
  actor: Actor,
  datos: z.input<typeof esquemaComprobanteBuscado>,
): Promise<VentaParaDevolver> {
  const entrada = esquemaComprobanteBuscado.parse(datos);
  const db = obtenerDb();
  const [fila] = await db
    .select({
      ventaId: venta.id,
      localId: venta.localId,
      canal: venta.canal,
      estado: venta.estado,
      fecha: venta.fecha,
      total: venta.total,
      comprobanteId: comprobante.id,
      clienteNombre: comprobante.clienteNombre,
    })
    .from(comprobante)
    .innerJoin(venta, eq(venta.id, comprobante.ventaId))
    .where(
      and(eq(comprobante.serie, entrada.serie), eq(comprobante.correlativo, entrada.correlativo)),
    );
  const ahora = new Date();
  if (!fila) {
    throw new ErrorDeNegocio("VENTA_NO_ENCONTRADA", "No hay una venta con ese comprobante.");
  }
  if (fila.canal === "tienda") autorizarConsulta(actor, fila.localId, ahora);
  else autorizarConsultaDeChat(actor, ahora);
  const lineas = await leerLineasVendidas(db, fila.ventaId, fila.comprobanteId);
  const envio = fila.canal === "tienda" ? null : await lineaDeEnvio(db, fila.ventaId);
  const pagos = await db
    .selectDistinct({ medio: ventaPago.medioPago })
    .from(ventaPago)
    .where(and(eq(ventaPago.ventaId, fila.ventaId), isNull(ventaPago.reemplazadoEn)));
  const cobroWeb = fila.canal === "web" ? await cobroDeLaVentaWeb(db, fila.ventaId) : null;
  return {
    ventaId: fila.ventaId,
    localId: fila.localId,
    medios: pagos
      .map((p) => p.medio)
      .filter(
        (m): m is Exclude<MedioPago, "nota_credito" | "pasarela"> =>
          m !== "nota_credito" && m !== "pasarela",
      ),
    reembolsoPasarela: cobroWeb !== null && comparar(cobroWeb.porDevolver, monto("0")) > 0,
    estado: fila.estado,
    fecha: fila.fecha,
    comprobante: `${entrada.serie}-${String(entrada.correlativo)}`,
    total: fila.total,
    clienteNombre: fila.clienteNombre,
    // Las bolsas no se ofrecen: no se devuelven (bolsas.md, regla 7).
    lineas: await Promise.all(
      sinBolsas(lineas).map(async (l) => {
        const skuId = exigir(l.skuId, "Una línea de producto sin SKU.");
        const controlaSerie = await skuControlaSerie(db, skuId);
        return {
          ventaLineaId: l.ventaLineaId,
          skuId,
          descripcion: l.descripcion,
          cantidadVendida: l.cantidad,
          cantidadDevuelta: l.devuelto.cantidad,
          total: l.total,
          admiteCambio: l.admiteCambio,
          enLiquidacion: l.descuentoMotivo === "liquidacion",
          controlaSerie,
          seriesVendidas: controlaSerie ? await seriesVendidasDeLinea(db, l.ventaLineaId) : [],
        };
      }),
    ),
    canal: fila.canal,
    pedido: fila.canal === "tienda" ? null : await pedidoDeLaVenta(db, fila.ventaId, fila.canal),
    envio: envio ? { ventaLineaId: envio.ventaLineaId, total: envio.total } : null,
  };
}

/**
 * Ajusta la nota por el envío de una venta por chat: sin devolverlo, la devolución nunca es total
 * (el envío sigue sin devolverse); devolviéndolo (falla de la empresa), se suman sus montos.
 */
function conEnvio(
  c: ReturnType<typeof calcularDevolucion>,
  envio: { total: string; baseImponible: string; igv: string } | null,
  incluir: boolean,
) {
  const base = {
    tipo: c.tipo,
    motivoNota: c.motivoNota,
    total: c.total,
    baseImponible: c.baseImponible,
    igv: c.igv,
  };
  if (!envio) return base;
  if (!incluir) return { ...base, tipo: "parcial" as const, motivoNota: "07" as const };
  const suma = (a: string, b: string) => aTexto(sumar(monto(a), monto(b)));
  return {
    ...base,
    total: suma(c.total, envio.total),
    baseImponible: suma(c.baseImponible, envio.baseImponible),
    igv: suma(c.igv, envio.igv),
  };
}

const esquemaCotizacion = esquemaDevolucion.pick({
  ventaId: true,
  lineas: true,
  motivo: true,
  incluirEnvio: true,
});

/**
 * Lo que haría la devolución (monto de la nota, tipo y vencimiento del saldo) antes de
 * registrarla, con la misma regla. Las condiciones se dan por confirmadas: la pantalla las pide
 * aparte. Sin costos.
 * Lanza `ErrorDeNegocio`: `VENTA_NO_ENCONTRADA`, `VENTA_ANULADA` y los de `calcularDevolucion`.
 */
export async function cotizarDevolucion(
  actor: Actor,
  datos: z.input<typeof esquemaCotizacion>,
): Promise<DevolucionCotizada> {
  const entrada = esquemaCotizacion.parse(datos);
  const ahora = new Date();
  const db = obtenerDb();
  const [vendida] = await db
    .select({
      id: venta.id,
      localId: venta.localId,
      canal: venta.canal,
      estado: venta.estado,
      fecha: venta.fecha,
    })
    .from(venta)
    .where(eq(venta.id, entrada.ventaId));
  if (!vendida) throw new ErrorDeNegocio("VENTA_NO_ENCONTRADA", "No se encontró la venta.");
  if (vendida.canal === "tienda") autorizarConsulta(actor, vendida.localId, ahora);
  else autorizarConsultaDeChat(actor, ahora);
  if (entrada.incluirEnvio && entrada.motivo !== "falla") {
    throw new ErrorDeNegocio(
      "ENVIO_SOLO_POR_FALLA",
      "El envío solo se devuelve si el producto tiene una falla de la empresa.",
    );
  }
  if (vendida.estado === "anulada") {
    throw new ErrorDeNegocio("VENTA_ANULADA", "Esta venta está anulada: no tiene devolución.");
  }
  const original = await comprobanteDeVenta(db, vendida.id);
  const lineasVendidas = await leerLineasVendidas(db, vendida.id, original.id);
  const calculada = calcularDevolucion({
    fechaVenta: await fechaParaElPlazo(db, vendida),
    lineasVendidas: lineasVendidas.map(aLineaVendida),
    pedido: entrada.lineas,
    motivo: entrada.motivo,
    condicionesConfirmadas: true,
    ahora,
  });
  const envio = vendida.canal === "tienda" ? null : await lineaDeEnvio(db, vendida.id);
  const montos = conEnvio(calculada, envio, entrada.incluirEnvio === true);
  return {
    tipo: montos.tipo,
    total: montos.total,
    lineas: calculada.lineas.map(({ ventaLineaId, cantidad, total }) => ({
      ventaLineaId,
      cantidad,
      total,
    })),
    saldoVenceEn: calculada.saldoVenceEn,
  };
}

/**
 * Registra la devolución en la caja del equipo (de la tienda de la venta), con su turno abierto.
 * La nota de crédito sale de la serie 07 de la caja con la letra del comprobante original. El
 * total queda como saldo (vence en `saldoVenceEn`), salvo por falla con `reembolso`. La registra quien
 * tiene `ventas.devolver`, o la vendedora con el PIN de quien lo tiene (`aprobacion`; punto 42).
 * Lanza `ErrorDeNegocio`: `VENTA_NO_ENCONTRADA`, `VENTA_ANULADA`, `DEVOLUCION_OTRA_TIENDA`,
 * `SIN_SERIE` y los de `calcularDevolucion` y `validarReembolso`.
 */
export async function registrarDevolucion(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: DatosDevolucion,
  ip: string | null,
  /** Solo el seed de historial de demo pasa una fecha pasada. */
  ahora: Date = new Date(),
  /** Solo el servicio de garantías: la nota de crédito de un caso. */
  garantia?: DevolucionPorGarantia,
): Promise<DevolucionRegistrada> {
  const entrada = esquemaDevolucion.parse(datos);
  if ((entrada.aGarantia || garantia) && entrada.motivo !== "falla") {
    throw new ErrorDeNegocio(
      "MOTIVO_INVALIDO",
      "Solo lo devuelto por falla va al almacén de garantía.",
    );
  }
  if (entrada.incluirEnvio && entrada.motivo !== "falla") {
    throw new ErrorDeNegocio(
      "ENVIO_SOLO_POR_FALLA",
      "El envío solo se devuelve si el producto tiene una falla de la empresa.",
    );
  }
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  // El PIN se verifica en su propia transacción, antes de la devolución (como en la anulación).
  const aprobador = necesitaAprobadorParaDevolver(actor, equipo.localId, ahora)
    ? await aprobadorConPin(
        actor,
        { cajaId: equipo.cajaId, localId: equipo.localId },
        entrada.aprobacion ?? null,
        ahora,
        ip,
      )
    : null;

  return db.transaction(async (tx) => {
    const turno = await exigirTurnoParaVender(tx, equipo.cajaId, ahora);

    // La venta se bloquea: dos devoluciones de la misma venta se esperan.
    const [vendida] = await tx
      .select({
        id: venta.id,
        localId: venta.localId,
        canal: venta.canal,
        almacenId: venta.almacenId,
        estado: venta.estado,
        fecha: venta.fecha,
      })
      .from(venta)
      .where(eq(venta.id, entrada.ventaId))
      .for("update");
    if (!vendida) {
      throw new ErrorDeNegocio("VENTA_NO_ENCONTRADA", "No se encontró la venta.");
    }
    // Una venta por chat (del local virtual) se devuelve en la tienda de la caja (sección 14).
    if (vendida.canal === "tienda" && vendida.localId !== equipo.localId) {
      throw new ErrorDeNegocio(
        "DEVOLUCION_OTRA_TIENDA",
        "La devolución se hace en la tienda donde se compró.",
      );
    }
    if (vendida.estado === "anulada") {
      throw new ErrorDeNegocio("VENTA_ANULADA", "Esta venta está anulada: no tiene devolución.");
    }

    const original = await comprobanteDeVenta(tx, vendida.id);
    const lineasVendidas = await leerLineasVendidas(tx, vendida.id, original.id);
    const fechaPlazo = await fechaParaElPlazo(tx, vendida);
    const envio = vendida.canal === "tienda" ? null : await lineaDeEnvio(tx, vendida.id);
    if (entrada.incluirEnvio && !envio) {
      throw new ErrorDeNegocio("ENVIO_NO_DISPONIBLE", "Esta venta no tiene un envío por devolver.");
    }
    if (garantia) {
      await garantia.preparar(tx, {
        ventaId: vendida.id,
        localId: equipo.localId,
        lineas: entrada.lineas.map((l) => ({
          ventaLineaId: l.ventaLineaId,
          cantidad: l.cantidad,
          series: l.series ?? [],
        })),
      });
    }
    // La mercadería vuelve al almacén de la tienda donde se devuelve (en una venta por chat), o
    // al de garantía de esa tienda si va al proveedor (garantias.md 6.1).
    const almacenReingreso =
      garantia || entrada.aGarantia
        ? await almacenGarantia(tx, equipo.localId, actor.id)
        : vendida.canal === "tienda"
          ? vendida.almacenId
          : equipo.almacenId;
    const calculada = calcularDevolucion({
      porGarantia: garantia !== undefined,
      fechaVenta: fechaPlazo,
      lineasVendidas: lineasVendidas.map(aLineaVendida),
      pedido: entrada.lineas,
      motivo: entrada.motivo,
      condicionesConfirmadas: entrada.condicionesConfirmadas,
      ahora,
    });

    const reembolso = entrada.reembolso ?? null;
    // DW-11: el reembolso por la pasarela vuelve a la transacción del cobro de la venta web.
    let cobroWeb: Awaited<ReturnType<typeof cobroDeLaVentaWeb>> = null;
    if (reembolso?.medio === "pasarela") {
      cobroWeb = vendida.canal === "web" ? await cobroDeLaVentaWeb(tx, vendida.id) : null;
      if (!cobroWeb) {
        throw new ErrorDeNegocio(
          "MEDIO_REEMBOLSO_INVALIDO",
          "Solo una venta web cobrada por la pasarela se reembolsa por ella.",
        );
      }
    }
    if (reembolso) {
      const pagos = await tx
        .select({ medio: ventaPago.medioPago })
        .from(ventaPago)
        .where(and(eq(ventaPago.ventaId, vendida.id), isNull(ventaPago.reemplazadoEn)));
      validarReembolso({
        motivo: entrada.motivo,
        medio: reembolso.medio,
        mediosDeLaVenta: pagos.map((p) => p.medio),
        numeroOperacion: reembolso.numeroOperacion ?? null,
      });
      // El dinero de una venta por chat nunca pasó por esta caja: solo vuelve por el medio con
      // que se pagó (Yape o Plin), no en efectivo del turno.
      if (vendida.canal !== "tienda" && !pagos.some((p) => p.medio === reembolso.medio)) {
        throw new ErrorDeNegocio(
          "MEDIO_REEMBOLSO_INVALIDO",
          "Una venta por chat se reembolsa por el mismo medio con que se pagó.",
        );
      }
    }

    const montos = conEnvio(calculada, envio, entrada.incluirEnvio === true);
    // Migración 0041: varias devoluciones parciales por la pasarela, sin pasar lo cobrado. La base
    // lo vuelve a comprobar con el cobro bloqueado (trigger `pago_pasarela_devolucion_tope`).
    if (cobroWeb && comparar(monto(montos.total), cobroWeb.porDevolver) > 0) {
      throw new ErrorDeNegocio("REEMBOLSO_PASARELA_EXCEDE_COBRO", MENSAJE_EXCEDE_COBRO);
    }
    const porId = new Map(lineasVendidas.map((l) => [l.ventaLineaId, l]));
    const existencias = await bloquearExistencias(
      tx,
      calculada.lineas.map((l) => ({
        almacenId: almacenReingreso,
        skuId: exigir(porId.get(l.ventaLineaId)?.skuId, "Una línea devuelta no es de esta venta."),
      })),
    );
    const numero = await tomarCorrelativo(tx, {
      cajaId: equipo.cajaId,
      tipo: "07",
      letra: original.tipoDocumento === "01" ? "F" : "B",
      ahora,
    });

    const devolucionId = randomUUID();
    const reembolsoMedio = reembolso?.medio ?? null;
    const [creada] = await tx
      .insert(devolucion)
      .values({
        id: devolucionId,
        ventaId: vendida.id,
        almacenId: almacenReingreso,
        fecha: ahora,
        motivo: entrada.motivo,
        tipo: montos.tipo,
        condicionesConfirmadas: entrada.condicionesConfirmadas,
        saldoVenceEn: reembolso ? null : calculada.saldoVenceEn,
        reembolsoMedioPago: reembolsoMedio,
        reembolsoMonto: reembolso ? montos.total : null,
        reembolsoNumeroOperacion: cobroWeb
          ? cobroWeb.transaccionId
          : reembolso && reembolsoMedio !== "efectivo"
            ? (reembolso.numeroOperacion ?? null)
            : null,
        // El reembolso de una venta por chat no pasó por esta caja: no entra a su arqueo.
        turnoCajaId: reembolso && vendida.canal === "tienda" ? turno.id : null,
        baseImponible: montos.baseImponible,
        igv: montos.igv,
        total: montos.total,
        createdBy: actor.id,
      })
      .returning({ numero: devolucion.numero });
    if (!creada) throw new Error("No se creó la devolución.");

    let aprobacionId: string | null = null;
    if (aprobador) {
      const [aprobada] = await tx
        .insert(aprobacion)
        .values({
          tipo: "devolucion",
          estado: "aprobada",
          canal: "pin",
          cajaId: equipo.cajaId,
          solicitadoPor: actor.id,
          aprobadoPor: aprobador.id,
          motivo: entrada.motivo,
          ventaId: vendida.id,
          respondidaEn: ahora,
          fecha: ahora,
        })
        .returning({ id: aprobacion.id });
      if (!aprobada) throw new Error("No se creó la aprobación.");
      aprobacionId = aprobada.id;
    }

    const lineaIds = calculada.lineas.map(() => randomUUID());
    await tx.insert(devolucionLinea).values([
      ...calculada.lineas.map((l, i) => ({
        id: lineaIds[i],
        devolucionId,
        ventaLineaId: l.ventaLineaId,
        cantidad: l.cantidad,
        costoUnitario: l.costoUnitario,
        baseImponible: l.baseImponible,
        igv: l.igv,
        total: l.total,
        createdAt: ahora,
      })),
      ...(entrada.incluirEnvio && envio
        ? [
            {
              devolucionId,
              ventaLineaId: envio.ventaLineaId,
              cantidad: 1,
              costoUnitario: envio.costoUnitario,
              baseImponible: envio.baseImponible,
              igv: envio.igv,
              total: envio.total,
              createdAt: ahora,
            },
          ]
        : []),
    ]);

    const notaCreditoId = randomUUID();
    await tx.insert(comprobante).values({
      id: notaCreditoId,
      tipoDocumento: "07",
      serieId: numero.serieId,
      serie: numero.serie,
      correlativo: numero.correlativo,
      fechaEmision: diaEnLima(ahora),
      devolucionId,
      comprobanteReferenciaId: original.id,
      motivoNota: montos.motivoNota,
      clienteTipoDocumento: original.clienteTipoDocumento,
      clienteNumeroDocumento: original.clienteNumeroDocumento,
      clienteNombre: original.clienteNombre,
      clienteDireccion: original.clienteDireccion,
      baseImponible: montos.baseImponible,
      igv: montos.igv,
      total: montos.total,
      createdBy: actor.id,
    });
    const lineaDeEnvioOriginal =
      entrada.incluirEnvio && envio
        ? (
            await tx
              .select()
              .from(comprobanteLinea)
              .where(
                and(
                  eq(comprobanteLinea.comprobanteId, original.id),
                  isNull(comprobanteLinea.skuId),
                ),
              )
          )[0]
        : undefined;
    await tx.insert(comprobanteLinea).values([
      ...calculada.lineas.map((l) => {
        const vendidaLinea = porId.get(l.ventaLineaId);
        if (!vendidaLinea) throw new Error("Línea devuelta sin línea de venta.");
        return {
          comprobanteId: notaCreditoId,
          skuId: vendidaLinea.skuId,
          descripcion: vendidaLinea.descripcion,
          unidadMedida: vendidaLinea.unidadMedida,
          cantidad: l.cantidad,
          valorUnitario: vendidaLinea.valorUnitario,
          precioUnitario: vendidaLinea.precioUnitario,
          afectacionIgv: vendidaLinea.afectacionIgv,
          baseImponible: l.baseImponible,
          igv: l.igv,
          total: l.total,
          createdAt: ahora,
        };
      }),
      ...(lineaDeEnvioOriginal
        ? [
            {
              comprobanteId: notaCreditoId,
              skuId: null,
              descripcion: lineaDeEnvioOriginal.descripcion,
              unidadMedida: lineaDeEnvioOriginal.unidadMedida,
              cantidad: lineaDeEnvioOriginal.cantidad,
              valorUnitario: lineaDeEnvioOriginal.valorUnitario,
              precioUnitario: lineaDeEnvioOriginal.precioUnitario,
              afectacionIgv: lineaDeEnvioOriginal.afectacionIgv,
              baseImponible: lineaDeEnvioOriginal.baseImponible,
              igv: lineaDeEnvioOriginal.igv,
              total: lineaDeEnvioOriginal.total,
              createdAt: ahora,
            },
          ]
        : []),
    ]);

    // DW-11 y regla 9: la devolución por la pasarela se pide en la misma transacción, por lo
    // devuelto (una parcial de 89.90 son 8990 céntimos del cobro); la manda el worker.
    if (cobroWeb) {
      try {
        await tx.insert(pagoPasarela).values({
          proveedor: cobroWeb.proveedor,
          pedidoWebId: cobroWeb.pedidoWebId,
          tipo: "devolucion",
          transaccionId: cobroWeb.transaccionId,
          devolucionId,
          estado: "pendiente",
          monto: montos.total,
          moneda: cobroWeb.moneda,
          recibidoEn: ahora,
          createdAt: ahora,
          updatedAt: ahora,
        });
      } catch (error) {
        // Otra devolución del mismo cobro se confirmó mientras esta esperaba su candado: la
        // transacción se deshace entera (ni nota ni reingreso).
        if (esRestriccionViolada(error, "pago_pasarela_devolucion_tope")) {
          throw new ErrorDeNegocio("REEMBOLSO_PASARELA_EXCEDE_COBRO", MENSAJE_EXCEDE_COBRO);
        }
        throw error;
      }
    }

    // Las series que vuelven deben ser de esa venta (garantias.md 4.3, GS-14).
    const seriesDevueltas = new Map<string, string[]>();
    for (const l of entrada.lineas) {
      const vendidaLinea = porId.get(l.ventaLineaId);
      if (!vendidaLinea?.skuId || !(await skuControlaSerie(tx, vendidaLinea.skuId))) {
        if ((l.series?.length ?? 0) > 0) {
          throw new ErrorDeNegocio("SERIE_NO_APLICA", "Este producto no controla número de serie.");
        }
        continue;
      }
      seriesDevueltas.set(
        l.ventaLineaId,
        validarSeriesDeDevolucion(
          l.cantidad,
          l.series ?? [],
          await seriesVendidasDeLinea(tx, l.ventaLineaId),
        ),
      );
    }
    // Reingresa al costo de la venta, no al promedio de hoy (pos.md, sección 9).
    await registrarMovimientos(tx, {
      actorId: actor.id,
      existencias,
      fecha: ahora,
      movimientos: calculada.lineas.map((l, i) => ({
        almacenId: almacenReingreso,
        skuId: exigir(porId.get(l.ventaLineaId)?.skuId, "Una línea devuelta no es de esta venta."),
        pedido: {
          tipo: "ingreso_devolucion",
          cantidad: l.cantidad,
          costoUnitario: l.costoUnitario,
        },
        origen: {
          devolucionLineaId: exigir(lineaIds[i], "Falta el id de una línea de la devolución."),
        },
        series: seriesDevueltas.get(l.ventaLineaId),
      })),
    });
    await garantia?.cerrar(tx, { devolucionId, notaCreditoId, ahora });
    // GS-42: lo que la devolución por falla mandó al almacén de garantía sin caso queda registrado
    // para liquidarlo con el proveedor como la unidad de un caso (garantias.md 6.1 y 6.4).
    if (entrada.aGarantia && !garantia) {
      await tx.insert(garantiaUnidad).values(
        calculada.lineas.map((l, i) => ({
          localId: equipo.localId,
          devolucionLineaId: exigir(lineaIds[i], "Falta el id de una línea de la devolución."),
          ventaLineaId: l.ventaLineaId,
          skuId: exigir(
            porId.get(l.ventaLineaId)?.skuId,
            "Una línea devuelta no es de esta venta.",
          ),
          cantidad: l.cantidad,
          costoUnitario: l.costoUnitario,
          unidadEnGarantiaDesde: ahora,
          createdAt: ahora,
          updatedAt: ahora,
          createdBy: actor.id,
        })),
      );
    }

    // Puntos: revierte lo ganado por lo devuelto y regresa el canje de esas unidades (reglas 19-21).
    const puntos = await puntosAlDevolver(tx, { devolucionId, ahora, actorId: actor.id });

    await registrarAuditoria(tx, {
      usuarioId: aprobador?.id ?? actor.id,
      accion: "crear",
      entidad: "devolucion",
      entidadId: devolucionId,
      despues: {
        venta: `${original.serie}-${String(original.correlativo)}`,
        notaCredito: `${numero.serie}-${String(numero.correlativo)}`,
        motivo: entrada.motivo,
        tipo: montos.tipo,
        total: montos.total,
        reembolso: reembolsoMedio,
        ...(aprobador ? { solicitadoPor: actor.id, aprobacionId } : {}),
        lineas: calculada.lineas.map((l) => ({
          ventaLineaId: l.ventaLineaId,
          cantidad: l.cantidad,
        })),
        ...(puntos.revertidos > 0 || puntos.devueltos > 0 ? { puntos } : {}),
      },
      ip,
    });

    return {
      devolucionId,
      numero: creada.numero,
      notaCreditoId,
      serie: numero.serie,
      correlativo: numero.correlativo,
      tipo: montos.tipo,
      total: montos.total,
      saldoVenceEn: reembolso ? null : calculada.saldoVenceEn,
    };
  });
}
