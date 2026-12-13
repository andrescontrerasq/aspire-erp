import {
  esErrorDeNegocio,
  filasParaPlantillaStockMinimo,
  filasPlantillaStockMinimo,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { z } from "zod";
import { cabecerasPlantillaStockMinimo, generarPlantillaStockMinimo } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** Plantilla .xlsx con una fila por SKU activo del almacén elegido y sus mínimos de hoy. */
export async function GET(peticion: Request): Promise<Response> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "stock_minimo.gestionar")) {
    return new Response("No tienes permiso para definir stock mínimo.", { status: 403 });
  }
  const almacenId = new URL(peticion.url).searchParams.get("almacenId");
  if (!z.uuid().safeParse(almacenId).success) {
    return new Response("Elige un almacén.", { status: 400 });
  }
  try {
    const filas = await filasParaPlantillaStockMinimo(actor, z.uuid().parse(almacenId));
    const contenido = await generarPlantillaStockMinimo(filasPlantillaStockMinimo(filas));
    return new Response(new Uint8Array(contenido), {
      headers: cabecerasPlantillaStockMinimo(filas[0]?.almacen ?? "almacen"),
    });
  } catch (error) {
    if (esErrorDeNegocio(error)) return new Response(error.message, { status: 404 });
    throw error;
  }
}
