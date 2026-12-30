"use server";

import {
  abrirToma,
  autorizarCostosExcel,
  anularToma,
  borrarUltimaLectura,
  cerrarConteoDeToma,
  esErrorDeNegocio,
  cerrarTomaDeInventario,
  guardarCostosIniciales,
  leerCostosInicialesDeExcel,
  marcarZonaContada,
  registrarLectura,
  type CostosExcel,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { HOJA_COSTOS, leerExcel } from "@/servidor/excel";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// Los ids llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const esquemaId = z.uuid();

export async function accionAbrirToma(
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  let id = "";
  const resultado = await ejecutar(async () => {
    const creada = await abrirToma(
      actor,
      {
        almacenId: texto(formulario, "almacenId") ?? "",
        tipo: (texto(formulario, "tipo") ?? "") as "completa",
        categoriaIds: formulario.getAll("categoriaIds").filter((v) => typeof v === "string"),
        marcaIds: formulario.getAll("marcaIds").filter((v) => typeof v === "string"),
        zonas: (texto(formulario, "zonas") ?? "").split(/\r?\n/).filter((z) => z.trim() !== ""),
      },
      ip,
    );
    id = creada.id;
  });
  if (resultado.error) return resultado;
  revalidatePath("/inventario/tomas");
  redirect(`/inventario/tomas/${id}`);
}

function refrescar(id: string) {
  revalidatePath(`/inventario/tomas/${id}`);
  revalidatePath("/inventario/tomas");
}

export async function accionCerrarConteo(tomaId: string): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(tomaId);
  let mensaje = "";
  const resultado = await ejecutar(async () => {
    const { recuento } = await cerrarConteoDeToma(actor, id, ip);
    mensaje =
      recuento === 0
        ? "Todo cuadró: la toma quedó cerrada."
        : `Conteo cerrado. Hay que recontar ${recuento === 1 ? "1 producto" : `${String(recuento)} productos`}.`;
  });
  refrescar(id);
  return resultado.error ? resultado : { ok: mensaje };
}

export async function accionCerrarToma(tomaId: string): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(tomaId);
  const resultado = await ejecutar(
    () => cerrarTomaDeInventario(actor, id, ip),
    "Toma cerrada. El ajuste queda pendiente de aprobación.",
  );
  refrescar(id);
  return resultado;
}

export async function accionAnularToma(tomaId: string): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const id = esquemaId.parse(tomaId);
  const resultado = await ejecutar(() => anularToma(actor, id, ip), "Toma anulada.");
  refrescar(id);
  return resultado;
}

/** Resultado de una lectura para la pantalla de conteo (con o sin error). */
export interface ResultadoLectura {
  ok: boolean;
  mensaje: string;
  /** El código es de un producto con serie: la pantalla pasa a pedir sus series (garantias.md 4.5). */
  pideSerie?: boolean;
}

export async function accionRegistrarLectura(entrada: {
  tomaId: string;
  zonaId: string | null;
  codigo: string;
  cantidad: number;
  serie?: string;
}): Promise<ResultadoLectura> {
  const { actor } = await requerirSesion();
  let mensaje = "";
  let pideSerie = false;
  const resultado = await ejecutar(async () => {
    try {
      const leida = await registrarLectura(actor, entrada);
      mensaje = `${leida.codigoSku} · ${leida.producto} · +${String(leida.cantidad)}`;
    } catch (error) {
      if (esErrorDeNegocio(error) && error.codigo === "SERIE_REQUERIDA") pideSerie = true;
      throw error;
    }
  });
  revalidatePath(`/inventario/tomas/${entrada.tomaId}/contar`);
  if (pideSerie) {
    return {
      ok: false,
      pideSerie,
      mensaje: "Este producto se cuenta por serie: escanea su serie.",
    };
  }
  return resultado.error ? { ok: false, mensaje: resultado.error } : { ok: true, mensaje };
}

export async function accionBorrarUltima(entrada: {
  tomaId: string;
  zonaId: string | null;
}): Promise<ResultadoLectura> {
  const { actor } = await requerirSesion();
  const resultado = await ejecutar(() => borrarUltimaLectura(actor, entrada));
  revalidatePath(`/inventario/tomas/${entrada.tomaId}/contar`);
  return resultado.error
    ? { ok: false, mensaje: resultado.error }
    : { ok: true, mensaje: "Última lectura borrada." };
}

export async function accionMarcarZona(tomaId: string, zonaId: string): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const id = esquemaId.parse(tomaId);
  const resultado = await ejecutar(
    () => marcarZonaContada(actor, { tomaId: id, zonaId: esquemaId.parse(zonaId) }),
    "Zona marcada como contada.",
  );
  refrescar(id);
  revalidatePath(`/inventario/tomas/${id}/contar`);
  return resultado;
}

export async function accionGuardarCostos(
  ajusteId: string,
  tomaId: string,
  _previo: ResultadoAccion,
  formulario: FormData,
): Promise<ResultadoAccion> {
  const { actor } = await requerirSesion();
  const ip = await obtenerIp();
  const porProducto: { productoId: string; costo: string; estimado: boolean }[] = [];
  const porSku: { skuId: string; costo: string; estimado: boolean }[] = [];
  for (const [clave, valor] of formulario.entries()) {
    if (typeof valor !== "string" || valor.trim() === "") continue;
    const producto = /^costo-producto-(.+)$/.exec(clave)?.[1];
    const sku = /^costo-sku-(.+)$/.exec(clave)?.[1];
    if (producto) {
      porProducto.push({
        productoId: producto,
        costo: valor.trim(),
        estimado: formulario.get(`estimado-producto-${producto}`) === "on",
      });
    } else if (sku) {
      porSku.push({
        skuId: sku,
        costo: valor.trim(),
        estimado: formulario.get(`estimado-sku-${sku}`) === "on",
      });
    }
  }
  let mensaje = "";
  const resultado = await ejecutar(async () => {
    const { sinCosto } = await guardarCostosIniciales(
      actor,
      { ajusteId: esquemaId.parse(ajusteId), porProducto, porSku },
      ip,
    );
    mensaje =
      sinCosto === 0
        ? "Costos guardados. Ya se puede aprobar el inventario inicial."
        : `Costos guardados. Faltan ${String(sinCosto)} SKUs sin costo.`;
  });
  revalidatePath(`/inventario/tomas/${esquemaId.parse(tomaId)}/costos`);
  return resultado.error ? resultado : { ok: mensaje };
}

export interface EstadoCostosExcel {
  error?: string;
  /** Lo leído del archivo; la pantalla lo copia a sus campos sin guardar. */
  costos?: CostosExcel;
  /** Para que la pantalla aplique cada lectura una sola vez. */
  lectura?: number;
}

/** Lee el Excel de costos de un inventario inicial. No guarda nada. */
export async function accionLeerCostosExcel(
  ajusteId: string,
  _previo: EstadoCostosExcel,
  formulario: FormData,
): Promise<EstadoCostosExcel> {
  const { actor } = await requerirSesion();
  const valor = formulario.get("archivo");
  const archivo = valor instanceof File ? valor : new File([], "");
  let costos: CostosExcel | undefined;
  const resultado = await ejecutar(async () => {
    // Primero el permiso: abrir un .xlsx cuesta memoria y CPU, y no es para quien no ve costos.
    autorizarCostosExcel(actor);
    const hoja = await leerExcel(archivo, HOJA_COSTOS);
    costos = await leerCostosInicialesDeExcel(actor, esquemaId.parse(ajusteId), hoja);
  });
  if (resultado.error) return { error: resultado.error };
  return { costos, lectura: Date.now() };
}
