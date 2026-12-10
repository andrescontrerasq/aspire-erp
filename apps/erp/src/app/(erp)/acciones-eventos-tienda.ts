"use server";

// «Reintentar» los eventos a la tienda web que quedaron fallidos (docs/modulos/tienda.md, sección 8,
// punto 29; entrega 1.3). La autorización (`tienda.eventos`: admin y operaciones) y la auditoría
// las hace `core`. **Revisión manual.**
import { reintentarEventosFallidos } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { ejecutar, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

export async function accionReintentarEventos(): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let mensaje = "";
  const resultado = await ejecutar(async () => {
    const r = await reintentarEventosFallidos(actor, { ip });
    mensaje =
      r.noValidos > 0
        ? `${String(r.reintentados)} reenviados; ${String(r.noValidos)} ya no cumplen el contrato y los corrige la reconciliación.`
        : `${String(r.reintentados)} reenviados: salen en el próximo minuto.`;
  });
  revalidatePath("/", "layout");
  return resultado.error ? resultado : { ok: mensaje };
}
