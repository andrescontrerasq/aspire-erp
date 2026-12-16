// Tareas de seguimiento del CRM (docs/modulos/crm.md, sección 13.2; migración 0052). Crear, listar,
// cerrar con el resultado del contacto, descartar y reasignar. La vendedora y `ventas_online` ven
// solo las suyas; quien tiene `crm.tareas_asignar` ve las de su tienda (o todas, el admin).
import { obtenerDb } from "@aspire/db";
import { cliente, crmTarea, usuario, usuarioLocal } from "@aspire/db/schema";
import { and, asc, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  autorizar,
  ErrorNoAutorizado,
  localesPermitidos,
  type Accion,
  type Actor,
} from "../acceso/permisos";
import { diaEnLima } from "../acceso/vigencia";
import { registrarAuditoria, type Ejecutor } from "../auditoria";
import { ErrorDeNegocio } from "../errores";
import {
  comprasDelCliente,
  enlaceWhatsapp,
  indicadoresCliente,
  mensajeWhatsapp,
  RESULTADOS_CONTACTO,
  segmentoCliente,
  validarResultadoContacto,
  type SegmentoFicha,
} from "./reglas";
import {
  cerradaATiempo,
  tareasQueDescarta,
  validarCerrarTarea,
  validarMotivoTarea,
  type EstadoTarea,
  type OrigenTarea,
} from "./seguimiento";
import {
  comprasParaContacto,
  nombresDeLocales,
  parametrosA,
  registrarContactoEn,
  ventasPorCliente,
} from "./servicio-crm";

/** Roles que pueden recibir una tarea (tienen `crm.tareas`). */
const ROLES_QUE_RECIBEN = ["admin", "encargada", "vendedora", "ventas_online"] as const;

function alcance(actor: Actor, accion: Accion): "todos" | readonly string[] {
  const locales = localesPermitidos(actor, accion);
  if (locales !== "todos" && locales.length === 0) autorizar(actor, accion, { localId: "" });
  return locales;
}

function asigna(actor: Actor): "todos" | readonly string[] | null {
  const l = localesPermitidos(actor, "crm.tareas_asignar");
  return l === "todos" || l.length > 0 ? l : null;
}

const enAlcance = (locales: "todos" | readonly string[], localId: string | null) =>
  locales === "todos" || (localId !== null && locales.includes(localId));

type FilaTarea = typeof crmTarea.$inferSelect;

/** Si el actor puede actuar sobre la tarea: es suya o la administra (S7 y S9). */
function puedeTocar(actor: Actor, t: FilaTarea): boolean {
  if (t.asignadaA === actor.id) return true;
  const a = asigna(actor);
  return a !== null && enAlcance(a, t.localId);
}

/** Un usuario activo que puede recibir tareas, con sus locales (S7 y S8). */
async function receptora(db: Ejecutor, usuarioId: string) {
  const [u] = await db
    .select({ id: usuario.id, rol: usuario.rol, activo: usuario.activo })
    .from(usuario)
    .where(eq(usuario.id, usuarioId));
  if (!u || !u.activo || !(ROLES_QUE_RECIBEN as readonly string[]).includes(u.rol)) {
    throw new ErrorDeNegocio(
      "ASIGNADA_INVALIDA",
      "Esa persona no está activa o su rol no recibe tareas.",
    );
  }
  const locales = await db
    .select({ localId: usuarioLocal.localId })
    .from(usuarioLocal)
    .where(eq(usuarioLocal.usuarioId, usuarioId));
  return { ...u, locales: locales.map((l) => l.localId) };
}

/** La encargada solo asigna a personas de su tienda; `ventas_online` y admin no tienen tienda. */
function validarAsignacion(
  alcanceActor: "todos" | readonly string[],
  localTarea: string | null,
  r: { rol: string; locales: readonly string[] },
): void {
  if (alcanceActor === "todos") return;
  if (
    localTarea === null ||
    !alcanceActor.includes(localTarea) ||
    !r.locales.includes(localTarea)
  ) {
    throw new ErrorNoAutorizado("crm.tareas_asignar", "local");
  }
}

const esquemaDia = z.iso.date();

// ------------------------------------------------------------------------- Crear (S2)

