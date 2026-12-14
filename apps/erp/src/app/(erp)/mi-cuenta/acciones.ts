"use server";

import { definirPin, esErrorDeNegocio, regenerarCodigosRespaldo } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { obtenerAuth } from "@/servidor/auth";
import { crudo, ejecutar, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

export async function accionDefinirPin(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const pin = crudo(formulario, "pin");
  if (pin !== crudo(formulario, "confirmacion")) {
    return { error: "Los PIN no coinciden." };
  }
  const resultado = await ejecutar(
    () => definirPin(actor, crudo(formulario, "clave"), pin, ip),
    "PIN guardado.",
  );
  revalidatePath("/mi-cuenta");
  return resultado;
}

export interface EstadoRegenerar extends ResultadoAccion {
  codigosRespaldo?: string[];
}

/** 10 códigos de respaldo nuevos (acceso.md, 13.2.5): pide un código de la app y la contraseña. */
export async function accionRegenerarCodigos(
  _previo: EstadoRegenerar,
  formulario: FormData,
): Promise<EstadoRegenerar> {
  const { actor } = await requerirSesion();
  try {
    const { codigosRespaldo } = await regenerarCodigosRespaldo({
      auth: obtenerAuth(),
      headers: await headers(),
      actor,
      codigo: crudo(formulario, "codigo").slice(0, 32),
      clave: crudo(formulario, "clave"),
      ip: await obtenerIp(),
    });
    return { codigosRespaldo };
  } catch (error) {
    if (esErrorDeNegocio(error)) return { error: error.message };
    throw error;
  }
}
