// Ficha de trabajador y asistencia por turno contra la base (docs/modulos/trabajador.md,
// entrega 10.2c). Las reglas puras están en `reglas.ts`. Datos personales (Ley 29733): el
// documento, el teléfono y el contacto de emergencia solo los ve `personal.datos_personales`, y
// no entran a la auditoría (solo se anota que cambiaron).
import { obtenerDb } from "@aspire/db";
import {
  asistenciaExcepcion,
  asistenciaExtra,
  cuenta,
  feriado,
  horario,
  horarioDia,
  local,
  marcaAsistencia,
  trabajador,
  usuario,
} from "@aspire/db/schema";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { autorizar, localesPermitidos, type Actor } from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria } from "../auditoria";
import { rangoLima } from "../auditoria/consulta";
import { cajaDelEquipo, exigirCajaDelEquipo } from "../caja/servicio-equipos";
import { ErrorDeNegocio } from "../errores";
import {
  calcularDia,
  refrigerioPorDefecto,
  resumenDelMes,
  tipoDeMarca,
  ultimoDiaParaCorregir,
  validarCorreccion,
  validarHorarioDia,
  validarMarca,
  VINCULOS_TRABAJADOR,
  type DiaCalculado,
  type DiaProgramado,
  type MarcaEfectiva,
  type ResumenMes,
  type TipoMarca,
} from "./reglas";

const MAX_INTENTOS_MARCA = 5;
const MINUTOS_BLOQUEO_MARCA = 15;
const MS_MINUTO = 60_000;

const fechaDia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida.");
const horaHHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida.");
const telefono = z
  .string()
  .trim()
  .regex(/^[0-9+ ]{6,20}$/, "Teléfono inválido.")
  .nullable();

// ═════════════════════════════════════════════════ Fichas (sección 4)

export const esquemaTrabajador = z
  .object({
    nombres: z.string().trim().min(3).max(120),
    tipoDocumento: z.enum(["1", "4"]),
    numeroDocumento: z.string().trim().toUpperCase(),
    telefono,
    emergenciaNombre: z.string().trim().min(2).max(120).nullable(),
    emergenciaTelefono: telefono,
    cargo: z.string().trim().min(2).max(60),
    localId: z.uuid(),
    vinculo: z.enum(VINCULOS_TRABAJADOR),
    jornadaSemanalHoras: z.number().int().min(1).max(48).default(48),
    fechaIngreso: fechaDia,
    usuarioId: z.uuid().nullable(),
  })
  .refine(
    (d) =>
      d.tipoDocumento === "1"
        ? /^\d{8}$/.test(d.numeroDocumento)
        : /^[A-Z0-9]{8,12}$/.test(d.numeroDocumento),
    { message: "Número de documento inválido.", path: ["numeroDocumento"] },
  );
export type DatosTrabajador = z.input<typeof esquemaTrabajador>;

/** Lo que va a la auditoría de una ficha: sin documento, teléfono ni contacto de emergencia. */
function fichaParaAuditoria(d: z.output<typeof esquemaTrabajador>) {
  return {
    nombres: d.nombres,
    cargo: d.cargo,
    localId: d.localId,
    vinculo: d.vinculo,
    jornadaSemanalHoras: d.jornadaSemanalHoras,
    fechaIngreso: d.fechaIngreso,
    usuarioId: d.usuarioId,
  };
}

async function exigirUsuarioLibre(
  tx: Pick<ReturnType<typeof obtenerDb>, "select">,
  usuarioId: string | null,
  trabajadorId: string | null,
): Promise<void> {
  if (usuarioId === null) return;
  const [u] = await tx.select({ id: usuario.id }).from(usuario).where(eq(usuario.id, usuarioId));
  if (!u) throw new ErrorDeNegocio("USUARIO_NO_EXISTE", "Ese usuario no existe.");
  const [otro] = await tx
    .select({ id: trabajador.id })
    .from(trabajador)
    .where(eq(trabajador.usuarioId, usuarioId));
  if (otro && otro.id !== trabajadorId) {
    throw new ErrorDeNegocio("USUARIO_CON_FICHA", "Ese usuario ya tiene una ficha de trabajador.");
  }
}

export async function crearTrabajador(
  actor: Actor,
  entrada: DatosTrabajador,
  ip: string | null,
): Promise<string> {
  autorizar(actor, "personal.fichas");
  const d = esquemaTrabajador.parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    await exigirUsuarioLibre(tx, d.usuarioId, null);
    const [creado] = await tx
      .insert(trabajador)
      .values({ ...d, createdBy: actor.id })
      .onConflictDoNothing()
      .returning({ id: trabajador.id });
    if (!creado) {
      throw new ErrorDeNegocio("DOCUMENTO_DUPLICADO", "Ya hay una ficha con ese documento.");
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "trabajador",
      entidadId: creado.id,
      despues: fichaParaAuditoria(d),
      ip,
    });
    return creado.id;
  });
}

