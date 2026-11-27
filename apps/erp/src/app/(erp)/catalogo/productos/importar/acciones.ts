"use server";

import {
  autorizarImportacion,
  confirmarImportacion,
  previsualizarImportacion,
  type ResultadoImportacion,
  type VistaImportacion,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { ejecutar } from "@/servidor/acciones";
import { leerExcel } from "@/servidor/excel";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

export interface EstadoImportacion {
  error?: string;
  /** Vista previa del archivo subido. */
  vista?: VistaImportacion;
  /** Lo que se cargó al confirmar. */
  resultado?: ResultadoImportacion;
}

function archivoDe(f: FormData): File {
  const archivo = f.get("archivo");
  return archivo instanceof File ? archivo : new File([], "");
}

/**
 * Un solo punto de entrada: `paso = "previsualizar"` no escribe nada; `paso = "confirmar"`
 * vuelve a leer y validar el mismo archivo y lo carga todo o nada.
 */
export async function accionImportar(
  _previo: EstadoImportacion,
  f: FormData,
): Promise<EstadoImportacion> {
  const { actor } = await requerirSesion();
  const paso = f.get("paso") === "confirmar" ? "confirmar" : "previsualizar";
  const archivo = archivoDe(f);

  let estado: EstadoImportacion = {};
  const resultado = await ejecutar(async () => {
    // Primero el permiso: abrir un .xlsx cuesta memoria y CPU, y no es para quien no importa.
    autorizarImportacion(actor);
    const hoja = await leerExcel(archivo);
    if (paso === "previsualizar") {
      estado = { vista: await previsualizarImportacion(actor, hoja) };
    } else {
      estado = { resultado: await confirmarImportacion(actor, hoja, await obtenerIp()) };
    }
  });
  if (resultado.error) {
    // Si al confirmar algo cambió (otro usuario cargó el mismo código), se muestra la vista
    // al día para que se vea qué fila falla.
    if (paso === "confirmar") {
      const nueva = await ejecutar(async () => {
        estado = { vista: await previsualizarImportacion(actor, await leerExcel(archivo)) };
      });
      if (!nueva.error) return { ...estado, error: resultado.error };
    }
    return { error: resultado.error };
  }
  if (paso === "confirmar") revalidatePath("/catalogo/productos");
  return estado;
}