export const esquemaTareaManual = z.object({
  clienteId: z.uuid(),
  motivo: z.string().max(1000),
  venceEl: esquemaDia,
  /** Para otra persona (exige `crm.tareas_asignar`); nulo = para quien la crea. */
  asignadaA: z.uuid().nullable().default(null),
  /** La tienda de la tarea; nula = la primera del actor o ninguna. */
  localId: z.uuid().nullable().default(null),
});
export type DatosTareaManual = z.input<typeof esquemaTareaManual>;

/** S2 (CS-01 y CS-02): una tarea manual; no exige el consentimiento de marketing. */
export async function crearTareaManual(
  actor: Actor,
  datos: DatosTareaManual,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<{ id: string }> {
  const locales = alcance(actor, "crm.tareas");
  const d = esquemaTareaManual.parse(datos);
  const motivo = validarMotivoTarea(d.motivo);
  if (d.venceEl < diaEnLima(ahora)) {
    throw new ErrorDeNegocio("FECHA_INVALIDA", "La fecha límite no puede ser anterior a hoy.");
  }
  const localId = d.localId ?? (locales === "todos" ? null : (locales[0] ?? null));
  if (!enAlcance(locales, localId) && locales !== "todos") {
    throw new ErrorNoAutorizado("crm.tareas", "local");
  }
  return obtenerDb().transaction(async (tx) => {
    const [ficha] = await tx
      .select({ activo: cliente.activo })
      .from(cliente)
      .where(and(eq(cliente.id, d.clienteId), ne(cliente.tipoDocumento, "0")));
    if (!ficha) throw new ErrorDeNegocio("CLIENTE_NO_EXISTE", "Ese cliente no existe.");
    if (!ficha.activo)
      throw new ErrorDeNegocio("CLIENTE_INACTIVO", "Ese cliente está desactivado.");
    let asignadaA = actor.id;
    if (d.asignadaA !== null && d.asignadaA !== actor.id) {
      const a = asigna(actor);
      if (a === null) throw new ErrorNoAutorizado("crm.tareas_asignar", "rol");
      validarAsignacion(a, localId, await receptora(tx, d.asignadaA));
      asignadaA = d.asignadaA;
    }
    const [fila] = await tx
      .insert(crmTarea)
      .values({
        clienteId: d.clienteId,
        asignadaA,
        localId,
        origen: "manual",
        motivo,
        venceEl: d.venceEl,
        createdBy: actor.id,
        createdAt: ahora,
        updatedAt: ahora,
      })
      .returning({ id: crmTarea.id });
    if (!fila) throw new ErrorDeNegocio("INVARIANTE_ROTA", "No se guardó la tarea.");
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "crear",
      entidad: "crm_tarea",
      entidadId: fila.id,
      despues: { origen: "manual", asignadaA, venceEl: d.venceEl },
      ip,
    });
    return { id: fila.id };
  });
}

// ------------------------------------------------------------------------ Listar (S9)

export interface FilaTareaCrm {
  id: string;
  clienteId: string;
  clienteNombre: string;
  origen: OrigenTarea;
  motivo: string;
  venceEl: string;
  vencida: boolean;
  estado: EstadoTarea;
  asignadaA: string | null;
  asignadaNombre: string | null;
  localId: string | null;
  localNombre: string | null;
  segmento: SegmentoFicha | null;
  /** Solo en las pendientes: abre WhatsApp con el mensaje (lleva el teléfono). */
  enlaceWhatsapp: string | null;
  /** Cerrada: si fue a tiempo (S6). */
  aTiempo: boolean | null;
  cerradaEn: Date | null;
  /** Manual sin consentimiento: «escríbele solo por lo que pidió» (S2). */
  sinMarketing: boolean;
}

export const esquemaFiltrosTareas = z.object({
  vista: z.enum(["mias", "equipo"]).default("mias"),
  estado: z.enum(["pendiente", "hecha", "descartada"]).default("pendiente"),
  /** Solo en «equipo»: de una persona, o «sin_asignar». */
  asignadaA: z
    .union([z.uuid(), z.literal("sin_asignar")])
    .nullable()
    .default(null),
  clienteId: z.uuid().nullable().default(null),
});
export type FiltrosTareas = z.input<typeof esquemaFiltrosTareas>;

const LIMITE_TAREAS = 200;

