// Ventas del turno abierto de la caja (docs/modulos/pos.md, secciones 6, 8 y 12, pantalla 5;
// entrega C3a): lista con lo que hace falta para dar el ticket de nuevo, anular y corregir el
// medio de pago. Nunca trae el costo.
import { obtenerDb } from "@aspire/db";
import { comprobante, devolucion, usuario, venta, ventaPago } from "@aspire/db/schema";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { estadoEnCaja, type EstadoEnCaja } from "../facturacion/comun";
import { autorizar, type Actor } from "../acceso/permisos";
import { exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { turnoAbiertoDeCaja } from "../caja/servicio-turnos";
import { esErrorDeNegocio } from "../errores";
import { validarAnulacion } from "./anulacion";
import { MEDIOS_PAGO, type MedioPago } from "./pagos";

export interface PagoDelTurno {
  id: string;
  medio: MedioPago;
  monto: string;
  numeroOperacion: string | null;
  /** Solo en `nota_credito`: la nota usada («B001-15»). */
  notaCredito: string | null;
  /** El pago reemplaza a otro (se corrigió el medio). */
  corregido: boolean;
}

export interface VentaDelTurno {
  ventaId: string;
  fecha: Date;
  comprobante: { tipo: "01" | "03"; numero: string; estado: EstadoEnCaja };
  clienteNombre: string;
  total: string;
  estado: "completada" | "anulada";
  cobro: string;
  atendio: string;
  /** Quién cobró (para no ofrecerla como aprobadora). */
  cobradaPor: string;
  /** Solo los pagos vigentes (sin los reemplazados). */
  pagos: PagoDelTurno[];
  conDevolucion: boolean;
  /** `null` si se puede anular; si no, por qué (el mensaje de `validarAnulacion`). */
  noAnulable: string | null;
}

export interface VentasDelTurno {
  turnoId: string | null;
  ventas: VentaDelTurno[];
}

/**
 * Las ventas del turno abierto de la caja del equipo, de la más reciente a la más antigua. Con
 * `comprobantes.ver` en la tienda de la caja (la vendedora, las de su turno: el turno abierto).
 * Sin turno abierto, la lista sale vacía.
 * Lanza `ErrorDeNegocio`: `EQUIPO_NO_VINCULADO`, `NO_AUTORIZADO`.
 */
export async function listarVentasDelTurno(
  actor: Actor,
  tokenEquipo: string | null | undefined,
): Promise<VentasDelTurno> {
  const ahora = new Date();
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "comprobantes.ver", { localId: equipo.localId, ahora });
  const turno = await turnoAbiertoDeCaja(db, equipo.cajaId);
  if (!turno) return { turnoId: null, ventas: [] };

  const cobra = alias(usuario, "cobra");
  const atiende = alias(usuario, "atiende");
  const filas = await db
    .select({
      id: venta.id,
      fecha: venta.fecha,
      estado: venta.estado,
      total: venta.total,
      turnoCajaId: venta.turnoCajaId,
      cobradaPor: venta.createdBy,
      cobro: cobra.name,
      atendio: atiende.name,
      tipo: comprobante.tipoDocumento,
      serie: comprobante.serie,
      correlativo: comprobante.correlativo,
      clienteNombre: comprobante.clienteNombre,
      estadoSunat: comprobante.estadoSunat,
      porDarDeBaja: comprobante.porDarDeBaja,
    })
    .from(venta)
    .innerJoin(comprobante, eq(comprobante.ventaId, venta.id))
    .innerJoin(cobra, eq(cobra.id, venta.createdBy))
    .innerJoin(atiende, eq(atiende.id, venta.vendedoraId))
    .where(eq(venta.turnoCajaId, turno.id))
    .orderBy(desc(venta.fecha));
  if (filas.length === 0) return { turnoId: turno.id, ventas: [] };

  const ids = filas.map((f) => f.id);
  const notaUsada = alias(comprobante, "nota_usada");
  const pagos = await db
    .select({
      id: ventaPago.id,
      ventaId: ventaPago.ventaId,
      medio: ventaPago.medioPago,
      monto: ventaPago.monto,
      numeroOperacion: ventaPago.numeroOperacion,
      reemplazaAId: ventaPago.reemplazaAId,
      creadoEn: ventaPago.createdAt,
      notaSerie: notaUsada.serie,
      notaCorrelativo: notaUsada.correlativo,
    })
    .from(ventaPago)
    .leftJoin(notaUsada, eq(notaUsada.id, ventaPago.comprobanteId))
    .where(and(inArray(ventaPago.ventaId, ids), isNull(ventaPago.reemplazadoEn)))
    .orderBy(asc(ventaPago.createdAt));
  const conDevolucion = new Set(
    (
      await db
        .selectDistinct({ ventaId: devolucion.ventaId })
        .from(devolucion)
        .where(inArray(devolucion.ventaId, ids))
    ).map((d) => d.ventaId),
  );

  const ventas = filas.map((f): VentaDelTurno => {
    // Los pagos de un cobro se guardan juntos: a igual hora, en el orden de los medios.
    const suyos = pagos
      .filter((p) => p.ventaId === f.id)
      .sort(
        (a, b) =>
          a.creadoEn.getTime() - b.creadoEn.getTime() ||
          MEDIOS_PAGO.indexOf(a.medio) - MEDIOS_PAGO.indexOf(b.medio),
      );
    const devuelta = conDevolucion.has(f.id);
    return {
      ventaId: f.id,
      fecha: f.fecha,
      comprobante: {
        tipo: f.tipo as "01" | "03",
        numero: `${f.serie}-${String(f.correlativo)}`,
        estado: estadoEnCaja(f.estadoSunat, f.porDarDeBaja),
      },
      clienteNombre: f.clienteNombre,
      total: f.total,
      estado: f.estado,
      cobro: f.cobro,
      atendio: f.atendio,
      // Las ventas del turno las cobró alguien (el join con quien cobró ya lo exige).
      cobradaPor: f.cobradaPor ?? "",
      pagos: suyos.map((p) => ({
        id: p.id,
        medio: p.medio,
        monto: p.monto,
        numeroOperacion: p.numeroOperacion,
        notaCredito:
          p.notaSerie && p.notaCorrelativo ? `${p.notaSerie}-${String(p.notaCorrelativo)}` : null,
        corregido: p.reemplazaAId !== null,
      })),
      conDevolucion: devuelta,
      noAnulable: motivoNoAnulable(
        {
          estado: f.estado,
          turnoCajaId: f.turnoCajaId,
          fecha: f.fecha,
          pagadaConNota: suyos.some((p) => p.medio === "nota_credito"),
          conDevoluciones: devuelta,
        },
        turno.id,
        ahora,
      ),
    };
  });
  return { turnoId: turno.id, ventas };
}

/** La misma regla de `anularVenta`: si no se puede, su mensaje. */
function motivoNoAnulable(
  datos: Parameters<typeof validarAnulacion>[0]["venta"],
  turnoAbiertoId: string,
  ahora: Date,
): string | null {
  try {
    validarAnulacion({ venta: datos, turnoAbiertoId, ahora });
    return null;
  } catch (error) {
    if (esErrorDeNegocio(error)) return error.message;
    throw error;
  }
}
