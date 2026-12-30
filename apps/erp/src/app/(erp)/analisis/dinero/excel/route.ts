import {
  cuadroDinero,
  esErrorDeNegocio,
  esquemaFiltrosCuadro,
  hojasCuadroDinero,
} from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel del cuadro de banco y efectivo, con los mismos filtros que la pantalla (CB-P5). */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const r = await cuadroDinero(
      actor,
      esquemaFiltrosCuadro.parse({
        desde: p.get("desde"),
        hasta: p.get("hasta"),
        cuentaId: p.get("cuenta"),
      }),
    );
    return new Response(new Uint8Array(await generarReporteExcel(hojasCuadroDinero(r))), {
      headers: cabecerasReporte(`banco-y-efectivo-${r.desde}-a-${r.hasta}`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
