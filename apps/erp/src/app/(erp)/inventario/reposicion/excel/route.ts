import {
  consultarReposicion,
  esErrorDeNegocio,
  esquemaFiltrosReposicion,
  hojasReposicion,
  listarSinMinimoConVentas,
} from "@aspire/core";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El Excel de la reposición, con los mismos filtros y números que la pantalla. */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  try {
    const filtros = esquemaFiltrosReposicion.parse({ almacenId: p.get("almacenId") });
    const vista = await consultarReposicion(actor, filtros);
    const sinMinimo =
      p.get("sinMinimo") === "1" ? await listarSinMinimoConVentas(actor, filtros) : null;
    return new Response(
      new Uint8Array(await generarReporteExcel(hojasReposicion(vista, sinMinimo))),
      {
        headers: cabecerasReporte("reposicion"),
      },
    );
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
