// Ticket de la venta para la ticketera de 80 mm (docs/modulos/pos.md, secciones 6 y 9; entrega
// C2a). Desde el paso 8 (facturacion.md, sección 8, E1) lleva el estado ante SUNAT: aceptado u
// observado sale con QR y hash; en proceso, como constancia de pago.
import { obtenerDb } from "@aspire/db";
import {
  caja,
  comprobante,
  comprobanteLinea,
  empresa,
  local,
  puntosCanje,
  puntosMovimiento,
  turnoCaja,
  usuario,
  venta,
  numeroSerie,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { enmascararCorreo, estadoEnTicket, type EstadoEnTicket } from "../facturacion/comun";
import { aTexto, monto, multiplicar, restar, sumar } from "../dinero";
import { leerCupon } from "../cupones/servicio";
import { ErrorDeNegocio } from "../errores";
import { vePedidoDeVenta } from "../pedidos/acceso";
import type { MedioPago } from "./pagos";

/**
 * Política de cambios y devoluciones que va impresa en cada ticket (sección 9: si no se informa
 * antes de la compra, no se puede aplicar).
 * BORRADOR: el texto final se revisa con el contador antes del piloto (pregunta 13 de pos.md).
 */
export const POLITICA_TICKET: readonly string[] = [
  "Hasta 15 días desde la compra, con este comprobante.",
  "La prenda debe estar sin uso, con sus etiquetas y en su empaque.",
  "No se devuelve dinero: el monto queda como saldo para una sola compra en esta tienda, de igual o mayor valor, y vence a los 15 días.",
  "Sin cambio: medias, ropa interior y productos en liquidación.",
  "Producto con falla de fábrica: cambio, reparación o devolución del dinero, según ley.",
];

/**
 * La de una venta por chat: el plazo corre desde el despacho y el saldo vale en cualquier tienda
 * (pedidos-mensaje.md, sección 14, puntos 23 y 24).
 */
export const POLITICA_TICKET_CHAT: readonly string[] = POLITICA_TICKET.map((linea, i) => {
  if (i === 0) {
    return "Hasta 15 días desde el despacho, en cualquiera de nuestras tiendas, con este comprobante.";
  }
  return linea.replace("en esta tienda", "en cualquiera de nuestras tiendas");
});

export interface LineaTicket {
  /** ICBPER de una bolsa plástica, incluido en `total`; "0.00" si no lo es. */
  impuestoBolsas: string;
  descripcion: string;
  cantidad: number;
  /** Precio por unidad antes del descuento, con IGV. */
  precioUnitario: string;
  descuento: string;
  total: string;
  /** Las series vendidas en la línea (GS-P5: van en el ticket, no en el comprobante electrónico). */
  series: string[];
}

export interface PagoTicket {
  medio: MedioPago;
  monto: string;
  numeroOperacion: string | null;
  /** Solo en efectivo. */
  recibido: string | null;
  vuelto: string | null;
  /** Solo en `nota_credito`: la nota usada («B001-15»). */
  notaCredito: string | null;
}

export interface Ticket {
  ventaId: string;
  anulada: boolean;
  empresa: {
    ruc: string;
    razonSocial: string;
    nombreComercial: string | null;
    direccionFiscal: string;
  } | null;
  local: { nombre: string; direccion: string };
  /** `null` en una venta por chat o web: no pasa por una caja. */
  cajaNombre: string | null;
  comprobante: { tipo: "01" | "03"; serie: string; correlativo: number };
  fecha: Date;
  cliente: {
    tipoDocumento: string;
    numeroDocumento: string;
    nombre: string;
    direccion: string | null;
  };
  cobro: string;
  atendio: string;
  lineas: LineaTicket[];
  /** Base imponible por afectación del IGV, el IGV y el total. */
  gravada: string;
  exonerada: string;
  inafecta: string;
  igv: string;
  /** ICBPER de las bolsas plásticas, incluido en `total`; "0.00" si no hay. */
  impuestoBolsas: string;
  descuento: string;
  /** El código del cupón que dio descuento en la venta, si hubo. */
  cupon: string | null;
  /** «Canje de puntos» (puntos.md, regla 11): aparte de los descuentos. */
  canjePuntos: { puntos: number; monto: string } | null;
  /** Puntos que ganó la venta, si el cliente está inscrito. */
  puntosGanados: { puntos: number; disponibleDesde: Date } | null;
  total: string;
  pagos: PagoTicket[];
  politica: readonly string[];
  sunat: {
    estado: EstadoEnTicket;
    /** Solo aceptado u observado (o por dar de baja) y la boleta `por_informar`: lo impreso. */
    hash: string | null;
    qrCadena: string | null;
    /** El correo enmascarado (`a***@correo.pe`) si la cliente aceptó recibirlo. */
    correo: string | null;
  };
}

/**
 * El ticket de una venta. Lo ve quien tiene `comprobantes.ver` en la tienda de la venta; la
 * vendedora, solo los de un turno abierto (sección 11: las de su turno). El de una venta por chat
 * lo ve además quien ve su pedido (pedidos-mensaje.md, sección 17.2).
 */
export async function leerTicket(actor: Actor, ventaId: string): Promise<Ticket> {
  const id = z.uuid().parse(ventaId);
  const db = obtenerDb();
  const cobra = alias(usuario, "cobra");
  const atiende = alias(usuario, "atiende");
  const notaUsada = alias(comprobante, "nota_usada");
  const [v] = await db
    .select({
      id: venta.id,
      localId: venta.localId,
      estado: venta.estado,
      fecha: venta.fecha,
      descuento: venta.descuentoTotal,
      igv: venta.igv,
      impuestoBolsas: venta.impuestoBolsas,
      total: venta.total,
      turnoEstado: turnoCaja.estado,
      localNombre: local.nombre,
      localDireccion: local.direccion,
      cajaNombre: caja.nombre,
      cobra: cobra.name,
      atiende: atiende.name,
    })
    .from(venta)
    .leftJoin(turnoCaja, eq(turnoCaja.id, venta.turnoCajaId))
    .innerJoin(local, eq(local.id, venta.localId))
    .leftJoin(caja, eq(caja.id, venta.cajaId))
    .innerJoin(cobra, eq(cobra.id, venta.createdBy))
    .innerJoin(atiende, eq(atiende.id, venta.vendedoraId))
    .where(eq(venta.id, id));
  if (!v) throw new ErrorDeNegocio("VENTA_NO_EXISTE", "Esa venta no existe.");
  const porPedido = v.turnoEstado === null ? await vePedidoDeVenta(db, actor, id) : null;
  if (porPedido === null) {
    autorizar(actor, "comprobantes.ver", { localId: v.localId });
  } else if (!porPedido && localesPermitidos(actor, "comprobantes.ver") !== "todos") {
    throw new ErrorDeNegocio("VENTA_NO_EXISTE", "Esa venta no existe.");
  }
  if (actor.rol === "vendedora" && !porPedido && v.turnoEstado !== "abierto") {
    throw new ErrorDeNegocio(
      "VENTA_NO_EXISTE",
      "Solo ves los tickets del turno abierto. Pídeselo a la encargada.",
    );
  }

  const [c] = await db
    .select({
      id: comprobante.id,
      tipo: comprobante.tipoDocumento,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
      clienteTipoDocumento: comprobante.clienteTipoDocumento,
      clienteNumeroDocumento: comprobante.clienteNumeroDocumento,
      clienteNombre: comprobante.clienteNombre,
      clienteDireccion: comprobante.clienteDireccion,
      estadoSunat: comprobante.estadoSunat,
      porDarDeBaja: comprobante.porDarDeBaja,
      codigoRespuesta: comprobante.codigoRespuesta,
      descripcionRespuesta: comprobante.descripcionRespuesta,
      hash: comprobante.hash,
      qrCadena: comprobante.qrCadena,
      clienteEmail: comprobante.clienteEmail,
      enviarAlCliente: comprobante.enviarAlCliente,
    })
    .from(comprobante)
    .where(eq(comprobante.ventaId, id));
  if (!c || (c.tipo !== "01" && c.tipo !== "03")) {
    throw new Error("La venta no tiene su boleta o factura.");
  }
  const [lineas, pagos, [datosEmpresa]] = await Promise.all([
    db
      .select({
        descripcion: comprobanteLinea.descripcion,
        cantidad: comprobanteLinea.cantidad,
        precioUnitario: comprobanteLinea.precioUnitario,
        afectacionIgv: comprobanteLinea.afectacionIgv,
        baseImponible: comprobanteLinea.baseImponible,
        impuestoBolsas: comprobanteLinea.impuestoBolsas,
        total: comprobanteLinea.total,
        skuId: comprobanteLinea.skuId,
      })
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, c.id))
      .orderBy(asc(comprobanteLinea.createdAt), asc(comprobanteLinea.descripcion)),
    db
      .select({
        medio: ventaPago.medioPago,
        monto: ventaPago.monto,
        numeroOperacion: ventaPago.numeroOperacion,
        recibido: ventaPago.montoRecibido,
        vuelto: ventaPago.vuelto,
        notaSerie: notaUsada.serie,
        notaCorrelativo: notaUsada.correlativo,
      })
      .from(ventaPago)
      .leftJoin(notaUsada, eq(notaUsada.id, ventaPago.comprobanteId))
      // Un pago corregido (B3) se reemplaza por el nuevo: el ticket muestra el vigente.
      .where(and(eq(ventaPago.ventaId, id), isNull(ventaPago.reemplazadoEn)))
      .orderBy(asc(ventaPago.createdAt)),
    db
      .select({
        ruc: empresa.ruc,
        razonSocial: empresa.razonSocial,
        nombreComercial: empresa.nombreComercial,
        direccionFiscal: empresa.direccionFiscal,
      })
      .from(empresa),
  ]);

  const [conCupon] = await db
    .select({ cuponId: ventaLinea.cuponId })
    .from(ventaLinea)
    .where(and(eq(ventaLinea.ventaId, id), isNotNull(ventaLinea.cuponId)))
    .limit(1);
  const codigoCupon = conCupon?.cuponId ? (await leerCupon(db, conCupon.cuponId)).codigo : null;
  const [canje] = await db
    .select({ puntos: puntosCanje.puntos, monto: puntosCanje.monto })
    .from(puntosCanje)
    .where(eq(puntosCanje.ventaId, id));
  const [ganado] = await db
    .select({ puntos: puntosMovimiento.puntos, disponibleDesde: puntosMovimiento.disponibleDesde })
    .from(puntosMovimiento)
    .where(and(eq(puntosMovimiento.ventaId, id), eq(puntosMovimiento.tipo, "gana")));

  const seriesPorSku = new Map<string, string[]>();
  for (const f of await db
    .select({ skuId: ventaLinea.skuId, serie: numeroSerie.serie })
    .from(numeroSerie)
    .innerJoin(ventaLinea, eq(ventaLinea.id, numeroSerie.ventaLineaId))
    .where(eq(ventaLinea.ventaId, id))
    .orderBy(asc(numeroSerie.serie))) {
    if (f.skuId === null) continue;
    seriesPorSku.set(f.skuId, [...(seriesPorSku.get(f.skuId) ?? []), f.serie]);
  }

  const basePor = (afectacion: string) =>
    aTexto(
      sumar(
        ...lineas.filter((l) => l.afectacionIgv === afectacion).map((l) => monto(l.baseImponible)),
      ),
    );

  return {
    ventaId: v.id,
    anulada: v.estado === "anulada",
    empresa: datosEmpresa ?? null,
    local: { nombre: v.localNombre, direccion: v.localDireccion },
    cajaNombre: v.cajaNombre,
    comprobante: { tipo: c.tipo, serie: c.serie, correlativo: c.correlativo },
    fecha: v.fecha,
    cliente: {
      tipoDocumento: c.clienteTipoDocumento,
      numeroDocumento: c.clienteNumeroDocumento,
      nombre: c.clienteNombre,
      direccion: c.clienteDireccion,
    },
    cobro: v.cobra,
    atendio: v.atiende,
    lineas: lineas.map((l) => ({
      descripcion: l.descripcion,
      cantidad: l.cantidad,
      precioUnitario: l.precioUnitario,
      // El comprobante guarda el precio antes del descuento (B2): el descuento es la diferencia. El
      // ICBPER de una bolsa va en su total y no en su precio.
      descuento: aTexto(
        restar(
          multiplicar(monto(l.precioUnitario), monto(String(l.cantidad))),
          restar(monto(l.total), monto(l.impuestoBolsas)),
        ),
      ),
      impuestoBolsas: l.impuestoBolsas,
      total: l.total,
      series: l.skuId ? (seriesPorSku.get(l.skuId) ?? []) : [],
    })),
    gravada: basePor("10"),
    exonerada: basePor("20"),
    inafecta: basePor("30"),
    igv: v.igv,
    impuestoBolsas: v.impuestoBolsas,
    descuento: v.descuento,
    cupon: codigoCupon,
    canjePuntos: canje ?? null,
    puntosGanados: ganado ?? null,
    total: v.total,
    pagos: pagos.map(({ notaSerie, notaCorrelativo, ...p }) => ({
      ...p,
      notaCredito: notaSerie && notaCorrelativo ? `${notaSerie}-${String(notaCorrelativo)}` : null,
    })),
    politica: porPedido === null ? POLITICA_TICKET : POLITICA_TICKET_CHAT,
    sunat: sunatDelTicket({ ...c, tipoDocumento: c.tipo }),
  };
}

/**
 * Lo que el papel dice de SUNAT: hash y QR si se aceptó, o si es una boleta que espera el resumen
 * diario (facturacion.md, 2026-12-30). También lo usa la nota de crédito.
 */
export function sunatDelTicket(
  c: Parameters<typeof estadoEnTicket>[0] & {
    clienteEmail: string | null;
    enviarAlCliente: boolean;
  },
): Ticket["sunat"] {
  const estado = estadoEnTicket(c);
  const valido =
    c.estadoSunat === "aceptado" || c.estadoSunat === "observado" || estado === "por_informar";
  return {
    estado,
    hash: valido ? c.hash : null,
    qrCadena: valido ? c.qrCadena : null,
    correo: c.enviarAlCliente && c.clienteEmail ? enmascararCorreo(c.clienteEmail) : null,
  };
}
