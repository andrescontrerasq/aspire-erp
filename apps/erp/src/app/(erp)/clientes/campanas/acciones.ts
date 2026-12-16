"use server";

import {
  crearCampana,
  editarCampana,
  eliminarCampana,
  lanzarCampana,
  ROLES_TAREA,
  SEGMENTOS_CRM,
  type DatosCampana,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const esquemaId = z.uuid();

/** Lee el formulario de la campaña; `core` valida reglas y topes (crm.md, S14 y S20). */
function datosDelFormulario(f: FormData): DatosCampana {
  const regalo = texto(f, "puntosRegalo");
  const ventana = texto(f, "ventanaDias");
  return {
    nombre: texto(f, "nombre") ?? "",
    filtros: {
      segmentos: z.array(z.enum(SEGMENTOS_CRM)).catch([]).parse(f.getAll("segmento")),
      localId: texto(f, "localId"),
      canal: texto(f, "canal"),
      tipo: z.enum(["persona", "empresa", "todos"]).catch("persona").parse(texto(f, "tipo")),
    },
    plantilla: texto(f, "plantilla") ?? "",
    roles: z.array(z.enum(ROLES_TAREA)).catch([]).parse(f.getAll("roles")),
    venceEl: z.iso
      .date({ error: "Elige la fecha límite de las tareas." })
      .parse(texto(f, "venceEl")),
    puntosRegalo:
      regalo === null ? null : z.coerce.number({ error: "Puntos inválidos." }).parse(regalo),
    ventanaDias:
      ventana === null ? 30 : z.coerce.number({ error: "Días inválidos." }).parse(ventana),
  };
}

export async function accionCrearCampana(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const creada = { id: "" };
  const r = await ejecutar(async () => {
    creada.id = (await crearCampana(actor, datosDelFormulario(formulario), ip)).id;
  });
  if (r.error || creada.id === "") return r;
  redirect(`/clientes/campanas/${creada.id}`);
}

export async function accionEditarCampana(
  campanaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(campanaId);
  const r = await ejecutar(
    () => editarCampana(actor, id, datosDelFormulario(formulario), ip),
    "Borrador guardado.",
  );
  if (r.ok) revalidatePath(`/clientes/campanas/${id}`);
  return r;
}

export async function accionLanzarCampana(
  campanaId: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(campanaId);
  const hecho = { lanzada: false };
  const r = await ejecutar(async () => {
    hecho.lanzada = (await lanzarCampana(actor, id, ip)).lanzada;
  });
  if (r.error) return r;
  revalidatePath(`/clientes/campanas/${id}`);
  // La tarjeta del botón desaparece al lanzar: el aviso va en la página.
  redirect(`/clientes/campanas/${id}?lanzada=${hecho.lanzada ? "1" : "0"}`);
}

export async function accionEliminarCampana(
  campanaId: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const r = await ejecutar(() => eliminarCampana(actor, esquemaId.parse(campanaId), ip));
  if (r.error) return r;
  redirect("/clientes/campanas");
}
