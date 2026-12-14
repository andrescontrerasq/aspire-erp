"use server";

import { rutaDestinoSegura, verificarCodigoDeIngreso } from "@aspire/core";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { obtenerAuth } from "@/servidor/auth";
import { MENSAJE_BLOQUEO, limitadorIngreso } from "@/servidor/limite-ingreso";
import { obtenerIp } from "@/servidor/sesion";

export interface EstadoCodigo {
  error?: string;
  /** El ingreso a medias venció: hay que volver a escribir la contraseña. */
  vencido?: boolean;
}

const esquema = z.object({
  codigo: z.string().max(32),
  tipo: z.enum(["app", "respaldo"]),
});

/** Segundo paso del ingreso con doble factor (docs/modulos/acceso.md, 13.2.4 a 13.2.6). */
export async function verificarCodigo(
  _previo: EstadoCodigo,
  formulario: FormData,
): Promise<EstadoCodigo> {
  const entrada = esquema.safeParse({
    codigo: formulario.get("codigo") ?? "",
    tipo: formulario.get("tipo"),
  });
  if (!entrada.success) return { error: "Escribe el código." };

  const ip = await obtenerIp();
  const ahora = new Date();
  if (ip && limitadorIngreso.bloqueado(ip, ahora)) return { error: MENSAJE_BLOQUEO };

  const resultado = await verificarCodigoDeIngreso({
    auth: obtenerAuth(),
    headers: await headers(),
    codigo: entrada.data.codigo,
    tipo: entrada.data.tipo,
    ip,
    ahora,
  });
  if (resultado.estado === "reto_vencido") {
    return {
      error: "Tu ingreso venció. Vuelve a escribir tu usuario y contraseña.",
      vencido: true,
    };
  }
  if (resultado.estado !== "ok") {
    if (ip) limitadorIngreso.registrarFallo(ip, ahora);
    return {
      error:
        resultado.estado === "bloqueado"
          ? MENSAJE_BLOQUEO
          : entrada.data.tipo === "app"
            ? "El código no es correcto. Revisa que sea el que muestra ahora tu app."
            : "Ese código de respaldo no es válido o ya se usó.",
    };
  }

  const desde = rutaDestinoSegura(formulario.get("desde"));
  if (resultado.debeCambiarClave) {
    redirect(
      desde === "/" ? "/cambiar-clave" : `/cambiar-clave?desde=${encodeURIComponent(desde)}`,
    );
  }
  // Con un código de respaldo, «Mi cuenta» le dice cuántos le quedan y le ofrece generar más.
  if (resultado.codigosRestantes !== null) redirect("/mi-cuenta?respaldo=usado");
  redirect(desde);
}