export async function editarTrabajador(
  actor: Actor,
  trabajadorId: string,
  entrada: Omit<DatosTrabajador, "tipoDocumento" | "numeroDocumento">,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "personal.fichas");
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx
      .select()
      .from(trabajador)
      .where(eq(trabajador.id, trabajadorId))
      .for("update");
    if (!antes) throw new ErrorDeNegocio("TRABAJADOR_NO_EXISTE", "Ese trabajador no existe.");
    const d = esquemaTrabajador.parse({
      ...entrada,
      tipoDocumento: antes.tipoDocumento,
      numeroDocumento: antes.numeroDocumento,
    });
    await exigirUsuarioLibre(tx, d.usuarioId, trabajadorId);
    await tx
      .update(trabajador)
      .set({
        nombres: d.nombres,
        telefono: d.telefono,
        emergenciaNombre: d.emergenciaNombre,
        emergenciaTelefono: d.emergenciaTelefono,
        cargo: d.cargo,
        localId: d.localId,
        vinculo: d.vinculo,
        jornadaSemanalHoras: d.jornadaSemanalHoras,
        fechaIngreso: d.fechaIngreso,
        usuarioId: d.usuarioId,
        updatedAt: new Date(),
      })
      .where(eq(trabajador.id, trabajadorId));
    const personalesCambiaron =
      antes.telefono !== d.telefono ||
      antes.emergenciaNombre !== d.emergenciaNombre ||
      antes.emergenciaTelefono !== d.emergenciaTelefono;
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "trabajador",
      entidadId: trabajadorId,
      antes: fichaParaAuditoria({
        ...antes,
        emergenciaNombre: null,
        telefono: null,
        emergenciaTelefono: null,
      }),
      despues: { ...fichaParaAuditoria(d), datosPersonalesCambiados: personalesCambiaron },
      ip,
    });
  });
}

/** Cese: deja de marcar desde el día siguiente y su usuario vence ese día (sección 4). */
export async function cesarTrabajador(
  actor: Actor,
  trabajadorId: string,
  entrada: { fechaCese: string; motivo: string },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "personal.fichas");
  const d = z
    .object({ fechaCese: fechaDia, motivo: z.string().trim().min(3).max(200) })
    .parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const [t] = await tx
      .select()
      .from(trabajador)
      .where(eq(trabajador.id, trabajadorId))
      .for("update");
    if (!t) throw new ErrorDeNegocio("TRABAJADOR_NO_EXISTE", "Ese trabajador no existe.");
    if (d.fechaCese < t.fechaIngreso) {
      throw new ErrorDeNegocio("CESE_ANTES_DEL_INGRESO", "El cese no puede ser antes del ingreso.");
    }
    await tx
      .update(trabajador)
      .set({ fechaCese: d.fechaCese, motivoCese: d.motivo, updatedAt: new Date() })
      .where(eq(trabajador.id, trabajadorId));
    if (t.usuarioId) {
      const [u] = await tx
        .select({ vigenteHasta: usuario.vigenteHasta })
        .from(usuario)
        .where(eq(usuario.id, t.usuarioId));
      if (u && (u.vigenteHasta === null || u.vigenteHasta > d.fechaCese)) {
        await tx
          .update(usuario)
          .set({ vigenteHasta: d.fechaCese, updatedAt: new Date() })
          .where(eq(usuario.id, t.usuarioId));
        await registrarAuditoria(tx, {
          usuarioId: actor.id,
          accion: "modificar",
          entidad: "usuario",
          entidadId: t.usuarioId,
          antes: { vigenteHasta: u.vigenteHasta },
          despues: { vigenteHasta: d.fechaCese, motivo: "cese del trabajador" },
          ip,
        });
      }
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "desactivar",
      entidad: "trabajador",
      entidadId: trabajadorId,
      despues: d,
      ip,
    });
  });
}

/** Reingreso: la misma ficha con una nueva fecha de ingreso; el periodo anterior queda en la auditoría. */
export async function reingresarTrabajador(
  actor: Actor,
  trabajadorId: string,
  fechaIngreso: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "personal.fichas");
  const fecha = fechaDia.parse(fechaIngreso);
  await obtenerDb().transaction(async (tx) => {
    const [t] = await tx
      .select()
      .from(trabajador)
      .where(eq(trabajador.id, trabajadorId))
      .for("update");
    if (!t) throw new ErrorDeNegocio("TRABAJADOR_NO_EXISTE", "Ese trabajador no existe.");
    if (t.fechaCese === null || fecha <= t.fechaCese) {
      throw new ErrorDeNegocio(
        "REINGRESO_INVALIDO",
        "Solo reingresa quien cesó, con una fecha posterior al cese.",
      );
    }
    await tx
      .update(trabajador)
      .set({ fechaIngreso: fecha, fechaCese: null, motivoCese: null, updatedAt: new Date() })
      .where(eq(trabajador.id, trabajadorId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "reactivar",
      entidad: "trabajador",
      entidadId: trabajadorId,
      antes: { fechaIngreso: t.fechaIngreso, fechaCese: t.fechaCese, motivoCese: t.motivoCese },
      despues: { fechaIngreso: fecha },
      ip,
    });
  });
}

const esquemaPinAsistencia = z.string().regex(/^\d{6}$/, "El PIN tiene 6 dígitos.");

/** El admin da un PIN de asistencia a quien no tiene usuario; se cambia en su primera marca. */
export async function definirPinAsistencia(
  actor: Actor,
  trabajadorId: string,
  pin: string,
  ip: string | null,
): Promise<void> {
  autorizar(actor, "personal.fichas");
  const hash = await hashPassword(esquemaPinAsistencia.parse(pin));
  await obtenerDb().transaction(async (tx) => {
    const filas = await tx
      .update(trabajador)
      .set({
        pinAsistenciaHash: hash,
        debeCambiarPin: true,
        intentosFallidos: 0,
        bloqueadoHasta: null,
        updatedAt: new Date(),
      })
      .where(eq(trabajador.id, trabajadorId))
      .returning({ id: trabajador.id });
    if (filas.length === 0) {
      throw new ErrorDeNegocio("TRABAJADOR_NO_EXISTE", "Ese trabajador no existe.");
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "trabajador",
      entidadId: trabajadorId,
      despues: { pinDeAsistencia: "definido" },
      ip,
    });
  });
}

