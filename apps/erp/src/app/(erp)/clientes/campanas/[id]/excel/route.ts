import {
  esErrorDeNegocio,
  hojasResultadoCampana,
  listarCampanas,
  resultadoDeCampana,
} from "@aspire/core";
import { z } from "zod";
import { cabecerasReporte, generarReporteExcel } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** El resultado de la campaña en Excel, con los mismos números que la pantalla y sin nombres. */
export async function GET(
  _peticion: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { actor } = await requerirSesion();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return new Response("Campaña inválida.", { status: 400 });
  try {
    const r = await resultadoDeCampana(actor, id.data);
    const c = (await listarCampanas(actor)).find((k) => k.id === id.data);
    if (!r || !c) return new Response("La campaña aún no tiene resultado.", { status: 404 });
    return new Response(
      new Uint8Array(await generarReporteExcel(hojasResultadoCampana(c.nombre, r))),
      { headers: cabecerasReporte("resultado-campana") },
    );
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 403 });
    throw error;
  }
}
