"use server";

import {
  aplicarCambioMasivo,
  cambiarEstadoLista,
  crearLista,
  guardarEscalasDeVarios,
  renombrarLista,
  type FilaEscala,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Los id llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const id = z.uuid();
const MAX_ESCALAS = 4;

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

/** Acepta "59,90" como "59.90" (comodidad al escribir); el resto lo valida core. */
function normalizarPrecio(valor: string): string {
  return /^\d+,\d{1,2}$/.test(valor) ? valor.replace(",", ".") : valor;
}

/** Lee las filas "desde N unidades → precio" del formulario. Las vacías se ignoran. */
function leerEscalas(f: FormData): FilaEscala[] | string {
  const filas: FilaEscala[] = [];
  for (let i = 0; i < MAX_ESCALAS; i++) {
    const cantidad = texto(f, `cantidad_${String(i)}`);
    const precio = texto(f, `precio_${String(i)}`);
    if (cantidad === null && precio === null) continue;
    if (cantidad === null || precio === null) {
      return "Cada escala necesita la cantidad y el precio.";
    }
    if (!/^\d{1,5}$/.test(cantidad)) return `La cantidad "${cantidad}" no es un número entero.`;
    filas.push({ cantidadMinima: Number.parseInt(cantidad, 10), precio: normalizarPrecio(precio) });
  }
  return filas;
}

export async function accionGuardarEscalas(
  listaId: string,
  productoId: string,
  skuIds: string[],
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const escalas = leerEscalas(f);
  if (typeof escalas === "string") return { error: escalas };
  let cambiados = 0;
  const resultado = await ejecutar(async () => {
    cambiados = await guardarEscalasDeVarios(
      actor,
      id.parse(listaId),
      z.array(id).min(1).parse(skuIds),
      escalas,
      ip,
    );
  });
  revalidatePath(`/catalogo/precios/${productoId}`);
  revalidatePath(`/catalogo/productos/${productoId}`);
  if (resultado.error) return resultado;
  return { ok: cambiados ? "Precios guardados." : "No había cambios." };
}

export async function accionCrearLista(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => crearLista(actor, { nombre: texto(f, "nombre") ?? "" }, ip),
    "Lista creada.",
  );
  revalidatePath("/catalogo/listas");
  return resultado;
}

export async function accionRenombrarLista(
  listaId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => renombrarLista(actor, id.parse(listaId), { nombre: texto(f, "nombre") ?? "" }, ip),
    "Nombre guardado.",
  );
  revalidatePath("/catalogo/listas");
  return resultado;
}

export async function accionEstadoLista(
  listaId: string,
  activo: boolean,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(() =>
    cambiarEstadoLista(actor, id.parse(listaId), z.boolean().parse(activo), ip),
  );
  revalidatePath("/catalogo/listas");
  return resultado;
}

export async function accionAplicarMasivo(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let cambiados = 0;
  const resultado = await ejecutar(async () => {
    cambiados = await aplicarCambioMasivo(
      actor,
      {
        listaId: texto(f, "listaId") ?? "",
        categoriaId: texto(f, "categoriaId"),
        marcaId: texto(f, "marcaId"),
        porcentaje: texto(f, "porcentaje") ?? "",
        a90: f.get("a90") === "1",
      },
      ip,
    );
  });
  revalidatePath("/catalogo", "layout");
  if (resultado.error) return resultado;
  return { ok: `Precios actualizados en ${String(cambiados)} SKU.` };
}
