// Lecturas de personal para las pantallas (docs/modulos/trabajador.md, sección 8): la lista de
// fichas, los horarios y cambios de un día de una ficha, los feriados y los usuarios que aún no
// tienen ficha. Sin datos personales: esos solo los da `verTrabajador`.
import { obtenerDb } from "@aspire/db";
import {
  asistenciaExcepcion,
  feriado,
  horario,
  horarioDia,
  local,
  marcaAsistencia,
  trabajador,
  usuario,
} from "@aspire/db/schema";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { autorizar, localesPermitidos, puedeEnAlgunLocal, type Actor } from "../acceso/permisos";
import { rangoLima } from "../auditoria/consulta";

/** Locales cuyas fichas ve el actor: todas con `personal.fichas`; si no, las de `personal.asistencia`. */
function localesConFichas(actor: Actor, ahora: Date): "todos" | readonly string[] {
  if (puedeEnAlgunLocal(actor, "personal.fichas", ahora)) return "todos";
  return localesPermitidos(actor, "personal.asistencia", ahora);
}

export interface TrabajadorDeLaLista {
  id: string;
  nombres: string;
  cargo: string;
  localId: string;
  local: string;
  vinculo: string;
  fechaIngreso: string;
  fechaCese: string | null;
  usuario: string | null;
}

export async function listarTrabajadores(
  actor: Actor,
  opciones: { incluirCesados?: boolean } = {},
  ahora: Date = new Date(),
): Promise<TrabajadorDeLaLista[]> {
  const locales = localesConFichas(actor, ahora);
  if (locales !== "todos" && locales.length === 0)
    autorizar(actor, "personal.asistencia", { ahora });
  const filas = await obtenerDb()
    .select({
      id: trabajador.id,
      nombres: trabajador.nombres,
      cargo: trabajador.cargo,
      localId: trabajador.localId,
      local: local.codigo,
      vinculo: trabajador.vinculo,
      fechaIngreso: trabajador.fechaIngreso,
      fechaCese: trabajador.fechaCese,
      usuario: usuario.username,
    })
    .from(trabajador)
    .innerJoin(local, eq(local.id, trabajador.localId))
    .leftJoin(usuario, eq(usuario.id, trabajador.usuarioId))
    .where(
      and(
        locales === "todos" ? sql`true` : inArray(trabajador.localId, [...locales]),
        opciones.incluirCesados ? sql`true` : isNull(trabajador.fechaCese),
      ),
    )
    .orderBy(asc(local.codigo), asc(trabajador.nombres));
  return filas;
}

export interface HorarioDeFicha {
  id: string;
  vigenteDesde: string;
  anulado: boolean;
  dias: {
    diaSemana: number;
    local: string;
    entrada: string;
    salida: string;
    refrigerioMinutos: number;
  }[];
}

export interface CambioDeDia {
  id: string;
  dia: string;
  tipo: string;
  local: string | null;
  entrada: string | null;
  salida: string | null;
  nota: string | null;
}

export interface MarcaDeFicha {
  id: string;
  tipo: "entrada" | "salida";
  hora: Date;
  local: string;
  origen: "equipo" | "correccion";
  motivo: string | null;
  corregidaPor: string | null;
  anulada: boolean;
  motivoAnulacion: string | null;
}

