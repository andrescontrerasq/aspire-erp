"use server";

import { buscarSkus, puedeEnAlgunLocal, recibirOrden, type SkuEncontrado } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { seriesPorSku } from "@/servidor/series";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// El id de la orden llega ligado desde el servidor (`.bind`), pero viaja por el cliente.
const esquemaId = z.uuid();
const esquemaLecturas = z.array(z.object({ skuId: z.uuid(), cantidad: z.number() }));
const MAX_RESULTADOS = 30;

/** JSON del campo oculto; si no se puede leer, una lista vacía (y core avisa). */
function leerLecturas(valor: string | null): { skuId: string; cantidad: number }[] {
  try {
    return esquemaLecturas.parse(JSON.parse(valor ?? "[]"));
  } catch {
    return [];
  }
}

/** Búsqueda de SKUs al recibir: nombre, código o código de barras exacto. */
export async function accionBuscarParaRecibir(textoBuscado: string): Promise<SkuEncontrado[]> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.recibir")) return [];
  const t = z.string().trim().min(1).max(60).safeParse(textoBuscado);
  if (!t.success) return [];
  return (await buscarSkus(actor, t.data)).slice(0, MAX_RESULTADOS);
}

export async function accionRecibirOrden(
  ordenId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(ordenId);
  let recepcionId = "";
  const resultado = await ejecutar(async () => {
    const r = await recibirOrden(
      actor,
      {
        ordenId: id,
        guiaProveedor: texto(formulario, "guiaProveedor") ?? "",
        observacion: texto(formulario, "observacion") ?? "",
        lecturas: leerLecturas(texto(formulario, "lecturas")),
        series: seriesPorSku(formulario),
      },
      ip,
    );
    recepcionId = r.id;
  });
  if (resultado.error) return resultado;
  revalidatePath("/compras/por-recibir");
  revalidatePath(`/compras/ordenes/${id}`);
  redirect(`/compras/por-recibir/recibida/${recepcionId}`);
}