/** S9: «Mis tareas» y, con `crm.tareas_asignar`, «Del equipo». Vencidas primero. */
export async function listarTareas(
  actor: Actor,
  filtros: FiltrosTareas = {},
  ahora: Date = new Date(),
): Promise<FilaTareaCrm[]> {
  alcance(actor, "crm.tareas");
  const f = esquemaFiltrosTareas.parse(filtros);
  const condiciones: SQL[] = [eq(crmTarea.estado, f.estado)];
  if (f.vista === "mias") {
    condiciones.push(eq(crmTarea.asignadaA, actor.id));
  } else {
    const a = asigna(actor);
    if (a === null) throw new ErrorNoAutorizado("crm.tareas_asignar", "rol");
    if (a !== "todos") condiciones.push(inArray(crmTarea.localId, [...a]));
    if (f.asignadaA === "sin_asignar") condiciones.push(isNull(crmTarea.asignadaA));
    else if (f.asignadaA !== null) condiciones.push(eq(crmTarea.asignadaA, f.asignadaA));
  }
  if (f.clienteId !== null) condiciones.push(eq(crmTarea.clienteId, f.clienteId));
  const db = obtenerDb();
  const filas = await db
    .select({
      t: crmTarea,
      clienteNombre: cliente.nombre,
      telefono: cliente.telefono,
      aceptaMarketing: cliente.aceptaMarketing,
      asignadaNombre: usuario.name,
    })
    .from(crmTarea)
    .innerJoin(cliente, eq(cliente.id, crmTarea.clienteId))
    .leftJoin(usuario, eq(usuario.id, crmTarea.asignadaA))
    .where(and(...condiciones))
    .orderBy(asc(crmTarea.venceEl), asc(crmTarea.createdAt))
    .limit(LIMITE_TAREAS);
  if (filas.length === 0) return [];

  const hoy = diaEnLima(ahora);
  const pendientes = f.estado === "pendiente";
  const [ventas, parametros, nombres] = await Promise.all([
    pendientes ? ventasPorCliente(db, [...new Set(filas.map((r) => r.t.clienteId))]) : null,
    parametrosA(db, ahora),
    nombresDeLocales(db),
  ]);
  return filas.map(({ t, clienteNombre, telefono, aceptaMarketing, asignadaNombre }) => {
    let segmento: SegmentoFicha | null = null;
    let enlace: string | null = null;
    if (ventas) {
      const compras = comprasDelCliente(ventas.get(t.clienteId) ?? []);
      segmento = segmentoCliente(compras, ahora, parametros, true);
      const tienda = indicadoresCliente(compras, ahora).localPrincipal;
      const texto =
        t.mensaje ??
        mensajeWhatsapp(parametros.plantillas, segmento ?? "sin_compras", {
          nombre: clienteNombre,
          tienda: (tienda && nombres.get(tienda)) || "Aspire",
        });
      enlace = enlaceWhatsapp(telefono, texto);
    }
    return {
      id: t.id,
      clienteId: t.clienteId,
      clienteNombre,
      origen: t.origen,
      motivo: t.motivo,
      venceEl: t.venceEl,
      vencida: t.estado === "pendiente" && t.venceEl < hoy,
      estado: t.estado,
      asignadaA: t.asignadaA,
      asignadaNombre,
      localId: t.localId,
      localNombre: t.localId === null ? null : (nombres.get(t.localId) ?? null),
      segmento,
      enlaceWhatsapp: enlace,
      aTiempo: t.cerradaEn === null ? null : cerradaATiempo(t.venceEl, t.cerradaEn),
      cerradaEn: t.cerradaEn,
      sinMarketing: t.origen === "manual" && !aceptaMarketing,
    };
  });
}

// ------------------------------------------------------------------ Cerrar (S4 a S6)

async function tareaBloqueada(tx: Ejecutor, actor: Actor, id: string): Promise<FilaTarea> {
  const [t] = await tx
    .select()
    .from(crmTarea)
    .where(eq(crmTarea.id, z.uuid().parse(id)))
    .for("update");
  if (!t) throw new ErrorDeNegocio("TAREA_NO_EXISTE", "Esa tarea no existe.");
  if (!puedeTocar(actor, t)) throw new ErrorNoAutorizado("crm.tareas", "local");
  return t;
}

export const esquemaCierreTarea = z.object({
  resultado: z.enum(RESULTADOS_CONTACTO),
  nota: z.string().max(2000).nullable().default(null),
});
export type DatosCierreTarea = z.input<typeof esquemaCierreTarea>;

