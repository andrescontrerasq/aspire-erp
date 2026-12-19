"use server";

import { cerrarTarea, crearTareaManual, descartarTarea, reasignarTarea } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const esquemaId = z.uuid();
const esquemaResultado = z.enum(
  ["escrito", "respondio", "no_interesa", "numero_equivocado", "no_contactar"],
  { error: "Elige el resultado del contacto." },
);

/** S4: registra el contacto y cierra la tarea (crm.md, sección 13.2). Valida y autoriza `core`. */
export async function accionCerrarTarea(
  tareaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const r = await ejecutar(
    () =>
      cerrarTarea(
        actor,
        esquemaId.parse(tareaId),
        {
          resultado: esquemaResultado.parse(texto(formulario, "resultado")),
          nota: texto(formulario, "nota"),
        },
        ip,
      ),
    "Tarea cerrada.",
  );
  if (r.ok) revalidatePath("/clientes/tareas");
  return r;
}

/** S5: descartar con motivo. */
export async function accionDescartarTarea(
  tareaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const r = await ejecutar(
    () => descartarTarea(actor, esquemaId.parse(tareaId), texto(formulario, "motivo") ?? "", ip),
    "Tarea descartada.",
  );
  if (r.ok) revalidatePath("/clientes/tareas");
  return r;
}

/** S7: reasignar (vacío = sin asignar). */
export async function accionReasignarTarea(
  tareaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const persona = texto(formulario, "asignadaA");
  const r = await ejecutar(
    () =>
      reasignarTarea(
        actor,
        esquemaId.parse(tareaId),
        persona === null ? null : esquemaId.parse(persona),
        ip,
      ),
    "Tarea reasignada.",
  );
  if (r.ok) revalidatePath("/clientes/tareas");
  return r;
}

/** S2: una tarea manual desde la ficha del cliente. */
export async function accionCrearTarea(
  clienteId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(clienteId);
  const r = await ejecutar(
    () =>
      crearTareaManual(
        actor,
        {
          clienteId: id,
          motivo: texto(formulario, "motivo") ?? "",
          venceEl: z.iso
            .date({ error: "Elige la fecha límite." })
            .parse(texto(formulario, "venceEl")),
          asignadaA: texto(formulario, "asignadaA"),
        },
        ip,
      ),
    "Tarea creada.",
  );
  if (r.ok) revalidatePath(`/clientes/${id}`);
  return r;
}
