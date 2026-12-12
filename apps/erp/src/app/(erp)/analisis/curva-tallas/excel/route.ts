import {
  esErrorDeNegocio,
  esquemaFiltrosCurva,
  hojasCurvaTallas,
  reporteCurvaTallas,
} from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel de la curva de tallas, con los mismos filtros y números que la pantalla (CT-07). */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const r = await reporteCurvaTallas(
      actor,
      esquemaFiltrosCurva.parse({
        desde: p.get("desde"),
        hasta: p.get("hasta"),
        localId: p.get("localId"),
      }),
    );
    return new Response(new Uint8Array(await generarReporteExcel(hojasCurvaTallas(r))), {
      headers: cabecerasReporte(`curva-tallas-${r.desde}-a-${r.hasta}`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
