import {
  codigosDeLocales,
  esErrorDeNegocio,
  hojasAsistencia,
  resumenDeAsistencia,
} from "@aspire/core";
import { z } from "zod";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";
import { mesDe, rangoDelMes } from "../../fechas";

/** El Excel del mes para el contador: los mismos números que la pantalla (trabajador.md, sección 8). */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  const mes = mesDe(p.get("mes") ?? undefined);
  const local = z.uuid().safeParse(p.get("local"));
  try {
    const [filas, codigos] = await Promise.all([
      resumenDeAsistencia(actor, {
        ...rangoDelMes(mes),
        localId: local.success ? local.data : null,
      }),
      codigosDeLocales(),
    ]);
    return new Response(
      new Uint8Array(await generarReporteExcel(hojasAsistencia(filas, codigos))),
      {
        headers: cabecerasReporte(`asistencia-${mes}`),
      },
    );
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