export interface FichaTrabajador {
  id: string;
  nombres: string;
  cargo: string;
  localId: string;
  local: string;
  vinculo: (typeof VINCULOS_TRABAJADOR)[number];
  jornadaSemanalHoras: number;
  fechaIngreso: string;
  fechaCese: string | null;
  motivoCese: string | null;
  usuarioId: string | null;
  /** Casilla «comisiona» (comisiones.md, sección 4). */
  comisiona: boolean;
  /** Solo con `personal.datos_personales` (AS-30); si no, nulo. */
  datosPersonales: {
    tipoDocumento: "1" | "4";
    numeroDocumento: string;
    telefono: string | null;
    emergenciaNombre: string | null;
    emergenciaTelefono: string | null;
  } | null;
}

function puedeEn(
  actor: Actor,
  accion: Parameters<typeof localesPermitidos>[1],
  localId: string,
  ahora: Date,
) {
  const a = localesPermitidos(actor, accion, ahora);
  return a === "todos" || a.includes(localId);
}

/** La ficha: la ven quien gestiona fichas, quien ve datos personales y quien ve la asistencia de esa tienda. */
export async function verTrabajador(
  actor: Actor,
  trabajadorId: string,
  ahora: Date = new Date(),
): Promise<FichaTrabajador | null> {
  const [t] = await obtenerDb()
    .select({ t: trabajador, local: local.codigo })
    .from(trabajador)
    .innerJoin(local, eq(local.id, trabajador.localId))
    .where(eq(trabajador.id, trabajadorId));
  if (!t) return null;
  const f = t.t;
  const vePersonales = puedeEn(actor, "personal.datos_personales", f.localId, ahora);
  if (
    !vePersonales &&
    !puedeEn(actor, "personal.fichas", f.localId, ahora) &&
    !puedeEn(actor, "personal.asistencia", f.localId, ahora) &&
    f.usuarioId !== actor.id
  ) {
    autorizar(actor, "personal.asistencia", { localId: f.localId, ahora });
  }
  return {
    id: f.id,
    nombres: f.nombres,
    cargo: f.cargo,
    localId: f.localId,
    local: t.local,
    vinculo: f.vinculo,
    jornadaSemanalHoras: f.jornadaSemanalHoras,
    fechaIngreso: f.fechaIngreso,
    fechaCese: f.fechaCese,
    motivoCese: f.motivoCese,
    usuarioId: f.usuarioId,
    comisiona: f.comisiona,
    datosPersonales: vePersonales
      ? {
          tipoDocumento: f.tipoDocumento,
          numeroDocumento: f.numeroDocumento,
          telefono: f.telefono,
          emergenciaNombre: f.emergenciaNombre,
          emergenciaTelefono: f.emergenciaTelefono,
        }
      : null,
  };
}

// ═════════════════════════════════════════════════ Feriados (AS-P9)

export async function guardarFeriado(
  actor: Actor,
  entrada: { dia: string; nombre: string },
  ip: string | null,
): Promise<string> {
  autorizar(actor, "personal.fichas");
  const d = z.object({ dia: fechaDia, nombre: z.string().trim().min(3).max(80) }).parse(entrada);
  return obtenerDb().transaction(async (tx) => {
    const [f] = await tx
      .insert(feriado)
      .values({ ...d, createdBy: actor.id })
      .onConflictDoNothing()
      .returning({ id: feriado.id });
    if (!f) throw new ErrorDeNegocio("FERIADO_DUPLICADO", "Ese día ya es feriado.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "feriado",
      entidadId: f.id,
      despues: d,
      ip,
    });
    return f.id;
  });
}

export async function cambiarFeriado(
  actor: Actor,
  feriadoId: string,
  entrada: { nombre: string; activo: boolean },
  ip: string | null,
): Promise<void> {
  autorizar(actor, "personal.fichas");
  const d = z
    .object({ nombre: z.string().trim().min(3).max(80), activo: z.boolean() })
    .parse(entrada);
  await obtenerDb().transaction(async (tx) => {
    const [antes] = await tx.select().from(feriado).where(eq(feriado.id, feriadoId)).for("update");
    if (!antes) throw new ErrorDeNegocio("FERIADO_NO_EXISTE", "Ese feriado no existe.");
    await tx
      .update(feriado)
      .set({ ...d, updatedAt: new Date() })
      .where(eq(feriado.id, feriadoId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "feriado",
      entidadId: feriadoId,
      antes: { nombre: antes.nombre, activo: antes.activo },
      despues: d,
      ip,
    });
  });
}

// ═════════════════════════════════════════════════ Horarios (sección 5.1)

const esquemaDiaHorario = z.object({
  diaSemana: z.number().int().min(1).max(7),
  localId: z.uuid(),
  entrada: horaHHMM,
  salida: horaHHMM,
  /** Sin dato, el por defecto (45 en turnos de más de 6 h). */
  refrigerioMinutos: z.number().int().min(0).max(240).nullish(),
});

export const esquemaHorario = z.object({
  vigenteDesde: fechaDia,
  dias: z
    .array(esquemaDiaHorario)
    .max(7)
    .refine((d) => new Set(d.map((x) => x.diaSemana)).size === d.length, "Un día repetido."),
});

async function trabajadorParaGestionar(trabajadorId: string) {
  const [t] = await obtenerDb().select().from(trabajador).where(eq(trabajador.id, trabajadorId));
  if (!t) throw new ErrorDeNegocio("TRABAJADOR_NO_EXISTE", "Ese trabajador no existe.");
  return t;
}

/**
 * Un horario nuevo desde una fecha: hoy o después (los meses pasados conservan el suyo); el
 * primero puede empezar en la fecha de ingreso.
 */
