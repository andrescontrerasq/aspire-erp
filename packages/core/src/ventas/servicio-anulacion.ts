// Anulación de una venta y corrección del medio de pago (docs/modulos/pos.md, secciones 6 y 8;
// entrega B3). Las pide quien cobra en la caja y las aprueba con su PIN otra persona con
// `ventas.aprobar` (revisión, punto 26). El PIN se verifica en su propia transacción, antes de
// la operación (como en `aprobarConPin`).
// Orden de los candados: turno (compartido) → venta (o pago) → existencias (ADR 0010).
import { obtenerDb } from "@aspire/db";
import {
  aprobacion,
  comprobante,
  devolucion,
  venta,
  ventaLinea,
  ventaPago,
} from "@aspire/db/schema";
import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { autorizar, type Actor } from "../acceso/permisos";
import { obtenerActor, type ActorConDatos } from "../acceso/servicio";
import { verificarPinAprobador } from "../acceso/servicio-pin";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { puntosAlAnular } from "../puntos/servicio-venta";
import { exigirCajaDelEquipo, type CajaDelEquipo } from "../caja/servicio-equipos";
import { liberarUsoDeVentaAnulada } from "../cupones/servicio";
import { turnoAbiertoDeCaja } from "../caja/servicio-turnos";
import { ErrorDeNegocio, exigir } from "../errores";
import { bloquearExistencias, registrarMovimientos } from "../inventario/servicio-kardex";
import { seriesVendidasDeLinea } from "../series/servicio";
import { validarAnulacion, validarAprobadorDeVenta, validarCorreccionPago } from "./anulacion";

const esquemaPin = {
  aprobadorId: z.uuid(),
  pin: z.string().max(20),
  motivo: z.string().trim().min(1, "Escribe el motivo.").max(300),
};

const esquemaAnulacion = z.object({ ventaId: z.uuid(), ...esquemaPin });
export type DatosAnulacion = z.input<typeof esquemaAnulacion>;

const esquemaCorreccion = z.object({
  ventaPagoId: z.uuid(),
  medio: z.enum(["efectivo", "yape", "plin", "tarjeta", "transferencia"]),
  numeroOperacion: z.string().trim().max(40).nullish(),
  ...esquemaPin,
});
export type DatosCorreccionPago = z.input<typeof esquemaCorreccion>;

export interface VentaAnulada {
  ventaId: string;
  aprobacionId: string;
  /** El comprobante queda marcado para darlo de baja en el paso 8. */
  comprobanteId: string;
}

export interface PagoCorregido {
  ventaPagoId: string;
  reemplazaAId: string;
  aprobacionId: string;
}

/**
 * Revisa que el candidato pueda aprobar (sin gastar sus intentos), verifica su PIN y lo vuelve a
 * revisar con sus datos al día.
 */
async function aprobadorConPin(
  datos: {
    aprobadorId: string;
    pin: string;
    solicitanteId: string;
    cobradaPor: string;
    localId: string;
    cajaId: string;
    ahora: Date;
  },
  ip: string | null,
): Promise<ActorConDatos> {
  const candidato = await obtenerActor(datos.aprobadorId);
  if (!candidato) throw new ErrorDeNegocio("APROBADOR_NO_EXISTE", "Ese usuario no existe.");
  const validar = (aprobador: Actor) => {
    validarAprobadorDeVenta({
      aprobador,
      solicitanteId: datos.solicitanteId,
      cobradaPor: datos.cobradaPor,
      localId: datos.localId,
      ahora: datos.ahora,
    });
  };
  validar(candidato);
  const aprobador = await verificarPinAprobador({
    aprobadorId: candidato.id,
    solicitanteId: datos.solicitanteId,
    ambito: { cajaId: datos.cajaId, localId: datos.localId },
    pin: datos.pin,
    ip,
    ahora: datos.ahora,
  });
  validar(aprobador);
  return aprobador;
}