/** Horarios (del más nuevo al más viejo), cambios de un día y marcas (con las anuladas) de una ficha. */
export async function agendaDeTrabajador(
  actor: Actor,
  trabajadorId: string,
  rango: { desde: string; hasta: string },
  ahora: Date = new Date(),
): Promise<{ horarios: HorarioDeFicha[]; cambios: CambioDeDia[]; marcas: MarcaDeFicha[] }> {
  const db = obtenerDb();
  const [t] = await db
    .select({ localId: trabajador.localId, usuarioId: trabajador.usuarioId })
    .from(trabajador)
    .where(eq(trabajador.id, trabajadorId));
  if (!t) return { horarios: [], cambios: [], marcas: [] };
  if (t.usuarioId !== actor.id && !puedeEnAlgunLocal(actor, "personal.fichas", ahora)) {
    autorizar(actor, "personal.asistencia", { localId: t.localId, ahora });
  }
  const instantes = rangoLima(rango.desde, rango.hasta);
  const [horarios, dias, cambios, marcas] = await Promise.all([
    db
      .select()
      .from(horario)
      .where(eq(horario.trabajadorId, trabajadorId))
      .orderBy(desc(horario.vigenteDesde), desc(horario.createdAt)),
    db
      .select({
        horarioId: horarioDia.horarioId,
        diaSemana: horarioDia.diaSemana,
        local: local.codigo,
        entrada: horarioDia.entrada,
        salida: horarioDia.salida,
        refrigerioMinutos: horarioDia.refrigerioMinutos,
      })
      .from(horarioDia)
      .innerJoin(horario, eq(horario.id, horarioDia.horarioId))
      .innerJoin(local, eq(local.id, horarioDia.localId))
      .where(eq(horario.trabajadorId, trabajadorId))
      .orderBy(asc(horarioDia.diaSemana)),
    db
      .select({
        id: asistenciaExcepcion.id,
        dia: asistenciaExcepcion.dia,
        tipo: asistenciaExcepcion.tipo,
        local: local.codigo,
        entrada: asistenciaExcepcion.entrada,
        salida: asistenciaExcepcion.salida,
        nota: asistenciaExcepcion.nota,
      })
      .from(asistenciaExcepcion)
      .leftJoin(local, eq(local.id, asistenciaExcepcion.localId))
      .where(
        and(
          eq(asistenciaExcepcion.trabajadorId, trabajadorId),
          isNull(asistenciaExcepcion.anuladoEn),
          gte(asistenciaExcepcion.dia, rango.desde),
        ),
      )
      .orderBy(asc(asistenciaExcepcion.dia)),
    db
      .select({
        id: marcaAsistencia.id,
        tipo: marcaAsistencia.tipo,
        hora: marcaAsistencia.hora,
        local: local.codigo,
        origen: marcaAsistencia.origen,
        motivo: marcaAsistencia.motivo,
        corregidaPor: usuario.name,
        anuladaEn: marcaAsistencia.anuladaEn,
        motivoAnulacion: marcaAsistencia.motivoAnulacion,
      })
      .from(marcaAsistencia)
      .innerJoin(local, eq(local.id, marcaAsistencia.localId))
      .leftJoin(usuario, eq(usuario.id, marcaAsistencia.corregidaPor))
      .where(
        and(
          eq(marcaAsistencia.trabajadorId, trabajadorId),
          gte(marcaAsistencia.hora, instantes.desde ?? ahora),
          lt(marcaAsistencia.hora, instantes.hasta ?? ahora),
        ),
      )
      .orderBy(asc(marcaAsistencia.hora)),
  ]);
  return {
    horarios: horarios.map((h) => ({
      id: h.id,
      vigenteDesde: h.vigenteDesde,
      anulado: h.anuladoEn !== null,
      dias: dias
        .filter((d) => d.horarioId === h.id)
        .map((d) => ({
          diaSemana: d.diaSemana,
          local: d.local,
          entrada: d.entrada.slice(0, 5),
          salida: d.salida.slice(0, 5),
          refrigerioMinutos: d.refrigerioMinutos,
        })),
    })),
    cambios: cambios.map((c) => ({
      ...c,
      entrada: c.entrada?.slice(0, 5) ?? null,
      salida: c.salida?.slice(0, 5) ?? null,
    })),
    marcas: marcas.map(({ anuladaEn, ...m }) => ({ ...m, anulada: anuladaEn !== null })),
  };
}

export async function listarFeriados(desde: string, hasta: string) {
  return obtenerDb()
    .select({ id: feriado.id, dia: feriado.dia, nombre: feriado.nombre, activo: feriado.activo })
    .from(feriado)
    .where(and(gte(feriado.dia, desde), lte(feriado.dia, hasta)))
    .orderBy(asc(feriado.dia));
}

/** Usuarios activos sin ficha, para vincular al crear o editar una (solo `personal.fichas`). */
export async function usuariosSinFicha(
  actor: Actor,
): Promise<{ id: string; nombre: string; usuario: string }[]> {
  autorizar(actor, "personal.fichas");
  return obtenerDb()
    .select({ id: usuario.id, nombre: usuario.name, usuario: usuario.username })
    .from(usuario)
    .leftJoin(trabajador, eq(trabajador.usuarioId, usuario.id))
    .where(and(eq(usuario.activo, true), isNull(trabajador.id)))
    .orderBy(asc(usuario.name));
}

/** Locales activos donde el actor puede hacer la acción (tiendas y almacenes), para los selectores. */
export async function localesParaPersonal(
  actor: Actor,
  accion: "personal.fichas" | "personal.horarios" | "personal.asistencia" | "comisiones.ver",
  ahora: Date = new Date(),
): Promise<{ id: string; codigo: string; nombre: string }[]> {
  const alcance = localesPermitidos(actor, accion, ahora);
  if (alcance !== "todos" && alcance.length === 0) return [];
  return obtenerDb()
    .select({ id: local.id, codigo: local.codigo, nombre: local.nombre })
    .from(local)
    .where(
      and(
        eq(local.activo, true),
        alcance === "todos" ? sql`true` : inArray(local.id, [...alcance]),
      ),
    )
    .orderBy(asc(local.codigo));
}

/** Código de cada local (para mostrar «en TDA2» en las marcas). */
export async function codigosDeLocales(): Promise<Record<string, string>> {
  const filas = await obtenerDb().select({ id: local.id, codigo: local.codigo }).from(local);
  return Object.fromEntries(filas.map((f) => [f.id, f.codigo]));
}
