import {
  esErrorDeNegocio,
  esquemaFiltrosImpuestos,
  hojasImpuestos,
  reporteImpuestos,
} from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel de Análisis → Impuestos del mes, con el mismo mes y números que la pantalla. */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const r = await reporteImpuestos(actor, esquemaFiltrosImpuestos.parse({ mes: p.get("mes") }));
    return new Response(new Uint8Array(await generarReporteExcel(hojasImpuestos(r))), {
      headers: cabecerasReporte(`impuestos-${r.mes}`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
