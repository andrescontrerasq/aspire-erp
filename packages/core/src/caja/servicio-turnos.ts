// Turno de caja (docs/modulos/pos.md, sección 4): abrir con el fondo contado y registrar los
// movimientos de efectivo. El cierre con arqueo llega en la entrega C4.
import { obtenerDb } from "@aspire/db";
import { movimientoCaja, turnoCaja, usuario } from "@aspire/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { autorizar, ErrorNoAutorizado, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { aTexto, comparar, monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { esUnicoDuplicado } from "../errores/bd";
import { validarApertura } from "./fondo";
import { exigirCajaDelEquipo, type CajaDelEquipo } from "./servicio-equipos";

const esquemaMonto = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, "Escribe un monto válido, por ejemplo 100.00.");

const esquemaTexto = (maximo: number) =>
  z
    .string()
    .trim()
    .max(maximo)
    .nullish()
    .transform((texto) => (texto ? texto : null));

const esquemaAbrir = z.object({
  fondoContado: esquemaMonto,
  observacion: esquemaTexto(300),
});

export interface TurnoAbierto {
  id: string;
  cajaId: string;
  abiertoPor: string;
  abiertoEn: Date;
  fondoInicial: string;
}

/** Abre el turno de la caja del equipo con el fondo contado. Una caja, un turno abierto. */
export async function abrirTurno(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: z.input<typeof esquemaAbrir>,
  ip: string | null,
  /** Solo el seed de historial de demo pasa una fecha pasada. */
  ahora: Date = new Date(),
): Promise<{ turnoId: string }> {
  const { fondoContado, observacion } = esquemaAbrir.parse(datos);
  try {
    return await obtenerDb().transaction(async (tx) => {
      const equipo = await exigirCajaDelEquipo(tx, tokenEquipo);
      autorizar(actor, "caja.abrir_cerrar", { localId: equipo.localId });
      const { diferencia } = validarApertura({
        fondoFijo: equipo.fondoFijo,
        contado: fondoContado,
        observacion,
      });
      const [turno] = await tx
        .insert(turnoCaja)
        .values({
          cajaId: equipo.cajaId,
          abiertoPor: actor.id,
          fondoInicial: aTexto(monto(fondoContado)),
          observacionApertura: observacion,
          abiertoEn: ahora,
        })
        .returning({ id: turnoCaja.id });
      if (!turno) throw new Error("No se pudo abrir el turno.");
      await registrarAuditoria(tx, {
        usuarioId: actor.id,
        accion: "crear",
        entidad: "turno_caja",
        entidadId: turno.id,
        despues: {
          cajaId: equipo.cajaId,
          equipoId: equipo.equipoId,
          fondoInicial: fondoContado,
          diferencia,
          observacion,
        },
        ip,
      });
      return { turnoId: turno.id };
    });
  } catch (error) {
    if (esUnicoDuplicado(error, "turno_un_abierto_por_caja")) {
      throw new ErrorDeNegocio(
        "TURNO_YA_ABIERTO",
        "Esta caja ya tiene un turno abierto: ciérralo antes de abrir otro.",
        { cause: error },
      );
    }
    throw error;
  }
}

/**
 * El turno abierto de la caja, o `null`. Con `bloquear`, lo bloquea en modo compartido hasta el
 * fin de la transacción: varias ventas a la vez sí, pero el cierre espera a que terminen.
 */
export async function turnoAbiertoDeCaja(
  db: Ejecutor,
  cajaId: string,
  opciones: { bloquear?: boolean } = {},
): Promise<TurnoAbierto | null> {
  const consulta = db
    .select({
      id: turnoCaja.id,
      cajaId: turnoCaja.cajaId,
      abiertoPor: turnoCaja.abiertoPor,
      abiertoEn: turnoCaja.abiertoEn,
      fondoInicial: turnoCaja.fondoInicial,
    })
    .from(turnoCaja)
    .where(and(eq(turnoCaja.cajaId, cajaId), eq(turnoCaja.estado, "abierto")));
  const [fila] = opciones.bloquear ? await consulta.for("share") : await consulta;
  return fila ?? null;
}

/** Si el turno se abrió otro día (en hora de Lima): se ve, pero ya no admite ventas. */
export function esTurnoDeOtroDia(abiertoEn: Date, ahora: Date): boolean {
  return diaEnLima(abiertoEn) !== diaEnLima(ahora);
}

/**
 * El turno en que se puede vender ahora, bloqueado en modo compartido. Lanza `SIN_TURNO` si no
 * hay turno abierto y `TURNO_DE_OTRO_DIA` si se abrió otro día.
 */
export async function exigirTurnoParaVender(
  db: Ejecutor,
  cajaId: string,
  ahora: Date,
): Promise<TurnoAbierto> {
  const turno = await turnoAbiertoDeCaja(db, cajaId, { bloquear: true });
  if (!turno) {
    throw new ErrorDeNegocio("SIN_TURNO", "La caja no tiene un turno abierto.");
  }
  if (esTurnoDeOtroDia(turno.abiertoEn, ahora)) {
    throw new ErrorDeNegocio(
      "TURNO_DE_OTRO_DIA",
      "El turno se abrió otro día: ciérralo y abre uno nuevo para vender.",
    );
  }
  return turno;
}