export async function guardarHorario(
  actor: Actor,
  trabajadorId: string,
  entrada: z.input<typeof esquemaHorario>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<string> {
  const d = esquemaHorario.parse(entrada);
  const t = await trabajadorParaGestionar(trabajadorId);
  autorizar(actor, "personal.horarios", { localId: t.localId, ahora });
  for (const dia of d.dias) autorizar(actor, "personal.horarios", { localId: dia.localId, ahora });
  const dias = d.dias.map((x) => {
    const refrigerioMinutos = x.refrigerioMinutos ?? refrigerioPorDefecto(x.entrada, x.salida);
    validarHorarioDia({ entrada: x.entrada, salida: x.salida, refrigerioMinutos });
    return { ...x, refrigerioMinutos };
  });
  return obtenerDb().transaction(async (tx) => {
    await tx
      .select({ id: trabajador.id })
      .from(trabajador)
      .where(eq(trabajador.id, trabajadorId))
      .for("update");
    const [previo] = await tx
      .select({ id: horario.id })
      .from(horario)
      .where(and(eq(horario.trabajadorId, trabajadorId), isNull(horario.anuladoEn)))
      .limit(1);
    const minimo = previo ? diaEnLima(ahora) : t.fechaIngreso;
    if (d.vigenteDesde < minimo) {
      throw new ErrorDeNegocio(
        "HORARIO_EN_EL_PASADO",
        "Un horario nuevo empieza hoy o después: los días pasados conservan el suyo.",
      );
    }
    const [h] = await tx
      .insert(horario)
      .values({ trabajadorId, vigenteDesde: d.vigenteDesde, createdBy: actor.id })
      .onConflictDoNothing()
      .returning({ id: horario.id });
    if (!h) {
      throw new ErrorDeNegocio(
        "HORARIO_YA_EXISTE",
        "Ya hay un horario desde ese día: anúlalo antes o elige otra fecha.",
      );
    }
    if (dias.length > 0) {
      await tx.insert(horarioDia).values(dias.map((x) => ({ ...x, horarioId: h.id })));
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "horario",
      entidadId: h.id,
      despues: { trabajadorId, vigenteDesde: d.vigenteDesde, dias },
      ip,
    });
    return h.id;
  });
}

/** Solo un horario que aún no empieza. */
export async function anularHorario(
  actor: Actor,
  horarioId: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  await obtenerDb().transaction(async (tx) => {
    const [h] = await tx
      .select({ h: horario, localId: trabajador.localId })
      .from(horario)
      .innerJoin(trabajador, eq(trabajador.id, horario.trabajadorId))
      .where(eq(horario.id, horarioId))
      .for("update", { of: horario });
    if (!h) throw new ErrorDeNegocio("HORARIO_NO_EXISTE", "Ese horario no existe.");
    autorizar(actor, "personal.horarios", { localId: h.localId, ahora });
    if (h.h.anuladoEn || h.h.vigenteDesde <= diaEnLima(ahora)) {
      throw new ErrorDeNegocio(
        "HORARIO_YA_EMPEZO",
        "Solo se anula un horario que aún no empieza: carga uno nuevo desde mañana.",
      );
    }
    await tx
      .update(horario)
      .set({ anuladoEn: ahora, anuladoPor: actor.id })
      .where(eq(horario.id, horarioId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "horario",
      entidadId: horarioId,
      ip,
    });
  });
}

export const TIPOS_CAMBIO_DE_DIA = [
  "descanso",
  "turno",
  "vacaciones",
  "licencia_con_goce",
  "licencia_sin_goce",
  "licencia_salud",
  "feriado_no_laborable",
] as const;

export const esquemaCambioDeDia = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("turno"),
    dia: fechaDia,
    localId: z.uuid(),
    entrada: horaHHMM,
    salida: horaHHMM,
    refrigerioMinutos: z.number().int().min(0).max(240).nullish(),
    nota: z.string().trim().max(200).nullish(),
  }),
  z.object({
    tipo: z.enum(TIPOS_CAMBIO_DE_DIA.filter((t) => t !== "turno") as [string, ...string[]]),
    dia: fechaDia,
    nota: z.string().trim().max(200).nullish(),
  }),
]);

function exigirMesAbierto(actor: Actor, dia: string, ahora: Date): void {
  if (actor.rol !== "admin" && diaEnLima(ahora) > ultimoDiaParaCorregir(dia)) {
    throw new ErrorDeNegocio(
      "MES_CERRADO",
      "Ese mes ya se cerró para el contador: solo el admin lo corrige.",
    );
  }
}

/** Cambio de un día: descanso, otro turno, vacaciones, licencia o feriado no laborable. */
export async function guardarCambioDeDia(
  actor: Actor,
  trabajadorId: string,
  entrada: z.input<typeof esquemaCambioDeDia>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<string> {
  const d = esquemaCambioDeDia.parse(entrada);
  const t = await trabajadorParaGestionar(trabajadorId);
  autorizar(actor, "personal.horarios", { localId: t.localId, ahora });
  exigirMesAbierto(actor, d.dia, ahora);
  let turno: {
    localId: string;
    entrada: string;
    salida: string;
    refrigerioMinutos: number;
  } | null = null;
  if (d.tipo === "turno" && "localId" in d) {
    autorizar(actor, "personal.horarios", { localId: d.localId, ahora });
    const refrigerioMinutos = d.refrigerioMinutos ?? refrigerioPorDefecto(d.entrada, d.salida);
    validarHorarioDia({ entrada: d.entrada, salida: d.salida, refrigerioMinutos });
    turno = { localId: d.localId, entrada: d.entrada, salida: d.salida, refrigerioMinutos };
  }
  return obtenerDb().transaction(async (tx) => {
    const [e] = await tx
      .insert(asistenciaExcepcion)
      .values({
        trabajadorId,
        dia: d.dia,
        tipo: d.tipo as (typeof TIPOS_CAMBIO_DE_DIA)[number],
        ...(turno ?? {}),
        nota: d.nota ?? null,
        createdBy: actor.id,
      })
      .onConflictDoNothing()
      .returning({ id: asistenciaExcepcion.id });
    if (!e) {
      throw new ErrorDeNegocio(
        "CAMBIO_YA_EXISTE",
        "Ese día ya tiene un cambio: anúlalo antes de poner otro.",
      );
    }
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "asistencia_excepcion",
      entidadId: e.id,
      despues: { trabajadorId, dia: d.dia, tipo: d.tipo, ...(turno ?? {}) },
      ip,
    });
    return e.id;
  });
}

