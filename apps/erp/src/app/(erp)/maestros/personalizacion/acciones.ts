"use server";

import { crearTarifa, editarTarifa } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Tarifas de personalización (personalizacion.md, PZ-P5). Solo el admin
// (`personalizacion.tarifas`); `core` lo verifica en cada acción.
const soles = (f: FormData) => texto(f, "precio")?.replace(",", ".") ?? "";

export async function accionCrearTarifa(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () => crearTarifa(actor, { nombre: texto(f, "nombre") ?? "", precio: soles(f) }, ip),
    "Tarifa creada.",
  );
  revalidatePath("/maestros/personalizacion");
  return resultado;
}

export async function accionEditarTarifa(
  tarifaId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const resultado = await ejecutar(
    () =>
      editarTarifa(
        actor,
        z.uuid().parse(tarifaId),
        { nombre: texto(f, "nombre") ?? "", precio: soles(f), activo: f.get("activo") === "on" },
        ip,
      ),
    "Tarifa guardada. Los pedidos ya registrados mantienen su precio.",
  );
  revalidatePath("/maestros/personalizacion");
  return resultado;
}
