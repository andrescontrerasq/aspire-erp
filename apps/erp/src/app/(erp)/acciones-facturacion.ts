"use server";

// «Reanudar» la cola de envío a SUNAT (docs/modulos/facturacion.md, sección 8, punto 5; E2b). La
// autorización (`comprobantes.reanudar`: solo admin) y la auditoría las hace `core`.
// **Revisión manual.**
import { reanudarCola } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { ejecutar, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

export async function accionReanudarCola(): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let mensaje = "";
  const resultado = await ejecutar(async () => {
    mensaje = (await reanudarCola(actor, { ip }))
      ? "Envío reanudado: los comprobantes pendientes salen en el próximo minuto."
      : "El envío ya estaba en marcha.";
  });
  revalidatePath("/", "layout");
  return resultado.error ? resultado : { ok: mensaje };
}
