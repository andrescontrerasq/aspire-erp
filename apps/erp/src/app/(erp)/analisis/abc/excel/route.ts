import { esErrorDeNegocio, esquemaFiltrosAbc, hojasAbc, reporteAbc } from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel del ABC, con los mismos filtros y números que la pantalla (RT-09). */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const r = await reporteAbc(
      actor,
      esquemaFiltrosAbc.parse({
        desde: p.get("desde"),
        hasta: p.get("hasta"),
        localId: p.get("localId"),
        canal: p.get("canal"),
        categoriaId: p.get("categoriaId"),
        marcaId: p.get("marcaId"),
        nivel: p.get("nivel"),
      }),
    );
    return new Response(new Uint8Array(await generarReporteExcel(hojasAbc(r))), {
      headers: cabecerasReporte(`abc-${r.desde}-a-${r.hasta}`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