const esquemaMovimiento = z
  .object({
    tipo: z.enum(["ingreso", "egreso"]),
    monto: esquemaMonto.refine(
      (m) => comparar(monto(m), monto("0")) > 0,
      "El monto debe ser mayor que cero.",
    ),
    motivo: z.string().trim().min(1, "Escribe el motivo.").max(300),
    /** Egreso que va a la bóveda de la tienda (contabilidad.md §12.6, CB-18). */
    aBoveda: z.boolean().optional().default(false),
  })
  .refine((m) => !m.aBoveda || m.tipo === "egreso", {
    message: "Solo un egreso va a la bóveda.",
    path: ["aBoveda"],
  });

/** Retiro a bóveda o pago menor (egreso) e ingreso de sencillo, en el turno abierto. */
export async function registrarMovimientoCaja(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  datos: z.input<typeof esquemaMovimiento>,
  ip: string | null,
): Promise<{ movimientoId: string }> {
  const mov = esquemaMovimiento.parse(datos);
  return obtenerDb().transaction(async (tx) => {
    const equipo = await exigirCajaDelEquipo(tx, tokenEquipo);
    autorizar(actor, "caja.movimientos", { localId: equipo.localId });
    const turno = await turnoAbiertoDeCaja(tx, equipo.cajaId, { bloquear: true });
    if (!turno) throw new ErrorDeNegocio("SIN_TURNO", "La caja no tiene un turno abierto.");
    const [fila] = await tx
      .insert(movimientoCaja)
      .values({
        turnoCajaId: turno.id,
        tipo: mov.tipo,
        monto: aTexto(monto(mov.monto)),
        motivo: mov.motivo,
        aBoveda: mov.aBoveda,
        usuarioId: actor.id,
      })
      .returning({ id: movimientoCaja.id });
    if (!fila) throw new Error("No se pudo registrar el movimiento.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "movimiento_caja",
      entidadId: fila.id,
      despues: { turnoId: turno.id, ...mov },
      ip,
    });
    return { movimientoId: fila.id };
  });
}

export interface EstadoCaja {
  caja: Pick<
    CajaDelEquipo,
    "equipoId" | "cajaId" | "cajaNombre" | "equipoNombre" | "localId" | "localNombre" | "fondoFijo"
  >;
  turno: (TurnoAbierto & { deOtroDia: boolean }) | null;
}

/**
 * Para las pantallas del POS: la caja del equipo y su turno abierto. Basta con poder vender o
 * abrir caja en esa tienda.
 */
export async function consultarCaja(
  actor: Actor,
  tokenEquipo: string | null | undefined,
  ahora = new Date(),
): Promise<EstadoCaja> {
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  try {
    autorizar(actor, "ventas.vender", { localId: equipo.localId, ahora });
  } catch (error) {
    // La encargada que solo abre o cierra también ve el estado de la caja.
    if (!(error instanceof ErrorNoAutorizado)) throw error;
    autorizar(actor, "caja.abrir_cerrar", { localId: equipo.localId, ahora });
  }
  const turno = await turnoAbiertoDeCaja(db, equipo.cajaId);
  return {
    caja: {
      equipoId: equipo.equipoId,
      cajaId: equipo.cajaId,
      cajaNombre: equipo.cajaNombre,
      equipoNombre: equipo.equipoNombre,
      localId: equipo.localId,
      localNombre: equipo.localNombre,
      fondoFijo: equipo.fondoFijo,
    },
    turno: turno ? { ...turno, deOtroDia: esTurnoDeOtroDia(turno.abiertoEn, ahora) } : null,
  };
}

export interface MovimientoDelTurno {
  id: string;
  tipo: "ingreso" | "egreso";
  monto: string;
  motivo: string;
  /** Egreso que fue a la bóveda (CB-18). */
  aBoveda: boolean;
  usuario: string;
  fecha: Date;
}

/** Los movimientos de efectivo del turno abierto de la caja del equipo, del más reciente. */
export async function listarMovimientosDelTurno(
  actor: Actor,
  tokenEquipo: string | null | undefined,
): Promise<MovimientoDelTurno[]> {
  const db = obtenerDb();
  const equipo = await exigirCajaDelEquipo(db, tokenEquipo);
  autorizar(actor, "caja.movimientos", { localId: equipo.localId });
  const turno = await turnoAbiertoDeCaja(db, equipo.cajaId);
  if (!turno) return [];
  return db
    .select({
      id: movimientoCaja.id,
      tipo: movimientoCaja.tipo,
      monto: movimientoCaja.monto,
      motivo: movimientoCaja.motivo,
      aBoveda: movimientoCaja.aBoveda,
      usuario: usuario.name,
      fecha: movimientoCaja.createdAt,
    })
    .from(movimientoCaja)
    .innerJoin(usuario, eq(usuario.id, movimientoCaja.usuarioId))
    .where(eq(movimientoCaja.turnoCajaId, turno.id))
    .orderBy(desc(movimientoCaja.createdAt));
}