const MOTIVO_POR_RESULTADO: Record<string, string> = {
  no_contactar: "El cliente pidió no recibir mensajes.",
  numero_equivocado: "El número del cliente está equivocado.",
};

/**
 * S4 (CS-03 a CS-05): registra el contacto y cierra la tarea en una transacción. «Pidió no recibir
 * mensajes» y «Número equivocado» descartan las otras tareas de marketing del cliente.
 */
export async function cerrarTarea(
  actor: Actor,
  id: string,
  datos: DatosCierreTarea,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<{ contactoId: string; descartadas: number }> {
  alcance(actor, "crm.tareas");
  const d = esquemaCierreTarea.parse(datos);
  const { resultado, nota } = validarResultadoContacto(d);
  return obtenerDb().transaction(async (tx) => {
    const t = await tareaBloqueada(tx, actor, id);
    validarCerrarTarea(t.estado);
    const compras = await comprasParaContacto(tx, t.clienteId);
    const contacto = await registrarContactoEn(
      tx,
      actor.id,
      { clienteId: t.clienteId, resultado, nota, localId: t.localId },
      ip,
      ahora,
      compras,
    );
    await tx
      .update(crmTarea)
      .set({
        estado: "hecha",
        contactoId: contacto.id,
        cerradaPor: actor.id,
        cerradaEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(crmTarea.id, t.id));
    const otras = await tx
      .select({ id: crmTarea.id, origen: crmTarea.origen, estado: crmTarea.estado })
      .from(crmTarea)
      .where(
        and(
          eq(crmTarea.clienteId, t.clienteId),
          eq(crmTarea.estado, "pendiente"),
          ne(crmTarea.id, t.id),
        ),
      )
      .for("update");
    const descartar = tareasQueDescarta(resultado, otras);
    if (descartar.length > 0) {
      await tx
        .update(crmTarea)
        .set({
          estado: "descartada",
          motivoDescarte: MOTIVO_POR_RESULTADO[resultado] ?? "Descartada por el contacto.",
          cerradaPor: actor.id,
          cerradaEn: ahora,
          updatedAt: ahora,
        })
        .where(inArray(crmTarea.id, descartar));
    }
    return { contactoId: contacto.id, descartadas: descartar.length };
  });
}

/** S5: descartar con motivo. */
export async function descartarTarea(
  actor: Actor,
  id: string,
  motivo: string,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<void> {
  alcance(actor, "crm.tareas");
  const texto = validarMotivoTarea(motivo);
  await obtenerDb().transaction(async (tx) => {
    const t = await tareaBloqueada(tx, actor, id);
    validarCerrarTarea(t.estado);
    await tx
      .update(crmTarea)
      .set({
        estado: "descartada",
        motivoDescarte: texto,
        cerradaPor: actor.id,
        cerradaEn: ahora,
        updatedAt: ahora,
      })
      .where(eq(crmTarea.id, t.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "cancelar",
      entidad: "crm_tarea",
      entidadId: t.id,
      ip,
    });
  });
}

/** S7 (CS-09): reasignar dentro de su tienda (encargada) o a cualquiera (admin); nulo = sin asignar. */
export async function reasignarTarea(
  actor: Actor,
  id: string,
  usuarioId: string | null,
  ip: string | null = null,
  ahora: Date = new Date(),
): Promise<void> {
  const a = asigna(actor);
  if (a === null) throw new ErrorNoAutorizado("crm.tareas_asignar", "rol");
  const nueva = usuarioId === null ? null : z.uuid().parse(usuarioId);
  await obtenerDb().transaction(async (tx) => {
    const t = await tareaBloqueada(tx, actor, id);
    validarCerrarTarea(t.estado);
    if (!enAlcance(a, t.localId)) throw new ErrorNoAutorizado("crm.tareas_asignar", "local");
    if (nueva !== null) validarAsignacion(a, t.localId, await receptora(tx, nueva));
    if (nueva === t.asignadaA) return;
    await tx
      .update(crmTarea)
      .set({ asignadaA: nueva, updatedAt: ahora })
      .where(eq(crmTarea.id, t.id));
    await registrarAuditoria(tx, {
      usuarioId: actor.id,
      accion: "modificar",
      entidad: "crm_tarea",
      entidadId: t.id,
      antes: { asignadaA: t.asignadaA },
      despues: { asignadaA: nueva },
      ip,
    });
  });
}

// ------------------------------------------------------------------- Fusión (S28)

/**
 * S28: las pendientes de la ficha absorbida pasan a la que queda; si la que queda ya tiene una
 * pendiente del mismo origen (campaña o recordatorio del mismo año), la de la absorbida se
 * descarta. Corre dentro de la transacción de la fusión (`clientes`), sin permisos propios.
 */
export async function moverTareasDeCliente(
  tx: Ejecutor,
  datos: { origenId: string; destinoId: string; usuarioId: string; ahora: Date },
): Promise<{ movidas: string[]; descartadas: string[] }> {
  const pendientes = await tx
    .select()
    .from(crmTarea)
    .where(
      and(
        inArray(crmTarea.clienteId, [datos.origenId, datos.destinoId]),
        eq(crmTarea.estado, "pendiente"),
      ),
    )
    .for("update");
  const delDestino = pendientes.filter((t) => t.clienteId === datos.destinoId);
  const choca = (t: FilaTarea) =>
    delDestino.some(
      (d) =>
        (t.campanaId !== null && d.campanaId === t.campanaId) ||
        (t.recordatorioId !== null &&
          d.recordatorioId === t.recordatorioId &&
          d.recordatorioAnio === t.recordatorioAnio),
    );
  const movidas: string[] = [];
  const descartadas: string[] = [];
  for (const t of pendientes.filter((p) => p.clienteId === datos.origenId)) {
    (choca(t) ? descartadas : movidas).push(t.id);
  }
  if (descartadas.length > 0) {
    await tx
      .update(crmTarea)
      .set({
        estado: "descartada",
        motivoDescarte: "La ficha se unió a otra que ya tenía esta tarea.",
        cerradaPor: datos.usuarioId,
        cerradaEn: datos.ahora,
        updatedAt: datos.ahora,
      })
      .where(inArray(crmTarea.id, descartadas));
  }
  if (movidas.length > 0) {
    await tx
      .update(crmTarea)
      .set({ clienteId: datos.destinoId, updatedAt: datos.ahora })
      .where(inArray(crmTarea.id, movidas));
  }
  return { movidas, descartadas };
}

/** Para las pantallas: qué ve el usuario de las tareas. */
export function accesoTareas(actor: Actor): { tareas: boolean; equipo: boolean } {
  const l = localesPermitidos(actor, "crm.tareas");
  return { tareas: l === "todos" || l.length > 0, equipo: asigna(actor) !== null };
}

/** Cuántas pendientes tiene cada persona (reparto S8). */
export async function pendientesPorPersona(
  db: Ejecutor,
  usuarioIds: readonly string[],
): Promise<Map<string, number>> {
  if (usuarioIds.length === 0) return new Map();
  const filas = await db
    .select({ id: crmTarea.asignadaA, n: sql<number>`count(*)::int` })
    .from(crmTarea)
    .where(and(inArray(crmTarea.asignadaA, [...usuarioIds]), eq(crmTarea.estado, "pendiente")))
    .groupBy(crmTarea.asignadaA);
  return new Map(filas.flatMap((f) => (f.id ? [[f.id, f.n] as [string, number]] : [])));
}

/**
 * Para «Del equipo» y crear una tarea para otra persona (S7): las personas activas que pueden
 * recibir tareas dentro del alcance de quien asigna (la encargada, las de su tienda).
 */
export async function personasParaAsignar(
  actor: Actor,
): Promise<{ id: string; nombre: string; rol: string }[]> {
  const a = asigna(actor);
  if (a === null) throw new ErrorNoAutorizado("crm.tareas_asignar", "rol");
  const db = obtenerDb();
  const personas = await db
    .selectDistinct({ id: usuario.id, nombre: usuario.name, rol: usuario.rol })
    .from(usuario)
    .leftJoin(usuarioLocal, eq(usuarioLocal.usuarioId, usuario.id))
    .where(
      and(
        eq(usuario.activo, true),
        inArray(usuario.rol, [...ROLES_QUE_RECIBEN]),
        a === "todos" ? undefined : inArray(usuarioLocal.localId, [...a]),
      ),
    )
    .orderBy(asc(usuario.name));
  return personas;
}
