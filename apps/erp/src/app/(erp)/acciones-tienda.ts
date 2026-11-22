"use server";

import { listarTiendasDelActor } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { guardarTiendaActiva } from "@/servidor/caja";
import { requerirSesion } from "@/servidor/sesion";

/** Elige la tienda activa de la barra; vacío = todas. Solo se aceptan tiendas del usuario. */
export async function accionElegirTienda(tiendaId: string): Promise<void> {
  const { actor } = await requerirSesion();
  const id = z.union([z.uuid(), z.literal("")]).parse(tiendaId);
  if (id === "") {
    await guardarTiendaActiva(null);
  } else {
    const tiendas = await listarTiendasDelActor(actor);
    if (!tiendas.some((t) => t.id === id)) return;
    await guardarTiendaActiva(id);
  }
  revalidatePath("/", "layout");
}
