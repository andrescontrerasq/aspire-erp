// Cierre del turno con arqueo ciego y reporte de cierre (docs/modulos/pos.md, sección 10;
// entrega C4a). Lo esperado nunca sale de aquí antes de cerrar: el arqueo es ciego.
import { obtenerDb } from "@aspire/db";
import {
  aprobacion,
  arqueo,
  caja,
  devolucion,
  local,
  movimientoCaja,
  turnoCaja,
  usuario,
  venta,
  ventaPago,
} from "@aspire/db/schema";
import { and, asc, eq, inArray, isNull, isNotNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { autorizar, ErrorNoAutorizado, type Actor } from "../acceso/permisos";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { aTexto, comparar, monto, restar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import {
  calcularArqueo,
  calcularEsperado,
  MEDIOS_ARQUEO,
  resumirTurno,
  type DatosResumenTurno,
  type FilaArqueo,
  type MedioArqueo,
  type ResumenTurno,
} from "./arqueo";
import { repartirEfectivoAlCerrar } from "./fondo";
import { exigirCajaDelEquipo } from "./servicio-equipos";

// Vacío es cero: si no se escribe nada en Yape y hubo ventas por Yape, sale como diferencia.
const esquemaContado = z
  .string()
  .trim()
  .regex(/^(\d{1,9}(\.\d{1,2})?)?$/, "Escribe un monto válido, por ejemplo 100.00.")
  .transform((texto) => (texto === "" ? "0" : texto));

const esquemaCierre = z.object({
  contado: z.object(
    Object.fromEntries(MEDIOS_ARQUEO.map((m) => [m, esquemaContado])) as Record<
      MedioArqueo,
      typeof esquemaContado
    >,
  ),
  observacion: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((texto) => (texto ? texto : null)),
});

export type DatosCierre = z.input<typeof esquemaCierre>;

/**
 * Ventas (con sus pagos vigentes: sin `reemplazado_en`), movimientos y reembolsos del turno.
 * Las anuladas vienen marcadas: no cuentan en lo esperado.
 */
async function datosDelTurno(db: Ejecutor, turnoId: string): Promise<DatosResumenTurno> {
  const ventas = await db
    .select({ id: venta.id, total: venta.total, estado: venta.estado })
    .from(venta)
    .where(eq(venta.turnoCajaId, turnoId));
  const pagos =
    ventas.length === 0
      ? []
      : await db
          .select({
            ventaId: ventaPago.ventaId,
            medio: ventaPago.medioPago,
            monto: ventaPago.monto,
          })
          .from(ventaPago)
          .where(
            and(
              inArray(
                ventaPago.ventaId,
                ventas.map((v) => v.id),
              ),
              isNull(ventaPago.reemplazadoEn),
            ),
          );
  const movimientos = await db
    .select({ tipo: movimientoCaja.tipo, monto: movimientoCaja.monto })
    .from(movimientoCaja)
    .where(eq(movimientoCaja.turnoCajaId, turnoId));
  const reembolsos = await db
    .select({ medio: devolucion.reembolsoMedioPago, monto: devolucion.reembolsoMonto })
    .from(devolucion)
    .where(and(eq(devolucion.turnoCajaId, turnoId), isNotNull(devolucion.reembolsoMedioPago)));

  return {
    ventas: ventas.map((v) => ({
      total: v.total,
      anulada: v.estado === "anulada",
      pagos: pagos.filter((p) => p.ventaId === v.id).map(({ medio, monto }) => ({ medio, monto })),
    })),
    movimientos,
    // La pasarela nunca devuelve desde un turno (solo la venta web, sin caja; ADR 0021).
    reembolsos: reembolsos.flatMap((r) =>
      r.medio && r.medio !== "pasarela" && r.monto ? [{ medio: r.medio, monto: r.monto }] : [],
    ),
  };
}

export interface ResultadoCierre {
  turnoId: string;
  filas: FilaArqueo[];
  hayDiferencia: boolean;
  fondoQueda: string;
  retiroBoveda: string;
  faltaFondo: boolean;
}

/**
 * Cierra el turno abierto de la caja del equipo con lo contado por cada medio (a ciegas).
 * Con diferencia y sin observación lanza `ErrorDiferenciaArqueo` (dice en qué medios, sin el
 * monto) y no guarda nada. Bloquea el turno en exclusiva: espera a las ventas, anulaciones y
 * devoluciones en curso, que lo bloquean en modo compartido. Las solicitudes remotas que
 * sigan pendientes en esta caja vencen.
 */
export async function cerrarTurno(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: DatosCierre,
  ip: string | null,
  ahora = new Date(),
): Promise<ResultadoCierre> {
  const { contado, observacion } = esquemaCierre.parse(datos);
  return obtenerDb().transaction(async (tx) => {
    const equipo = await exigirCajaDelEquipo(tx, tokenEquipo);
    autorizar(actor, "caja.abrir_cerrar", { localId: equipo.localId, ahora });
    const [turno] = await tx
      .select({ id: turnoCaja.id, fondoInicial: turnoCaja.fondoInicial })
      .from(turnoCaja)
      .where(and(eq(turnoCaja.cajaId, equipo.cajaId), eq(turnoCaja.estado, "abierto")))
      .for("update");
    if (!turno) {
      throw new ErrorDeNegocio("SIN_TURNO", "La caja no tiene un turno abierto.");
    }

    const delTurno = await datosDelTurno(tx, turno.id);
    const { esperado } = calcularEsperado({
      fondoInicial: turno.fondoInicial,
      pagos: delTurno.ventas.flatMap((v) =>
        v.pagos.map((p) => ({ ...p, ventaAnulada: v.anulada })),
      ),
      movimientos: delTurno.movimientos,
      reembolsos: delTurno.reembolsos,
    });
    const { filas, hayDiferencia } = calcularArqueo({ esperado, contado, observacion });
    const reparto = repartirEfectivoAlCerrar({
      fondoFijo: equipo.fondoFijo,
      contadoEfectivo: contado.efectivo,
    });

    await tx.insert(arqueo).values(
      filas.map((f) => ({
        turnoCajaId: turno.id,
        medioPago: f.medio,
        montoEsperado: f.esperado,
        montoContado: f.contado,
        diferencia: f.diferencia,
        observacion,
        createdBy: actor.id,
      })),
    );
    await tx
      .update(turnoCaja)
      .set({
        estado: "cerrado",
        cerradoPor: actor.id,
        // Nunca antes de la apertura: la app y la base no comparten reloj y la base guarda
        // microsegundos (check turno_cierre_despues_de_apertura).
        cerradoEn: sql`greatest(${ahora.toISOString()}::timestamptz, ${turnoCaja.abiertoEn})`,
        fondoQueda: reparto.fondoQueda,
        updatedAt: ahora,
      })
      .where(eq(turnoCaja.id, turno.id));
    await tx
      .update(aprobacion)
      .set({ estado: "vencida", updatedAt: ahora })
      .where(and(eq(aprobacion.cajaId, equipo.cajaId), eq(aprobacion.estado, "pendiente")));

    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "cerrar",
      entidad: "turno_caja",
      entidadId: turno.id,
      antes: { estado: "abierto" },
      despues: {
        estado: "cerrado",
        equipoId: equipo.equipoId,
        arqueo: filas,
        observacion,
        fondoQueda: reparto.fondoQueda,
        retiroBoveda: reparto.retiroBoveda,
      },
      ip,
    });

    return { turnoId: turno.id, filas, hayDiferencia, ...reparto };
  });
}

