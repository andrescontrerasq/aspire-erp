import {
  esErrorDeNegocio,
  esquemaFiltrosImpuestos,
  hojasRegistros,
  registrosDelMes,
} from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** Registros de ventas y compras del mes para el contador (contabilidad.md §12.5). */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const r = await registrosDelMes(actor, esquemaFiltrosImpuestos.parse({ mes: p.get("mes") }));
    return new Response(new Uint8Array(await generarReporteExcel(hojasRegistros(r))), {
      headers: cabecerasReporte(`registros-ventas-compras-${r.mes}`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