export async function anularCambioDeDia(
  actor: Actor,
  excepcionId: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  await obtenerDb().transaction(async (tx) => {
    const [e] = await tx
      .select({ e: asistenciaExcepcion, localId: trabajador.localId })
      .from(asistenciaExcepcion)
      .innerJoin(trabajador, eq(trabajador.id, asistenciaExcepcion.trabajadorId))
      .where(eq(asistenciaExcepcion.id, excepcionId))
      .for("update", { of: asistenciaExcepcion });
    if (!e || e.e.anuladoEn) {
      throw new ErrorDeNegocio("CAMBIO_NO_EXISTE", "Ese cambio no existe o ya se anuló.");
    }
    autorizar(actor, "personal.horarios", { localId: e.localId, ahora });
    exigirMesAbierto(actor, e.e.dia, ahora);
    await tx
      .update(asistenciaExcepcion)
      .set({ anuladoEn: ahora, anuladoPor: actor.id })
      .where(eq(asistenciaExcepcion.id, excepcionId));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "asistencia_excepcion",
      entidadId: excepcionId,
      ip,
    });
  });
}

// ═════════════════════════════════════════════════ Marcar (sección 5.2)

export const esquemaMarca = z.union([
  z.object({
    usuario: z.string().trim().toLowerCase().min(3).max(30),
    clave: z.string().min(1).max(200),
    confirmar: z.boolean(),
  }),
  z.object({
    numeroDocumento: z.string().trim().toUpperCase().min(8).max(12),
    pin: z.string().min(1).max(20),
    /** Obligatorio en la primera marca: el PIN que dio el admin se cambia. */
    pinNuevo: z.string().nullish(),
    confirmar: z.boolean(),
  }),
]);
export type DatosMarca = z.input<typeof esquemaMarca>;

export interface ResultadoMarca {
  nombres: string;
  tipo: TipoMarca;
  hora: Date;
  local: string;
  /** `false` si solo se mostró qué se iba a marcar. */
  guardada: boolean;
  /** Primera marca con PIN: hay que escribir uno nuevo. */
  debeCambiarPin: boolean;
}

const CREDENCIALES_INVALIDAS = () =>
  new ErrorDeNegocio("CREDENCIALES_INVALIDAS", "Usuario, documento, contraseña o PIN incorrectos.");

/** Quién marca, verificando su contraseña o su PIN. Los errores cuentan para el bloqueo (AS-05). */
async function identificar(
  d: z.output<typeof esquemaMarca>,
  ahora: Date,
): Promise<typeof trabajador.$inferSelect> {
  const db = obtenerDb();
  const porUsuario = "usuario" in d;
  const [fila] = porUsuario
    ? await db
        .select({ t: trabajador, hash: cuenta.password })
        .from(trabajador)
        .innerJoin(usuario, eq(usuario.id, trabajador.usuarioId))
        .leftJoin(cuenta, and(eq(cuenta.userId, usuario.id), eq(cuenta.providerId, "credential")))
        .where(eq(usuario.username, d.usuario))
    : await db
        .select({ t: trabajador, hash: trabajador.pinAsistenciaHash })
        .from(trabajador)
        .where(eq(trabajador.numeroDocumento, d.numeroDocumento));
  if (!fila) throw CREDENCIALES_INVALIDAS();
  const t = fila.t;
  if (t.bloqueadoHasta && t.bloqueadoHasta > ahora) {
    throw new ErrorDeNegocio(
      "MARCA_BLOQUEADA",
      "Demasiados intentos fallidos: espera 15 minutos o pide a la encargada que te ayude.",
    );
  }
  const secreto = porUsuario ? d.clave : d.pin;
  const ok = fila.hash !== null && (await verifyPassword({ hash: fila.hash, password: secreto }));
  if (!ok) {
    const intentos = t.intentosFallidos + 1;
    await db
      .update(trabajador)
      .set(
        intentos >= MAX_INTENTOS_MARCA
          ? {
              intentosFallidos: 0,
              bloqueadoHasta: new Date(ahora.getTime() + MINUTOS_BLOQUEO_MARCA * MS_MINUTO),
            }
          : { intentosFallidos: intentos },
      )
      .where(eq(trabajador.id, t.id));
    throw CREDENCIALES_INVALIDAS();
  }
  if (t.intentosFallidos !== 0 || t.bloqueadoHasta !== null) {
    await db
      .update(trabajador)
      .set({ intentosFallidos: 0, bloqueadoHasta: null })
      .where(eq(trabajador.id, t.id));
  }
  return t;
}

/** Marcas que cuentan en un rango: las del equipo no anuladas y las correcciones no anuladas. */
async function marcasEfectivas(
  trabajadorIds: readonly string[],
  desde: Date,
  hasta: Date,
): Promise<(MarcaEfectiva & { trabajadorId: string })[]> {
  if (trabajadorIds.length === 0) return [];
  return obtenerDb()
    .select({
      trabajadorId: marcaAsistencia.trabajadorId,
      tipo: marcaAsistencia.tipo,
      hora: marcaAsistencia.hora,
      localId: marcaAsistencia.localId,
    })
    .from(marcaAsistencia)
    .where(
      and(
        inArray(marcaAsistencia.trabajadorId, [...trabajadorIds]),
        isNull(marcaAsistencia.anuladaEn),
        gte(marcaAsistencia.hora, desde),
        lt(marcaAsistencia.hora, hasta),
      ),
    )
    .orderBy(asc(marcaAsistencia.hora));
}

