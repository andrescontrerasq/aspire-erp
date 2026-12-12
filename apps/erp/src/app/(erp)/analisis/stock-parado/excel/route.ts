import {
  esErrorDeNegocio,
  esquemaFiltrosStockParado,
  hojasStockParado,
  reporteStockParado,
} from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel del stock parado, con los mismos filtros y números que la pantalla. */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const r = await reporteStockParado(
      actor,
      esquemaFiltrosStockParado.parse({ dias: p.get("dias"), localId: p.get("localId") }),
    );
    return new Response(new Uint8Array(await generarReporteExcel(hojasStockParado(r))), {
      headers: cabecerasReporte(`stock-parado-${String(r.dias)}-dias`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
