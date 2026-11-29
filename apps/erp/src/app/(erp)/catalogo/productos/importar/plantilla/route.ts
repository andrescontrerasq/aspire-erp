import {
  listarCategorias,
  listarColores,
  listarDeportes,
  listarGruposTalla,
  listarMarcas,
  puedeEnAlgunLocal,
} from "@aspire/core";
import { CABECERAS_PLANTILLA, generarPlantilla } from "@/servidor/excel";
import { requerirSesion } from "@/servidor/sesion";

/** Descarga la plantilla .xlsx con los valores válidos de hoy. */
export async function GET(): Promise<Response> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "catalogo.gestionar")) {
    return new Response("No tienes permiso para importar productos.", { status: 403 });
  }
  const [categorias, marcas, deportes, grupos, colores] = await Promise.all([
    listarCategorias(actor),
    listarMarcas(actor),
    listarDeportes(actor),
    listarGruposTalla(actor),
    listarColores(actor),
  ]);
  const contenido = await generarPlantilla({ categorias, marcas, deportes, grupos, colores });
  return new Response(new Uint8Array(contenido), { headers: CABECERAS_PLANTILLA });
}