/**
 * Marca en el equipo de caja vinculado (AS-01 a AS-10). Con `confirmar: false` solo dice qué se
 * va a marcar; con `true`, lo guarda. No abre sesión. La hora es la del servidor.
 */
export async function marcarAsistencia(
  tokenEquipo: string | null | undefined,
  entrada: DatosMarca,
  ahora: Date = new Date(),
): Promise<ResultadoMarca> {
  const d = esquemaMarca.parse(entrada);
  const equipo = await exigirCajaDelEquipo(obtenerDb(), tokenEquipo);
  const t = await identificar(d, ahora);
  const conPin = "pin" in d;
  const debeCambiarPin = conPin && t.debeCambiarPin;

  return obtenerDb().transaction(async (tx) => {
    // Una marca a la vez por trabajador (doble clic o dos cajas).
    await tx
      .select({ id: trabajador.id })
      .from(trabajador)
      .where(eq(trabajador.id, t.id))
      .for("update");
    const dia = diaEnLima(ahora);
    const { desde, hasta } = rangoLima(dia, dia);
    const [ultima] = await tx
      .select({ hora: marcaAsistencia.hora })
      .from(marcaAsistencia)
      .where(and(eq(marcaAsistencia.trabajadorId, t.id), eq(marcaAsistencia.origen, "equipo")))
      .orderBy(desc(marcaAsistencia.hora))
      .limit(1);
    validarMarca({
      vinculo: t.vinculo,
      fechaCese: t.fechaCese,
      ultimaMarca: ultima?.hora ?? null,
      ahora,
    });
    if (dia < t.fechaIngreso) {
      throw new ErrorDeNegocio("AUN_NO_INGRESA", "Su fecha de ingreso aún no llega.");
    }
    const delDia = await tx
      .select({
        tipo: marcaAsistencia.tipo,
        hora: marcaAsistencia.hora,
        localId: marcaAsistencia.localId,
      })
      .from(marcaAsistencia)
      .where(
        and(
          eq(marcaAsistencia.trabajadorId, t.id),
          isNull(marcaAsistencia.anuladaEn),
          gte(marcaAsistencia.hora, desde ?? ahora),
          lt(marcaAsistencia.hora, hasta ?? ahora),
        ),
      );
    const tipo = tipoDeMarca(delDia);
    const resultado = {
      nombres: t.nombres,
      tipo,
      hora: ahora,
      local: equipo.localNombre,
      debeCambiarPin,
    };
    if (!d.confirmar) return { ...resultado, guardada: false };

    if (debeCambiarPin) {
      const nuevo = esquemaPinAsistencia.safeParse("pinNuevo" in d ? d.pinNuevo : null);
      if (!nuevo.success || ("pin" in d && nuevo.data === d.pin)) {
        throw new ErrorDeNegocio(
          "PIN_DEBE_CAMBIAR",
          "Es tu primera marca: escribe un PIN nuevo de 6 dígitos, distinto al que te dieron.",
        );
      }
      await tx
        .update(trabajador)
        .set({ pinAsistenciaHash: await hashPassword(nuevo.data), debeCambiarPin: false })
        .where(eq(trabajador.id, t.id));
    }
    await tx.insert(marcaAsistencia).values({
      trabajadorId: t.id,
      tipo,
      hora: ahora,
      localId: equipo.localId,
      origen: "equipo",
      equipoCajaId: equipo.equipoId,
    });
    return { ...resultado, guardada: true, debeCambiarPin: false };
  });
}

// ═════════════════════════════════════════════════ Correcciones (sección 5.3)

export const esquemaCorreccion = z.object({
  dia: fechaDia,
  tipo: z.enum(["entrada", "salida"]),
  hora: horaHHMM,
  motivo: z.string().trim().max(200),
});

async function paraCorregir(
  actor: Actor,
  trabajadorId: string,
  dia: string,
  motivo: string,
  ahora: Date,
) {
  const t = await trabajadorParaGestionar(trabajadorId);
  autorizar(actor, "personal.corregir", { localId: t.localId, ahora });
  validarCorreccion({
    actorUsuarioId: actor.id,
    trabajadorUsuarioId: t.usuarioId,
    dia,
    esAdmin: actor.rol === "admin",
    motivo,
    ahora,
  });
  return t;
}

/** Agrega una entrada o salida que faltó (AS-26). La original no se toca. */
export async function corregirAsistencia(
  actor: Actor,
  trabajadorId: string,
  entrada: z.input<typeof esquemaCorreccion>,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<string> {
  const d = esquemaCorreccion.parse(entrada);
  const t = await paraCorregir(actor, trabajadorId, d.dia, d.motivo, ahora);
  const hora = new Date(`${d.dia}T${d.hora}:00-05:00`);
  if (hora > ahora) {
    throw new ErrorDeNegocio("HORA_FUTURA", "No se corrige una hora que aún no llega.");
  }
  return obtenerDb().transaction(async (tx) => {
    const [m] = await tx
      .insert(marcaAsistencia)
      .values({
        trabajadorId,
        tipo: d.tipo,
        hora,
        localId: t.localId,
        origen: "correccion",
        corregidaPor: actor.id,
        motivo: d.motivo,
      })
      .returning({ id: marcaAsistencia.id });
    if (!m) throw new Error("No se guardó la corrección.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "marca_asistencia",
      entidadId: m.id,
      despues: { trabajadorId, ...d },
      ip,
    });
    return m.id;
  });
}

