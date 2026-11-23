"use server";

// Responder una solicitud de «Por aprobar» (docs/modulos/pos.md, sección 5; entrega C2b).
// La autorización (solo el admin, que no se aprueba a sí mismo) la hace `core`.
import { responderAprobacion } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const esquema = z.object({
  ids: z.array(z.uuid()).min(1).max(400),
  aprobar: z.boolean(),
  motivo: z.string().max(300).nullable(),
});

export async function accionResponderSolicitud(datos: {
  ids: string[];
  aprobar: boolean;
  motivo: string | null;
}): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    async () => {
      const entrada = esquema.parse(datos);
      await responderAprobacion(
        actor,
        entrada.ids,
        { aprobar: entrada.aprobar, motivo: entrada.motivo },
        ip,
      );
    },
    datos.aprobar ? "Aprobada: la caja ya puede cobrar." : "Rechazada: la caja ve tu motivo.",
  );
  revalidatePath("/ventas/por-aprobar");
  return resultado;
}
