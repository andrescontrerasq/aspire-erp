"use server";

import {
  cambiarEstadoRecordatorio,
  correrRecordatorioAhora,
  crearRecordatorio,
  editarRecordatorio,
  ROLES_TAREA,
  type DatosRecordatorio,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const RUTA = "/maestros/crm/recordatorios";
const esquemaId = z.uuid();
const ids = (f: FormData, campo: string) => z.array(z.uuid()).catch([]).parse(f.getAll(campo));
const entero = (f: FormData, campo: string) => {
  const v = texto(f, campo);
  return v !== null && /^\d+$/.test(v) ? Number(v) : Number.NaN;
};

/** Lee el formulario; `core` valida meses, fecha de aviso y roles (crm.md, S10). */
function datosDelFormulario(f: FormData): DatosRecordatorio {
  return {
    nombre: texto(f, "nombre") ?? "",
    categorias: ids(f, "categorias"),
    marcas: ids(f, "marcas"),
    mesDesde: entero(f, "mesDesde"),
    mesHasta: entero(f, "mesHasta"),
    avisoDia: entero(f, "avisoDia"),
    avisoMes: entero(f, "avisoMes"),
    diasParaHacer: entero(f, "diasParaHacer"),
    roles: z.array(z.enum(ROLES_TAREA)).catch([]).parse(f.getAll("roles")),
    localId: texto(f, "localId"),
    plantilla: texto(f, "plantilla") ?? "",
  };
}

export async function accionCrearRecordatorio(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const r = await ejecutar(
    () => crearRecordatorio(actor, datosDelFormulario(formulario), ip),
    "Recordatorio creado.",
  );
  if (r.ok) revalidatePath(RUTA);
  return r;
}

export async function accionEditarRecordatorio(
  id: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const r = await ejecutar(
    () => editarRecordatorio(actor, esquemaId.parse(id), datosDelFormulario(formulario), ip),
    "Recordatorio guardado. Las tareas ya creadas no cambian.",
  );
  if (r.ok) revalidatePath(RUTA);
  return r;
}

export async function accionEstadoRecordatorio(
  id: string,
  activo: boolean,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const r = await ejecutar(
    () => cambiarEstadoRecordatorio(actor, esquemaId.parse(id), activo, ip),
    activo ? "Recordatorio activado." : "Recordatorio desactivado.",
  );
  if (r.ok) revalidatePath(RUTA);
  return r;
}

export async function accionCorrerRecordatorio(
  id: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const hecho = { tareas: 0 };
  const r = await ejecutar(async () => {
    hecho.tareas = (await correrRecordatorioAhora(actor, esquemaId.parse(id), ip)).tareas;
  });
  if (r.error) return r;
  revalidatePath(RUTA);
  return { ok: `Listo: ${String(hecho.tareas)} tareas creadas.` };
}
