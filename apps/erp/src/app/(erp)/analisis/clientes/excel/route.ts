import { esErrorDeNegocio, hojasResumenSegmentos, resumenSegmentos } from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel del resumen por segmento, con los mismos números que la pantalla (sin nombres). */
export async function GET(): Promise<Response> {
  const { actor } = await requerirSesion();
  try {
    const corte = new Date();
    const r = await resumenSegmentos(actor, corte);
    return new Response(
      new Uint8Array(await generarReporteExcel(hojasResumenSegmentos(r, corte))),
      {
        headers: cabecerasReporte("clientes-por-segmento"),
      },
    );
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
