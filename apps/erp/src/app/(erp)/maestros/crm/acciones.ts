"use server";

import { guardarParametrosCrm } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

/** Número entero del formulario; `NaN` si no lo es (core lo rechaza con su mensaje). */
function entero(formulario: FormData, campo: string): number {
  const valor = texto(formulario, campo);
  return valor !== null && /^\d+$/.test(valor) ? Number(valor) : Number.NaN;
}

/** Guarda un juego nuevo de parámetros del CRM (crm.md, reglas 17 y 18). Solo `admin`. */
export async function accionGuardarParametrosCrm(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      guardarParametrosCrm(
        actor,
        {
          nuevoDias: entero(formulario, "nuevoDias"),
          dormidoMinCompras: entero(formulario, "dormidoMinCompras"),
          dormidoDias: entero(formulario, "dormidoDias"),
          riesgoDesdeDias: entero(formulario, "riesgoDesdeDias"),
          riesgoMinCompras: entero(formulario, "riesgoMinCompras"),
          frecuenteMinCompras: entero(formulario, "frecuenteMinCompras"),
          ventanaDias: entero(formulario, "ventanaDias"),
          contactoPausaDias: entero(formulario, "contactoPausaDias"),
          puntosRegaloMax: entero(formulario, "puntosRegaloMax"),
          plantillas: {
            en_riesgo: texto(formulario, "plantillaEnRiesgo") ?? "",
            dormido: texto(formulario, "plantillaDormido") ?? "",
            nuevo: texto(formulario, "plantillaNuevo") ?? "",
            general: texto(formulario, "plantillaGeneral") ?? "",
          },
        },
        ip,
      ),
    "Parámetros guardados. Las listas ya usan los nuevos valores.",
  );
  revalidatePath("/maestros/crm");
  return resultado;
}
