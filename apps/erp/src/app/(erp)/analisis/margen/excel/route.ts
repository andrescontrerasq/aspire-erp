import { esErrorDeNegocio, esquemaFiltrosMargen, hojasMargen, reporteMargen } from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel del margen real, con los mismos filtros y números que la pantalla. */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const r = await reporteMargen(
      actor,
      esquemaFiltrosMargen.parse({
        desde: p.get("desde"),
        hasta: p.get("hasta"),
        localId: p.get("localId"),
        agrupar: p.get("agrupar"),
      }),
    );
    return new Response(new Uint8Array(await generarReporteExcel(hojasMargen(r))), {
      headers: cabecerasReporte(`margen-${r.desde}-a-${r.hasta}`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
