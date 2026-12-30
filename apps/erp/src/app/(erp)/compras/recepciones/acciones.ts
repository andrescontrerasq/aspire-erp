"use server";

import {
  crearRecepcionSinOrden,
  liberarRecepcion,
  rechazarRecepcion,
  type DatosRecepcionSinOrden,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { seriesPorSku } from "@/servidor/series";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const RUTA = "/compras/recepciones";
// Los ids llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const esquemaId = z.uuid();

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function refrescar(id?: string) {
  revalidatePath(RUTA);
  revalidatePath("/compras/por-liberar");
  if (id) revalidatePath(`${RUTA}/${id}`);
}

/** Cabecera y líneas del formulario (los mismos campos que la orden). */
function leerCompra(f: FormData): DatosRecepcionSinOrden {
  let lineas: unknown = [];
  try {
    lineas = JSON.parse(texto(f, "lineas") ?? "[]");
  } catch {
    lineas = [];
  }
  return {
    proveedorId: texto(f, "proveedorId") ?? "",
    almacenId: texto(f, "almacenDestinoId") ?? "",
    conCreditoFiscal: texto(f, "comprobante") !== "sin_factura",
    guiaProveedor: texto(f, "guiaProveedor") ?? "",
    observacion: texto(f, "observacion") ?? "",
    // Llegan tal cual: `core` valida cada línea con su esquema y avisa qué está mal.
    lineas: (Array.isArray(lineas) ? lineas : []) as DatosRecepcionSinOrden["lineas"],
    series: seriesPorSku(f),
  };
}

/** Una cantidad vacía o con decimales llega como `null` en el JSON: se avisa en español. */
function cantidadesValidas(datos: DatosRecepcionSinOrden): boolean {
  return datos.lineas.every(
    (l) => typeof l.cantidad === "number" && Number.isInteger(l.cantidad) && l.cantidad > 0,
  );
}

/** Registra la compra sin orden: queda por liberar y no entra al stock todavía. */
export async function accionCrearCompraSinOrden(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const datos = leerCompra(f);
  if (!cantidadesValidas(datos)) {
    return { error: "Revisa las cantidades: cada una es un número entero mayor que cero." };
  }
  let id = "";
  const resultado = await ejecutar(async () => {
    id = (await crearRecepcionSinOrden(actor, datos, ip)).id;
  });
  if (resultado.error) return resultado;
  refrescar();
  redirect(`${RUTA}/${id}?hecho=registrada`);
}

/** Tras liberar o rechazar, el botón ya no aplica: se vuelve al detalle con un aviso. */
function alDetalle(id: string, hecho: string, resultado: ResultadoAccion): ResultadoAccion {
  if (resultado.error) return resultado;
  refrescar(id);
  // Con la última liberación entra al stock.
  revalidatePath("/inventario/stock");
  redirect(`${RUTA}/${id}?hecho=${hecho}`);
}

export async function accionLiberarRecepcion(recepcionId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(recepcionId);
  return alDetalle(id, "liberada", await ejecutar(() => liberarRecepcion(actor, id, ip)));
}

export async function accionRechazarRecepcion(
  recepcionId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(recepcionId);
  return alDetalle(
    id,
    "rechazada",
    await ejecutar(() => rechazarRecepcion(actor, id, texto(f, "motivo") ?? "", ip)),
  );
}