/** Anula una marca con motivo: queda visible y tachada. */
export async function anularMarca(
  actor: Actor,
  marcaId: string,
  motivo: string,
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const [m] = await obtenerDb()
    .select()
    .from(marcaAsistencia)
    .where(eq(marcaAsistencia.id, marcaId));
  if (!m || m.anuladaEn)
    throw new ErrorDeNegocio("MARCA_NO_EXISTE", "Esa marca no existe o ya se anuló.");
  await paraCorregir(actor, m.trabajadorId, diaEnLima(m.hora), motivo, ahora);
  await obtenerDb().transaction(async (tx) => {
    const filas = await tx
      .update(marcaAsistencia)
      .set({ anuladaEn: ahora, anuladaPor: actor.id, motivoAnulacion: motivo.trim() })
      .where(and(eq(marcaAsistencia.id, marcaId), isNull(marcaAsistencia.anuladaEn)))
      .returning({ id: marcaAsistencia.id });
    if (filas.length === 0) throw new ErrorDeNegocio("MARCA_NO_EXISTE", "Esa marca ya se anuló.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "anular",
      entidad: "marca_asistencia",
      entidadId: marcaId,
      despues: { motivo: motivo.trim() },
      ip,
    });
  });
}

/** La encargada decide si las horas extra de un día se autorizaron (AS-P11). */
export async function decidirHorasExtra(
  actor: Actor,
  trabajadorId: string,
  entrada: { dia: string; autorizada: boolean },
  ip: string | null,
  ahora: Date = new Date(),
): Promise<void> {
  const d = z.object({ dia: fechaDia, autorizada: z.boolean() }).parse(entrada);
  await paraCorregir(actor, trabajadorId, d.dia, "horas extra", ahora);
  await obtenerDb().transaction(async (tx) => {
    await tx
      .insert(asistenciaExtra)
      .values({ trabajadorId, dia: d.dia, autorizada: d.autorizada, decididaPor: actor.id })
      .onConflictDoUpdate({
        target: [asistenciaExtra.trabajadorId, asistenciaExtra.dia],
        set: { autorizada: d.autorizada, decididaPor: actor.id, updatedAt: new Date() },
      });
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: d.autorizada ? "aprobar" : "rechazar",
      entidad: "asistencia_extra",
      entidadId: trabajadorId,
      despues: d,
      ip,
    });
  });
}

// ═════════════════════════════════════════════════ Cálculo (sección 6)

const MS_DIA = 86_400_000;

function diasEntre(desde: string, hasta: string): string[] {
  const dias: string[] = [];
  for (
    let t = Date.parse(`${desde}T00:00:00Z`);
    t <= Date.parse(`${hasta}T00:00:00Z`);
    t += MS_DIA
  ) {
    dias.push(new Date(t).toISOString().slice(0, 10));
  }
  return dias;
}