/** Quién cobró la venta y en qué tienda (antes del PIN, sin candados). */
async function datosDeVenta(db: Ejecutor, ventaId: string, equipo: CajaDelEquipo) {
  const [fila] = await db
    .select({ localId: venta.localId, cobradaPor: venta.createdBy })
    .from(venta)
    .where(eq(venta.id, ventaId));
  // Una venta sin quién la cobró es de la tienda web (ADR 0021): nunca es de esta caja.
  if (!fila || fila.localId !== equipo.localId || fila.cobradaPor === null) {
    throw new ErrorDeNegocio("VENTA_NO_ENCONTRADA", "No se encontró la venta en esta tienda.");
  }
  return { localId: fila.localId, cobradaPor: fila.cobradaPor };
}

/**
 * Anula una venta del turno abierto y del día: la venta queda `anulada` (por quien aprobó), el
 * stock vuelve con `ingreso_devolucion` al costo de cada línea, sus pagos dejan de contar en el
 * arqueo y el comprobante queda `por_dar_de_baja`.
 * Lanza `ErrorDeNegocio`: `VENTA_NO_ENCONTRADA`, los de `validarAprobadorDeVenta`, del PIN y de
 * `validarAnulacion`.
 */
export async function anularVenta(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: DatosAnulacion,
  ip: string | null,
): Promise<VentaAnulada> {
  const entrada = esquemaAnulacion.parse(datos);
  const ahora = new Date();
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "ventas.vender", { localId: equipo.localId, ahora });
  const previa = await datosDeVenta(db, entrada.ventaId, equipo);
  const aprobador = await aprobadorConPin(
    {
      aprobadorId: entrada.aprobadorId,
      pin: entrada.pin,
      solicitanteId: actor.id,
      cobradaPor: previa.cobradaPor,
      localId: equipo.localId,
      cajaId: equipo.cajaId,
      ahora,
    },
    ip,
  );

  return db.transaction(async (tx) => {
    const turno = await turnoAbiertoDeCaja(tx, equipo.cajaId, { bloquear: true });
    const [vendida] = await tx
      .select({
        id: venta.id,
        estado: venta.estado,
        turnoCajaId: venta.turnoCajaId,
        almacenId: venta.almacenId,
        fecha: venta.fecha,
        total: venta.total,
      })
      .from(venta)
      .where(eq(venta.id, entrada.ventaId))
      .for("update");
    if (!vendida) throw new ErrorDeNegocio("VENTA_NO_ENCONTRADA", "No se encontró la venta.");
    const [conNota] = await tx
      .select({ id: ventaPago.id })
      .from(ventaPago)
      .where(and(eq(ventaPago.ventaId, vendida.id), eq(ventaPago.medioPago, "nota_credito")))
      .limit(1);
    const [conDevolucion] = await tx
      .select({ id: devolucion.id })
      .from(devolucion)
      .where(eq(devolucion.ventaId, vendida.id))
      .limit(1);
    validarAnulacion({
      venta: {
        estado: vendida.estado,
        turnoCajaId: vendida.turnoCajaId,
        fecha: vendida.fecha,
        pagadaConNota: conNota !== undefined,
        conDevoluciones: conDevolucion !== undefined,
      },
      turnoAbiertoId: turno?.id ?? null,
      ahora,
    });

    const lineas = await tx
      .select({
        id: ventaLinea.id,
        skuId: ventaLinea.skuId,
        cantidad: ventaLinea.cantidad,
        costoUnitario: ventaLinea.costoUnitario,
      })
      .from(ventaLinea)
      .where(and(eq(ventaLinea.ventaId, vendida.id), isNotNull(ventaLinea.skuId)));
    const existencias = await bloquearExistencias(
      tx,
      lineas.map((l) => ({
        almacenId: vendida.almacenId,
        skuId: exigir(l.skuId, "Una línea de producto sin SKU."),
      })),
    );

    const [aprobada] = await tx
      .insert(aprobacion)
      .values({
        tipo: "anulacion",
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

    await tx
      .update(venta)
      .set({
        estado: "anulada",
        anuladaPor: aprobador.id,
        anuladaEn: ahora,
        motivoAnulacion: entrada.motivo,
        updatedAt: ahora,
      })
      .where(eq(venta.id, vendida.id));
    // La compra no existió: el uso del cupón vuelve (cupones.md P14) y los puntos ganados se
    // revierten y los usados se devuelven (puntos.md, regla 22).
    await liberarUsoDeVentaAnulada(tx, vendida.id, ahora);
    await puntosAlAnular(tx, { ventaId: vendida.id, ahora, actorId: aprobador.id });

    // El stock vuelve al costo de la venta, como en una devolución (pos.md, sección 8). Las series
    // de la venta vuelven solas (garantias.md 4.3, GS-15).
    const seriesPorLinea = new Map<string, string[]>();
    for (const l of lineas) seriesPorLinea.set(l.id, await seriesVendidasDeLinea(tx, l.id));
    await registrarMovimientos(tx, {
      actorId: actor.id,
      existencias,
      fecha: ahora,
      movimientos: lineas.map((l) => ({
        almacenId: vendida.almacenId,
        skuId: exigir(l.skuId, "Una línea de producto sin SKU."),
        pedido: {
          tipo: "ingreso_devolucion",
          cantidad: l.cantidad,
          costoUnitario: l.costoUnitario,
        },
        origen: { ventaLineaId: l.id },
        series: seriesPorLinea.get(l.id) ?? [],
      })),
    });

    const [marcado] = await tx
      .update(comprobante)
      .set({ porDarDeBaja: true, updatedAt: ahora })
      .where(eq(comprobante.ventaId, vendida.id))
      .returning({
        id: comprobante.id,
        serie: comprobante.serie,
        correlativo: comprobante.correlativo,
      });
    if (!marcado) throw new Error(`La venta ${vendida.id} no tiene comprobante.`);

    await registrarAuditoria(tx, {
      usuarioId: aprobador.id,
      accion: "anular",
      entidad: "venta",
      entidadId: vendida.id,
      antes: { estado: "completada" },
      despues: {
        estado: "anulada",
        comprobante: `${marcado.serie}-${String(marcado.correlativo)}`,
        total: vendida.total,
        motivo: entrada.motivo,
        solicitadoPor: actor.id,
        aprobacionId: aprobada.id,
      },
      ip,
    });

    return { ventaId: vendida.id, aprobacionId: aprobada.id, comprobanteId: marcado.id };
  });
}

/**
 * Corrige el medio de un pago del turno abierto: crea un pago nuevo por el mismo monto que
 * reemplaza al anterior (que queda con `reemplazado_en`). No cambia el comprobante: el medio de
 * pago no va en él.
 * Lanza `ErrorDeNegocio`: `PAGO_NO_ENCONTRADO`, los de `validarAprobadorDeVenta`, del PIN y de
 * `validarCorreccionPago`.
 */
export async function corregirMedioPago(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: DatosCorreccionPago,
  ip: string | null,
): Promise<PagoCorregido> {
  const entrada = esquemaCorreccion.parse(datos);
  const ahora = new Date();
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "ventas.vender", { localId: equipo.localId, ahora });
  const [previo] = await db
    .select({ ventaId: ventaPago.ventaId })
    .from(ventaPago)
    .where(eq(ventaPago.id, entrada.ventaPagoId));
  if (!previo) throw new ErrorDeNegocio("PAGO_NO_ENCONTRADO", "No se encontró el pago.");
  const previa = await datosDeVenta(db, previo.ventaId, equipo);
  const aprobador = await aprobadorConPin(
    {
      aprobadorId: entrada.aprobadorId,
      pin: entrada.pin,
      solicitanteId: actor.id,
      cobradaPor: previa.cobradaPor,
      localId: equipo.localId,
      cajaId: equipo.cajaId,
      ahora,
    },
    ip,
  );
  const numeroOperacion = entrada.medio === "efectivo" ? null : (entrada.numeroOperacion ?? null);

  return db.transaction(async (tx) => {
    const turno = await turnoAbiertoDeCaja(tx, equipo.cajaId, { bloquear: true });
    // Se bloquea solo el pago: dos correcciones del mismo pago se esperan y la segunda lo ve
    // reemplazado. (Drizzle escribe `FOR UPDATE OF` con el esquema, y PostgreSQL no lo acepta.)
    await tx
      .select({ id: ventaPago.id })
      .from(ventaPago)
      .where(eq(ventaPago.id, entrada.ventaPagoId))
      .for("update");
    const [pago] = await tx
      .select({
        id: ventaPago.id,
        ventaId: ventaPago.ventaId,
        medio: ventaPago.medioPago,
        monto: ventaPago.monto,
        reemplazadoEn: ventaPago.reemplazadoEn,
        estadoVenta: venta.estado,
        turnoCajaId: venta.turnoCajaId,
      })
      .from(ventaPago)
      .innerJoin(venta, eq(venta.id, ventaPago.ventaId))
      .where(eq(ventaPago.id, entrada.ventaPagoId));
    if (!pago) throw new ErrorDeNegocio("PAGO_NO_ENCONTRADO", "No se encontró el pago.");
    validarCorreccionPago({
      pago: {
        medio: pago.medio,
        reemplazado: pago.reemplazadoEn !== null,
        ventaAnulada: pago.estadoVenta === "anulada",
        turnoCajaId: pago.turnoCajaId,
      },
      turnoAbiertoId: turno?.id ?? null,
      nuevo: { medio: entrada.medio, numeroOperacion },
    });

    const [aprobada] = await tx
      .insert(aprobacion)
      .values({
        tipo: "correccion_pago",
        estado: "aprobada",
        canal: "pin",
        cajaId: equipo.cajaId,
        solicitadoPor: actor.id,
        aprobadoPor: aprobador.id,
        motivo: entrada.motivo,
        ventaId: pago.ventaId,
        respondidaEn: ahora,
        fecha: ahora,
      })
      .returning({ id: aprobacion.id });
    if (!aprobada) throw new Error("No se creó la aprobación.");

    await tx.update(ventaPago).set({ reemplazadoEn: ahora }).where(eq(ventaPago.id, pago.id));
    // En efectivo, lo recibido es el monto (el vuelto ya se dio al cobrar).
    const [nuevo] = await tx
      .insert(ventaPago)
      .values({
        ventaId: pago.ventaId,
        medioPago: entrada.medio,
        monto: pago.monto,
        numeroOperacion,
        montoRecibido: entrada.medio === "efectivo" ? pago.monto : null,
        vuelto: entrada.medio === "efectivo" ? "0" : null,
        reemplazaAId: pago.id,
        aprobacionId: aprobada.id,
        createdAt: ahora,
        createdBy: actor.id,
      })
      .returning({ id: ventaPago.id });
    if (!nuevo) throw new Error("No se creó el pago.");

    await registrarAuditoria(tx, {
      usuarioId: aprobador.id,
      accion: "modificar",
      entidad: "venta_pago",
      entidadId: nuevo.id,
      antes: { ventaPagoId: pago.id, medio: pago.medio, monto: pago.monto },
      despues: {
        medio: entrada.medio,
        monto: pago.monto,
        numeroOperacion,
        motivo: entrada.motivo,
        solicitadoPor: actor.id,
        aprobacionId: aprobada.id,
      },
      ip,
    });

    return { ventaPagoId: nuevo.id, reemplazaAId: pago.id, aprobacionId: aprobada.id };
  });
}
