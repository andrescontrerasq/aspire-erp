import {
  esErrorDeNegocio,
  esquemaFiltrosLecturaPersonalizacion,
  hojasPersonalizacion,
  reportePersonalizacion,
} from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel de Análisis → Personalización, con los mismos filtros y números que la pantalla. */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const r = await reportePersonalizacion(
      actor,
      esquemaFiltrosLecturaPersonalizacion.parse({
        desde: p.get("desde"),
        hasta: p.get("hasta"),
        localId: p.get("localId"),
      }),
    );
    return new Response(new Uint8Array(await generarReporteExcel(hojasPersonalizacion(r))), {
      headers: cabecerasReporte(`personalizacion-${r.desde}-a-${r.hasta}`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