/** 1 = lunes … 7 = domingo. */
function diaDeSemana(dia: string): number {
  const d = new Date(`${dia}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export interface DiaDeAsistencia extends DiaCalculado {
  trabajadorId: string;
  extraAutorizada: boolean | null;
  marcas: (MarcaEfectiva & { trabajadorId: string })[];
}

/**
 * El día a día de varios trabajadores entre dos fechas (Lima), hasta hoy. Solo los días entre su
 * ingreso y su cese. Sin verificar permisos: lo hacen las consultas públicas.
 */
export async function calcularAsistencia(
  trabajadorIds: readonly string[],
  desde: string,
  hasta: string,
  ahora: Date = new Date(),
): Promise<DiaDeAsistencia[]> {
  if (trabajadorIds.length === 0) return [];
  const hoy = diaEnLima(ahora);
  const fin = hasta < hoy ? hasta : hoy;
  if (desde > fin) return [];
  const db = obtenerDb();
  const ids = [...trabajadorIds];
  const rango = rangoLima(desde, fin);
  const [fichas, horarios, excepciones, feriados, marcas, extras] = await Promise.all([
    db
      .select({ id: trabajador.id, ingreso: trabajador.fechaIngreso, cese: trabajador.fechaCese })
      .from(trabajador)
      .where(inArray(trabajador.id, ids)),
    db
      .select({
        trabajadorId: horario.trabajadorId,
        vigenteDesde: horario.vigenteDesde,
        diaSemana: horarioDia.diaSemana,
        localId: horarioDia.localId,
        entrada: horarioDia.entrada,
        salida: horarioDia.salida,
        refrigerioMinutos: horarioDia.refrigerioMinutos,
        horarioId: horario.id,
      })
      .from(horario)
      .leftJoin(horarioDia, eq(horarioDia.horarioId, horario.id))
      .where(
        and(
          inArray(horario.trabajadorId, ids),
          isNull(horario.anuladoEn),
          lte(horario.vigenteDesde, fin),
        ),
      ),
    db
      .select()
      .from(asistenciaExcepcion)
      .where(
        and(
          inArray(asistenciaExcepcion.trabajadorId, ids),
          isNull(asistenciaExcepcion.anuladoEn),
          gte(asistenciaExcepcion.dia, desde),
          lte(asistenciaExcepcion.dia, fin),
        ),
      ),
    db
      .select({ dia: feriado.dia })
      .from(feriado)
      .where(and(eq(feriado.activo, true), gte(feriado.dia, desde), lte(feriado.dia, fin))),
    marcasEfectivas(ids, rango.desde ?? ahora, rango.hasta ?? ahora),
    db
      .select()
      .from(asistenciaExtra)
      .where(
        and(
          inArray(asistenciaExtra.trabajadorId, ids),
          gte(asistenciaExtra.dia, desde),
          lte(asistenciaExtra.dia, fin),
        ),
      ),
  ]);
  const esFeriado = new Set(feriados.map((f) => f.dia));
  const resultado: DiaDeAsistencia[] = [];
  for (const f of fichas) {
    const suyos = horarios
      .filter((h) => h.trabajadorId === f.id)
      .sort((a, b) => b.vigenteDesde.localeCompare(a.vigenteDesde));
    for (const dia of diasEntre(desde, fin)) {
      if (dia < f.ingreso || (f.cese !== null && dia > f.cese)) continue;
      const exc = excepciones.find((e) => e.trabajadorId === f.id && e.dia === dia);
      let programado: DiaProgramado | null = null;
      if (exc) {
        programado =
          exc.tipo === "turno"
            ? {
                tipo: "turno",
                entrada: (exc.entrada ?? "").slice(0, 5),
                salida: (exc.salida ?? "").slice(0, 5),
                refrigerioMinutos: exc.refrigerioMinutos ?? 0,
                localId: exc.localId ?? "",
              }
            : exc.tipo === "licencia_sin_goce"
              ? { tipo: "licencia", conGoce: false }
              : exc.tipo === "licencia_con_goce" || exc.tipo === "licencia_salud"
                ? { tipo: "licencia", conGoce: true }
                : { tipo: exc.tipo };
      } else {
        const vigente = suyos.find((h) => h.vigenteDesde <= dia)?.vigenteDesde;
        if (vigente !== undefined) {
          const d = suyos.find(
            (h) => h.vigenteDesde === vigente && h.diaSemana === diaDeSemana(dia),
          );
          programado =
            d?.entrada && d.salida && d.localId && d.refrigerioMinutos !== null
              ? {
                  tipo: "turno",
                  entrada: d.entrada.slice(0, 5),
                  salida: d.salida.slice(0, 5),
                  refrigerioMinutos: d.refrigerioMinutos,
                  localId: d.localId,
                }
              : { tipo: "descanso" };
        }
      }
      const delDia = marcas.filter((m) => m.trabajadorId === f.id && diaEnLima(m.hora) === dia);
      const extra = extras.find((x) => x.trabajadorId === f.id && x.dia === dia);
      resultado.push({
        ...calcularDia({
          dia,
          programado,
          marcas: delDia,
          esFeriado: esFeriado.has(dia),
          terminado: dia < hoy,
        }),
        trabajadorId: f.id,
        extraAutorizada: extra?.autorizada ?? null,
        marcas: delDia,
      });
    }
  }
  return resultado;
}

export interface AsistenciaDeTrabajador {
  trabajadorId: string;
  nombres: string;
  dias: DiaDeAsistencia[];
  resumen: ResumenMes;
}

/** Días y resumen de un trabajador: su tienda con `personal.asistencia`, o el propio («Mi asistencia»). */
export async function asistenciaDeTrabajador(
  actor: Actor,
  trabajadorId: string,
  entrada: { desde: string; hasta: string },
  ahora: Date = new Date(),
): Promise<AsistenciaDeTrabajador> {
  const d = z.object({ desde: fechaDia, hasta: fechaDia }).parse(entrada);
  const t = await trabajadorParaGestionar(trabajadorId);
  if (t.usuarioId !== actor.id)
    autorizar(actor, "personal.asistencia", { localId: t.localId, ahora });
  const dias = await calcularAsistencia([t.id], d.desde, d.hasta, ahora);
  return { trabajadorId: t.id, nombres: t.nombres, dias, resumen: resumenDelMes(dias) };
}

/** «Mi asistencia»: la del usuario con sesión, o nulo si no tiene ficha. */
export async function miAsistencia(
  actor: Actor,
  entrada: { desde: string; hasta: string },
  ahora: Date = new Date(),
): Promise<AsistenciaDeTrabajador | null> {
  const [t] = await obtenerDb()
    .select({ id: trabajador.id })
    .from(trabajador)
    .where(eq(trabajador.usuarioId, actor.id));
  return t ? asistenciaDeTrabajador(actor, t.id, entrada, ahora) : null;
}

/** Resumen por trabajador de las tiendas que el actor ve (para el contador y la encargada). */
export async function resumenDeAsistencia(
  actor: Actor,
  entrada: { desde: string; hasta: string; localId?: string | null },
  ahora: Date = new Date(),
): Promise<AsistenciaDeTrabajador[]> {
  const d = z
    .object({ desde: fechaDia, hasta: fechaDia, localId: z.uuid().nullish() })
    .parse(entrada);
  const alcance = localesPermitidos(actor, "personal.asistencia", ahora);
  if (alcance !== "todos" && alcance.length === 0)
    autorizar(actor, "personal.asistencia", { ahora });
  const locales =
    d.localId != null
      ? alcance === "todos" || alcance.includes(d.localId)
        ? [d.localId]
        : []
      : alcance;
  if (locales !== "todos" && locales.length === 0) return [];
  const fichas = await obtenerDb()
    .select({ id: trabajador.id, nombres: trabajador.nombres })
    .from(trabajador)
    .where(
      and(
        locales === "todos" ? sql`true` : inArray(trabajador.localId, [...locales]),
        lte(trabajador.fechaIngreso, d.hasta),
        or(isNull(trabajador.fechaCese), gte(trabajador.fechaCese, d.desde)),
      ),
    )
    .orderBy(asc(trabajador.nombres));
  const dias = await calcularAsistencia(
    fichas.map((f) => f.id),
    d.desde,
    d.hasta,
    ahora,
  );
  return fichas.map((f) => {
    const suyos = dias.filter((x) => x.trabajadorId === f.id);
    return { trabajadorId: f.id, nombres: f.nombres, dias: suyos, resumen: resumenDelMes(suyos) };
  });
}

/** La tienda y la caja del equipo, para la pantalla de marcar; nulo si no está vinculado. */
export async function equipoDeMarcacion(
  tokenEquipo: string | null | undefined,
): Promise<{ local: string; caja: string } | null> {
  const e = await cajaDelEquipo(obtenerDb(), tokenEquipo);
  return e ? { local: e.localNombre, caja: e.cajaNombre } : null;
}
