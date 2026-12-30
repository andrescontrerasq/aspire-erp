"use server";

import {
  aprobarAjuste,
  buscarSkus,
  crearAjusteManual,
  puedeEnAlgunLocal,
  rechazarAjuste,
  type DatosAjusteManual,
  type SkuEncontrado,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// El id llega ligado desde el servidor (`.bind`), pero viaja por el cliente: se valida igual.
const esquemaId = z.uuid();

/** Líneas del formulario: cantidad positiva y si sale o entra. */
const esquemaLineas = z
  .array(
    z.object({
      skuId: z.uuid(),
      cantidad: z
        .number()
        .int("La cantidad es un número entero.")
        .min(1, "Cada cantidad es al menos 1."),
      sentido: z.enum(["sale", "entra"]),
      series: z.array(z.string().max(60)).max(999).optional(),
    }),
  )
  .min(1, "Agrega al menos un producto.");

const MAX_RESULTADOS = 30;

/** JSON del campo oculto; si no se puede leer, una lista vacía (y Zod avisa). */
function leerJson(valor: string | null): unknown {
  try {
    return JSON.parse(valor ?? "[]");
  } catch {
    return [];
  }
}

/** Búsqueda de SKUs para el ajuste: nombre, código o código de barras exacto. */
export async function accionBuscarParaAjuste(textoBuscado: string): Promise<SkuEncontrado[]> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "inventario.ajustar")) return [];
  const t = z.string().trim().min(1).max(60).safeParse(textoBuscado);
  if (!t.success) return [];
  return (await buscarSkus(actor, t.data)).slice(0, MAX_RESULTADOS);
}

export async function accionCrearAjuste(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let id = "";
  const resultado = await ejecutar(async () => {
    const lineas = esquemaLineas.parse(leerJson(texto(formulario, "lineas")));
    const creado = await crearAjusteManual(
      actor,
      {
        almacenId: texto(formulario, "almacenId") ?? "",
        motivo: (texto(formulario, "motivo") ?? "") as DatosAjusteManual["motivo"],
        observacion: texto(formulario, "observacion") ?? "",
        lineas: lineas.map((l) => ({
          skuId: l.skuId,
          diferencia: l.sentido === "sale" ? -l.cantidad : l.cantidad,
          ...(l.series ? { series: l.series } : {}),
        })),
      },
      ip,
    );
    id = creado.id;
  });
  if (resultado.error) return resultado;
  revalidatePath("/inventario/ajustes");
  redirect(`/inventario/ajustes/${id}?creado=1`);
}

export async function accionAprobarAjuste(ajusteId: string): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(ajusteId);
  const resultado = await ejecutar(
    () => aprobarAjuste(actor, id, ip),
    "Ajuste aprobado: el stock ya cambió.",
  );
  revalidatePath(`/inventario/ajustes/${id}`);
  revalidatePath("/inventario/ajustes");
  return resultado;
}

export async function accionRechazarAjuste(
  ajusteId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(ajusteId);
  const resultado = await ejecutar(
    () => rechazarAjuste(actor, id, texto(formulario, "motivo") ?? "", ip),
    "Ajuste rechazado: el stock no cambió.",
  );
  revalidatePath(`/inventario/ajustes/${id}`);
  revalidatePath("/inventario/ajustes");
  return resultado;
}
