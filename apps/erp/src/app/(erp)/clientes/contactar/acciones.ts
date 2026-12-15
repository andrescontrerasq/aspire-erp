"use server";

import { registrarContacto } from "@aspire/core";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const esquemaId = z.uuid();

/** Registra el resultado de un contacto (crm.md, regla 24). Valida y autoriza `core`. */
export async function accionRegistrarContacto(
  clienteId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      registrarContacto(
        actor,
        {
          clienteId: esquemaId.parse(clienteId),
          resultado: z
            .enum(["escrito", "respondio", "no_interesa", "numero_equivocado", "no_contactar"], {
              error: "Elige el resultado del contacto.",
            })
            .parse(texto(formulario, "resultado")),
          nota: texto(formulario, "nota"),
          // La encargada con una sola tienda escribe desde ella; si tiene dos, queda sin tienda.
          localId: actor.locales.length === 1 ? (actor.locales[0] ?? null) : null,
        },
        ip,
      ),
    "Contacto registrado.",
  );
  // Sin revalidatePath: refrescaría esta página y el cliente saldría de la lista (pausa, regla 23)
  // junto con el aviso «Contacto registrado.». Sale al volver a filtrar; la ficha es dinámica.
  return resultado;
}
