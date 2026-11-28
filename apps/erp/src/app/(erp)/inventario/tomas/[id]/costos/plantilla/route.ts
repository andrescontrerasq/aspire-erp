import {
  costosDeInventarioInicial,
  esErrorDeNegocio,
  filasPlantillaCostos,
  obtenerToma,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { z } from "zod";
import { cabecerasPlantillaCostos, generarPlantillaCostos } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** Plantilla .xlsx con lo contado en la toma inicial y los costos que ya tiene. */
export async function GET(
  _peticion: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "costos.ver")) {
    return new Response("No tienes permiso para ver costos.", { status: 403 });
  }
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return new Response("No existe.", { status: 404 });
  try {
    const toma = await obtenerToma(actor, id);
    if (toma.tipo !== "inicial" || !toma.ajuste) {
      return new Response("Esta toma no es un inventario inicial.", { status: 404 });
    }
    const { productos } = await costosDeInventarioInicial(actor, toma.ajuste.id);
    const contenido = await generarPlantillaCostos(filasPlantillaCostos(productos));
    return new Response(new Uint8Array(contenido), {
      headers: cabecerasPlantillaCostos(toma.numero),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 404 });
    throw error;
  }
}
