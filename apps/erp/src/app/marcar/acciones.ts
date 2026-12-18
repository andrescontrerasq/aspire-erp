"use server";

import { esErrorDeNegocio, marcarAsistencia, type DatosMarca } from "@aspire/core";
import { ZodError } from "zod";
import { tokenEquipo } from "@/servidor/caja";

// Marcar asistencia (trabajador.md, 5.2): ruta pública, sin sesión. La puerta es el equipo de caja
// vinculado (su cookie) y las credenciales de quien marca; todo lo verifica `core`.

export interface MarcaHecha {
  nombres: string;
  tipo: "entrada" | "salida";
  /** ISO: la pantalla la muestra en Lima. */
  hora: string;
  local: string;
  guardada: boolean;
  debeCambiarPin: boolean;
}

export type RespuestaMarca = { ok: true; datos: MarcaHecha } | { ok: false; error: string };

export async function accionMarcar(datos: DatosMarca): Promise<RespuestaMarca> {
  try {
    const r = await marcarAsistencia(await tokenEquipo(), datos);
    return { ok: true, datos: { ...r, hora: r.hora.toISOString() } };
  } catch (error) {
    if (esErrorDeNegocio(error)) return { ok: false, error: error.message };
    if (error instanceof ZodError) return { ok: false, error: "Revisa lo que escribiste." };
    throw error;
  }
}
