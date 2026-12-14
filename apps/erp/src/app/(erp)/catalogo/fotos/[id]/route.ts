import { leerFotoErp, puedeEnAlgunLocal } from "@aspire/core";
import { z } from "zod";
import { obtenerSesionActual, tienePasoPendiente } from "@/servidor/sesion";

/**
 * La foto de un producto para las pantallas del ERP (docs/modulos/catalogo.md, 13.8): pide sesión
 * con `catalogo.ver` y lee el archivo del almacenamiento; el bucket nunca queda abierto.
 * `?miniatura=1` da la de 240 px. El archivo de un id nunca cambia: se guarda en caché del
 * navegador, solo para quien lo pidió.
 */
export async function GET(
  solicitud: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const sesion = await obtenerSesionActual();
  if (!sesion || tienePasoPendiente(sesion)) return new Response("Inicia sesión.", { status: 401 });
  if (!puedeEnAlgunLocal(sesion.actor, "catalogo.ver")) {
    return new Response("No tienes permiso para ver el catálogo.", { status: 403 });
  }
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return new Response("No existe esa foto.", { status: 404 });
  const miniatura = new URL(solicitud.url).searchParams.get("miniatura") === "1";
  const foto = await leerFotoErp(sesion.actor, id.data, { miniatura });
  if (!foto) return new Response("No existe esa foto.", { status: 404 });
  return new Response(new Uint8Array(foto.bytes), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
