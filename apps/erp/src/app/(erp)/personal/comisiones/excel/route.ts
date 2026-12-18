import {
  codigosDeLocales,
  comisionesDelMes,
  esErrorDeNegocio,
  hojasComisiones,
} from "@aspire/core";
import { z } from "zod";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";
import { mesDe } from "../../fechas";

/** El Excel de comisiones del mes para el contador: los mismos números que la pantalla. */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  const p = new URL(peticion.url).searchParams;
  const mes = mesDe(p.get("mes") ?? undefined);
  const local = z.uuid().safeParse(p.get("local"));
  try {
    const [r, codigos] = await Promise.all([
      comisionesDelMes(actor, { mes, localId: local.success ? local.data : null }),
      codigosDeLocales(),
    ]);
    return new Response(new Uint8Array(await generarReporteExcel(hojasComisiones(r, codigos))), {
      headers: cabecerasReporte(`comisiones-${mes}`),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
