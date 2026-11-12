"use server";

import { definirPin } from "@aspire/core";
import { revalidatePath } from "next/cache";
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
