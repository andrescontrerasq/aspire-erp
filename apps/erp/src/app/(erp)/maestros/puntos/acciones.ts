"use server";

import { guardarParametrosPuntos } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

/** Número entero del formulario; `NaN` si no lo es (core lo rechaza con su mensaje). */
function entero(formulario: FormData, campo: string): number {
  const valor = texto(formulario, campo);
  return valor !== null && /^\d+$/.test(valor) ? Number(valor) : Number.NaN;
}

/** Guarda un juego nuevo de parámetros de puntos (puntos.md, regla 26). Solo `admin`. */
export async function accionGuardarParametrosPuntos(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      guardarParametrosPuntos(
        actor,
        {
          puntosPorSol: entero(formulario, "puntosPorSol"),
          valorPunto: texto(formulario, "valorPunto") ?? "",
          minimoCanje: entero(formulario, "minimoCanje"),
          multiploCanje: entero(formulario, "multiploCanje"),
          topePorcentaje: entero(formulario, "topePorcentaje"),
          diasDisponible: entero(formulario, "diasDisponible"),
          diasVencer: entero(formulario, "diasVencer"),
          diasAviso: entero(formulario, "diasAviso"),
        },
        ip,
      ),
    "Parámetros guardados. Rigen desde ahora: lo ya ganado no cambia.",
  );
  revalidatePath("/maestros/puntos");
  return resultado;
}
