"use server";

import { esquemaClave, marcarClaveCambiada, rutaDestinoSegura } from "@aspire/core";
import { APIError } from "better-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { obtenerAuth } from "@/servidor/auth";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

export interface EstadoCambioClave {
  error?: string;
}

const esquema = z
  .object({
    actual: z.string().min(1, "Escribe tu contraseña actual."),
    nueva: esquemaClave,
    confirmacion: z.string(),
  })
  .refine((d) => d.nueva === d.confirmacion, { message: "Las contraseñas nuevas no coinciden." })
  .refine((d) => d.nueva !== d.actual, { message: "La contraseña nueva debe ser distinta." });

export async function cambiarClave(
  _previo: EstadoCambioClave,
  formulario: FormData,
): Promise<EstadoCambioClave> {
  const { actor } = await requerirSesion({ permitirCambioPendiente: true });

  const entrada = esquema.safeParse({
    actual: formulario.get("actual"),
    nueva: formulario.get("nueva"),
    confirmacion: formulario.get("confirmacion"),
  });
  if (!entrada.success) return { error: entrada.error.issues[0]?.message ?? "Revisa los datos." };

  try {
    await obtenerAuth().api.changePassword({
      body: {
        currentPassword: entrada.data.actual,
        newPassword: entrada.data.nueva,
        revokeOtherSessions: true,
      },
      headers: await headers(),
    });
  } catch (error) {
    if (error instanceof APIError) return { error: "La contraseña actual no es correcta." };
    throw error;
  }

  await marcarClaveCambiada(actor.id, await obtenerIp());
  const desde = rutaDestinoSegura(formulario.get("desde"));
  // Si su rol exige doble factor y aún no lo tiene, ese paso sigue (acceso.md, 13.2.3).
  if (actor.debeConfigurarDosFactores) {
    redirect(
      desde === "/" ? "/configurar-2fa" : `/configurar-2fa?desde=${encodeURIComponent(desde)}`,
    );
  }
  redirect(desde);
}