export interface ReporteCierre {
  turnoId: string;
  cajaNombre: string;
  localNombre: string;
  abiertoPor: string;
  abiertoEn: Date;
  fondoInicial: string;
  observacionApertura: string | null;
  cerradoPor: string;
  cerradoEn: Date;
  resumen: ResumenTurno;
  movimientos: { tipo: "ingreso" | "egreso"; monto: string; motivo: string; fecha: Date }[];
  arqueo: FilaArqueo[];
  observacion: string | null;
  hayDiferencia: boolean;
  fondoFijo: string;
  fondoQueda: string;
  retiroBoveda: string;
  faltaFondo: boolean;
}

/**
 * El reporte de cierre de un turno **cerrado** (con un turno abierto responde
 * `TURNO_ABIERTO`: lo esperado no se muestra antes de cerrar). Con `caja.abrir_cerrar` o
 * `reportes.ventas` en la tienda de la caja. Sin costos.
 */
export async function leerReporteCierre(
  actor: Actor,
  turnoId: string,
  ahora = new Date(),
): Promise<ReporteCierre> {
  const id = z.uuid().parse(turnoId);
  const db = obtenerDb();
  const abre = alias(usuario, "abre");
  const cierra = alias(usuario, "cierra");
  const [turno] = await db
    .select({
      id: turnoCaja.id,
      estado: turnoCaja.estado,
      localId: caja.localId,
      cajaNombre: caja.nombre,
      localNombre: local.nombre,
      fondoFijo: caja.fondoFijo,
      abiertoPor: abre.name,
      abiertoEn: turnoCaja.abiertoEn,
      fondoInicial: turnoCaja.fondoInicial,
      observacionApertura: turnoCaja.observacionApertura,
      cerradoPor: cierra.name,
      cerradoEn: turnoCaja.cerradoEn,
      fondoQueda: turnoCaja.fondoQueda,
    })
    .from(turnoCaja)
    .innerJoin(caja, eq(caja.id, turnoCaja.cajaId))
    .innerJoin(local, eq(local.id, caja.localId))
    .innerJoin(abre, eq(abre.id, turnoCaja.abiertoPor))
    .leftJoin(cierra, eq(cierra.id, turnoCaja.cerradoPor))
    .where(eq(turnoCaja.id, id));
  if (!turno) throw new ErrorDeNegocio("TURNO_NO_EXISTE", "No existe ese turno.");
  try {
    autorizar(actor, "caja.abrir_cerrar", { localId: turno.localId, ahora });
  } catch (error) {
    if (!(error instanceof ErrorNoAutorizado)) throw error;
    autorizar(actor, "reportes.ventas", { localId: turno.localId, ahora });
  }
  if (turno.estado !== "cerrado" || !turno.cerradoEn || !turno.cerradoPor || !turno.fondoQueda) {
    throw new ErrorDeNegocio(
      "TURNO_ABIERTO",
      "El turno sigue abierto: el reporte sale al cerrarlo.",
    );
  }

  const filas = await db
    .select({
      medio: arqueo.medioPago,
      esperado: arqueo.montoEsperado,
      contado: arqueo.montoContado,
      diferencia: arqueo.diferencia,
      observacion: arqueo.observacion,
    })
    .from(arqueo)
    .where(eq(arqueo.turnoCajaId, id));
  const arqueoOrdenado = MEDIOS_ARQUEO.flatMap((medio) => {
    const fila = filas.find((f) => f.medio === medio);
    return fila
      ? [{ medio, esperado: fila.esperado, contado: fila.contado, diferencia: fila.diferencia }]
      : [];
  });
  const contadoEfectivo = arqueoOrdenado.find((f) => f.medio === "efectivo")?.contado ?? "0.00";

  const movimientos = await db
    .select({
      tipo: movimientoCaja.tipo,
      monto: movimientoCaja.monto,
      motivo: movimientoCaja.motivo,
      fecha: movimientoCaja.createdAt,
    })
    .from(movimientoCaja)
    .where(eq(movimientoCaja.turnoCajaId, id))
    .orderBy(asc(movimientoCaja.createdAt));

  return {
    turnoId: turno.id,
    cajaNombre: turno.cajaNombre,
    localNombre: turno.localNombre,
    abiertoPor: turno.abiertoPor,
    abiertoEn: turno.abiertoEn,
    fondoInicial: turno.fondoInicial,
    observacionApertura: turno.observacionApertura,
    cerradoPor: turno.cerradoPor,
    cerradoEn: turno.cerradoEn,
    resumen: resumirTurno(await datosDelTurno(db, id)),
    movimientos,
    arqueo: arqueoOrdenado,
    observacion: filas.find((f) => f.observacion)?.observacion ?? null,
    hayDiferencia: arqueoOrdenado.some((f) => comparar(monto(f.diferencia), monto("0")) !== 0),
    fondoFijo: turno.fondoFijo,
    fondoQueda: turno.fondoQueda,
    retiroBoveda: aTexto(restar(monto(contadoEfectivo), monto(turno.fondoQueda))),
    faltaFondo: comparar(monto(turno.fondoQueda), monto(turno.fondoFijo)) < 0,
  };
}
