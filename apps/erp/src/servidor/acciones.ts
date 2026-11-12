import { esErrorDeNegocio } from "@aspire/core";
import { ZodError } from "zod";

/** Lo que devuelve una Server Action a su formulario. */
export interface ResultadoAccion {
  error?: string;
  ok?: string;
  /**
   * Lo que se envió, para volver a mostrarlo si hubo error (React vacía el formulario al
   * terminar la acción). Nunca incluye contraseñas ni PIN.
   */
  valores?: Record<string, string | string[] | null>;
}

/**
 * Ejecuta la acción y convierte los errores esperados (reglas de negocio, permisos,
 * validación) en un mensaje para la pantalla. Cualquier otro error se propaga: nunca se traga.
 * `redirect()` va fuera, después de esta función, porque Next lo implementa con un error.
 */
export async function ejecutar(
  accion: () => Promise<unknown>,
  mensajeOk?: string,
): Promise<ResultadoAccion> {
  try {
    await accion();
    return mensajeOk ? { ok: mensajeOk } : {};
  } catch (error) {
    if (esErrorDeNegocio(error)) return { error: error.message };
    if (error instanceof ZodError)
      return { error: error.issues[0]?.message ?? "Revisa los datos." };
    throw error;
  }
}

/** Texto de un campo del formulario, o `null` si vino vacío. */
export function texto(formulario: FormData, campo: string): string | null {
  const valor = formulario.get(campo);
  if (typeof valor !== "string") return null;
  const limpio = valor.trim();
  return limpio === "" ? null : limpio;
}

/** Valor tal cual (sin recortar espacios), para contraseñas y PIN. */
export function crudo(formulario: FormData, campo: string): string {
  const valor = formulario.get(campo);
  return typeof valor === "string" ? valor : "";
}
