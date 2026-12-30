// Nota de crédito impresa en la ticketera de 80 mm (docs/modulos/pos.md, sección 9; entrega C3b):
// el cliente se la lleva y la presenta (o la escanean) para usar su saldo. Aceptada por SUNAT,
// lleva su hash y su QR como el ticket (facturacion.md, E2b); si no, sale «SIN VALOR TRIBUTARIO».
import type { MotivoDevolucion, MotivoNotaCredito } from "./devolucion";
import { obtenerDb } from "@aspire/db";
import {
  comprobante,
  comprobanteLinea,
  devolucion,
  empresa,
  local,
  serie,
  caja,
  usuario,
  venta,
  ventaPago,
} from "@aspire/db/schema";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { aTexto, monto, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { MedioPago } from "./pagos";
import { sunatDelTicket, type Ticket } from "./servicio-ticket";

export interface HojaNotaCredito {
  notaCreditoId: string;
  empresa: {
    ruc: string;
    razonSocial: string;
    nombreComercial: string | null;
    direccionFiscal: string;
  } | null;
  local: { nombre: string; direccion: string };
  cajaNombre: string | null;
  numero: string;
  fecha: Date;
  /** El comprobante que modifica («B001-15») y su tipo. */
  referencia: { tipo: "01" | "03"; numero: string };
  /** Catálogo SUNAT 09: 06 devolución total, 07 devolución por ítem. */
  motivoNota: MotivoNotaCredito;
  motivo: MotivoDevolucion;
  cliente: { tipoDocumento: string; numeroDocumento: string; nombre: string };
  registro: string;
  lineas: { descripcion: string; cantidad: number; total: string }[];
  gravada: string;
  exonerada: string;
  inafecta: string;
  igv: string;
  total: string;
  /** El saldo para una compra en la tienda; `null` si se reembolsó (falla). */
  saldo: {
    venceEn: Date;
    usada: boolean;
    /** Se puede usar ahora: sin usar y antes de vencer. */
    vigente: boolean;
  } | null;
  reembolso: { medio: MedioPago; monto: string } | null;
  /** Su estado ante SUNAT; hash y QR como en el ticket (`sunatDelTicket`). */
  sunat: Ticket["sunat"];
}

/**
 * La nota de crédito de una devolución para imprimirla. Lo ve quien tiene `comprobantes.ver` en
 * la tienda de la venta; la vendedora, solo las emitidas hoy (las de su turno, como el ticket).
 * Lanza `ErrorDeNegocio`: `NOTA_NO_ENCONTRADA`, `NO_AUTORIZADO`.
 */
export async function leerHojaNotaCredito(
  actor: Actor,
  notaCreditoId: string,
): Promise<HojaNotaCredito> {
  const id = z.uuid().parse(notaCreditoId);
  const ahora = new Date();
  const db = obtenerDb();
  const original = alias(comprobante, "original");
  const registra = alias(usuario, "registra");
  const [n] = await db
    .select({
      id: comprobante.id,
      tipo: comprobante.tipoDocumento,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
      fechaEmision: comprobante.fechaEmision,
      motivoNota: comprobante.motivoNota,
      clienteTipoDocumento: comprobante.clienteTipoDocumento,
      clienteNumeroDocumento: comprobante.clienteNumeroDocumento,
      clienteNombre: comprobante.clienteNombre,
      igv: comprobante.igv,
      total: comprobante.total,
      estadoSunat: comprobante.estadoSunat,
      porDarDeBaja: comprobante.porDarDeBaja,
      codigoRespuesta: comprobante.codigoRespuesta,
      descripcionRespuesta: comprobante.descripcionRespuesta,
      hash: comprobante.hash,
      qrCadena: comprobante.qrCadena,
      clienteEmail: comprobante.clienteEmail,
      enviarAlCliente: comprobante.enviarAlCliente,
      originalTipo: original.tipoDocumento,
      originalSerie: original.serie,
      originalCorrelativo: original.correlativo,
      fecha: devolucion.fecha,
      motivo: devolucion.motivo,
      saldoVenceEn: devolucion.saldoVenceEn,
      reembolsoMedio: devolucion.reembolsoMedioPago,
      reembolsoMonto: devolucion.reembolsoMonto,
      // La tienda donde se registró la nota (la de su serie): en una venta por chat, la de la venta
      // es el local virtual y no sirve para saber quién la ve ni qué dirección lleva.
      localId: serie.localId,
      localNombre: local.nombre,
      localDireccion: local.direccion,
      cajaNombre: caja.nombre,
      registro: registra.name,
    })
    .from(comprobante)
    .innerJoin(devolucion, eq(devolucion.id, comprobante.devolucionId))
    .innerJoin(venta, eq(venta.id, devolucion.ventaId))
    .innerJoin(original, eq(original.id, comprobante.comprobanteReferenciaId))
    .innerJoin(registra, eq(registra.id, devolucion.createdBy))
    .innerJoin(serie, eq(serie.id, comprobante.serieId))
    .innerJoin(local, eq(local.id, serie.localId))
    .leftJoin(caja, eq(caja.id, serie.cajaId))
    .where(and(eq(comprobante.id, id), eq(comprobante.tipoDocumento, "07")));
  if (!n || !n.motivoNota) {
    throw new ErrorDeNegocio("NOTA_NO_ENCONTRADA", "No se encontró la nota de crédito.");
  }
  autorizar(actor, "comprobantes.ver", { localId: n.localId, ahora });
  if (actor.rol === "vendedora" && n.fechaEmision !== diaEnLima(ahora)) {
    throw new ErrorDeNegocio(
      "NOTA_NO_ENCONTRADA",
      "Solo ves las notas de crédito de hoy. Pídesela a la encargada.",
    );
  }

  const [lineas, [uso], [datosEmpresa]] = await Promise.all([
    db
      .select({
        descripcion: comprobanteLinea.descripcion,
        cantidad: comprobanteLinea.cantidad,
        afectacionIgv: comprobanteLinea.afectacionIgv,
        baseImponible: comprobanteLinea.baseImponible,
        total: comprobanteLinea.total,
      })
      .from(comprobanteLinea)
      .where(eq(comprobanteLinea.comprobanteId, n.id))
      .orderBy(asc(comprobanteLinea.createdAt), asc(comprobanteLinea.descripcion)),
    db
      .select({ id: ventaPago.id })
      .from(ventaPago)
      .where(eq(ventaPago.comprobanteId, n.id))
      .limit(1),
    db
      .select({
        ruc: empresa.ruc,
        razonSocial: empresa.razonSocial,
        nombreComercial: empresa.nombreComercial,
        direccionFiscal: empresa.direccionFiscal,
      })
      .from(empresa),
  ]);
  const basePor = (afectacion: string) =>
    aTexto(
      sumar(
        ...lineas.filter((l) => l.afectacionIgv === afectacion).map((l) => monto(l.baseImponible)),
      ),
    );

  return {
    notaCreditoId: n.id,
    empresa: datosEmpresa ?? null,
    local: { nombre: n.localNombre, direccion: n.localDireccion },
    cajaNombre: n.cajaNombre,
    numero: `${n.serie}-${String(n.correlativo)}`,
    fecha: n.fecha,
    referencia: {
      tipo: n.originalTipo as "01" | "03",
      numero: `${n.originalSerie}-${String(n.originalCorrelativo)}`,
    },
    motivoNota: n.motivoNota,
    motivo: n.motivo,
    cliente: {
      tipoDocumento: n.clienteTipoDocumento,
      numeroDocumento: n.clienteNumeroDocumento,
      nombre: n.clienteNombre,
    },
    registro: n.registro,
    lineas: lineas.map(({ descripcion, cantidad, total }) => ({ descripcion, cantidad, total })),
    gravada: basePor("10"),
    exonerada: basePor("20"),
    inafecta: basePor("30"),
    igv: n.igv,
    total: n.total,
    saldo: n.saldoVenceEn
      ? {
          venceEn: n.saldoVenceEn,
          usada: uso !== undefined,
          vigente: uso === undefined && ahora < n.saldoVenceEn,
        }
      : null,
    reembolso:
      n.reembolsoMedio && n.reembolsoMonto
        ? { medio: n.reembolsoMedio, monto: n.reembolsoMonto }
        : null,
    sunat: sunatDelTicket({ ...n, tipoDocumento: n.tipo }),
  };
}
