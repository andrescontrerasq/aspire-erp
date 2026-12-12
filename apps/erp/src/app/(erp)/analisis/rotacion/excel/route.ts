import {
  esErrorDeNegocio,
  esquemaFiltrosRotacion,
  hojasRotacion,
  reporteRotacion,
} from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel de rotación y GMROI, con los mismos filtros y números que la pantalla (RT-09). */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const r = await reporteRotacion(
      actor,
      esquemaFiltrosRotacion.parse({
        desde: p.get("desde"),
        hasta: p.get("hasta"),
        localId: p.get("localId"),
        canal: p.get("canal"),
        categoriaId: p.get("categoriaId"),
        marcaId: p.get("marcaId"),
        agrupar: p.get("agrupar"),
      }),
    );
    return new Response(new Uint8Array(await generarReporteExcel(hojasRotacion(r))), {
      headers: cabecerasReporte(`rotacion-${r.desde}-a-${r.hasta}`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
