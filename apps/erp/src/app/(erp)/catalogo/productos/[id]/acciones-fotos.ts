"use server";

import { quitarFoto, subirFoto } from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Fotos de producto (docs/modulos/catalogo.md, 13.8). El permiso (`catalogo.gestionar`) lo verifica
// `core`; los id llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const id = z.uuid();
/** Vacío = el producto sin color. */
const colorDe = (colorId: string) => (colorId === "" ? null : id.parse(colorId));

/** Lo que pesa el archivo se revisa en `core` (5 MB); el cuerpo de la acción llega hasta 6 MB. */
function archivoDe(f: FormData): File | null {
  const archivo = f.get("foto");
  return archivo instanceof File && archivo.size > 0 ? archivo : null;
}

export async function accionSubirFoto(
  productoId: string,
  colorId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const archivo = archivoDe(f);
  if (!archivo) return { error: "Elige una foto JPG, PNG o WebP." };
  let mensaje = "";
  const resultado = await ejecutar(async () => {
    const r = await subirFoto(
      actor,
      {
        productoId: id.parse(productoId),
        colorId: colorDe(colorId),
        archivo: new Uint8Array(await archivo.arrayBuffer()),
      },
      ip,
    );
    mensaje = r.mensaje;
  });
  revalidatePath(`/catalogo/productos/${productoId}`);
  revalidatePath("/catalogo/productos");
  return resultado.error ? resultado : { ok: mensaje };
}

export async function accionQuitarFoto(
  productoId: string,
  colorId: string,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const quitada: { aviso: string | null } = { aviso: null };
  const resultado = await ejecutar(async () => {
    const r = await quitarFoto(
      actor,
      { productoId: id.parse(productoId), colorId: colorDe(colorId) },
      ip,
    );
    quitada.aviso = r.aviso;
  });
  revalidatePath(`/catalogo/productos/${productoId}`);
  revalidatePath("/catalogo/productos");
  return resultado.error
    ? resultado
    : { ok: quitada.aviso ? `Foto quitada. ${quitada.aviso}` : "Foto quitada." };
}
