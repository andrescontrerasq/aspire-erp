"use server";

import {
  anularOrden,
  buscarSkus,
  calcularLineaCompra,
  cerrarOrden,
  copiarOrden,
  crearOrden,
  editarOrden,
  enviarOrdenALiberacion,
  esErrorDeNegocio,
  esquemaLineaCompra,
  liberarOrden,
  puedeEnAlgunLocal,
  rechazarOrden,
  referenciasCostoCompra,
  retirarOrdenABorrador,
  totalesCompra,
  type DatosOrden,
  type LineaCompraCalculada,
  type SkuEncontrado,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";
import type { CalculoOrden, LineaDigitada } from "./tipos";

const RUTA = "/compras/ordenes";
// Los ids llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const esquemaId = z.uuid();
const MAX_RESULTADOS = 30;

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function refrescar(id?: string) {
  revalidatePath(RUTA);
  revalidatePath("/compras/por-liberar");
  if (id) revalidatePath(`${RUTA}/${id}`);
}

/** Búsqueda de SKUs para armar la orden: nombre, código o código de barras exacto. */
export async function accionBuscarSkuCompra(textoBuscado: string): Promise<SkuEncontrado[]> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.gestionar")) return [];
  const t = z.string().trim().min(1).max(60).safeParse(textoBuscado);
  if (!t.success) return [];
  return (await buscarSkus(actor, t.data)).slice(0, MAX_RESULTADOS);
}

const esquemaCalculo = z.object({
  almacenId: z.uuid().nullable(),
  lineas: z
    .array(
      z.object({
        clave: z.string().max(80),
        skuId: z.uuid(),
        cantidad: z.number(),
        afectacionIgv: z.enum(["10", "20", "30"]),
        precio: z.object({
          tipo: z.enum(["valor_unitario", "precio_unitario", "total_linea"]),
          monto: z.string().max(30),
        }),
      }),
    )
    .max(500),
});

/**
 * Montos de cada línea mientras se digita, calculados por `core` (sin `number` para dinero), y
 * el último costo y el promedio de cada SKU como referencia. No guarda nada.
 */
export async function accionCalcularOrden(entrada: {
  almacenId: string | null;
  lineas: LineaDigitada[];
}): Promise<CalculoOrden> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.gestionar")) {
    return { lineas: {}, totales: null, referencias: {} };
  }
  const datos = esquemaCalculo.parse(entrada);

  const lineas: CalculoOrden["lineas"] = {};
  const calculadas: LineaCompraCalculada[] = [];
  for (const l of datos.lineas) {
    if (l.precio.monto.trim() === "") {
      lineas[l.clave] = { error: "Escribe el precio." };
      continue;
    }
    if (!Number.isInteger(l.cantidad) || l.cantidad <= 0) {
      lineas[l.clave] = { error: "La cantidad debe ser un número entero mayor que cero." };
      continue;
    }
    // El mismo esquema con que `core` valida al guardar (formato del monto).
    const linea = esquemaLineaCompra.safeParse(l);
    if (!linea.success) {
      lineas[l.clave] = { error: linea.error.issues[0]?.message ?? "Revisa la línea." };
      continue;
    }
    try {
      const c = calcularLineaCompra({
        cantidad: linea.data.cantidad,
        afectacionIgv: linea.data.afectacionIgv,
        entrada: linea.data.precio,
      });
      calculadas.push(c);
      lineas[l.clave] = {
        valorUnitario: formatoCosto(c.valorUnitario),
        igv: formatoSoles(c.igv),
        total: formatoSoles(c.total),
      };
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      lineas[l.clave] = { error: error.message };
    }
  }
  const completo = calculadas.length > 0 && calculadas.length === datos.lineas.length;
  const totales = completo ? totalesCompra(calculadas) : null;

  const referencias: CalculoOrden["referencias"] = {};
  if (datos.almacenId && datos.lineas.length > 0 && puedeEnAlgunLocal(actor, "costos.ver")) {
    const skuIds = [...new Set(datos.lineas.map((l) => l.skuId))];
    for (const r of await referenciasCostoCompra(actor, { almacenId: datos.almacenId, skuIds })) {
      referencias[r.skuId] = {
        ultimoCosto: r.ultimoCosto ? formatoCosto(r.ultimoCosto) : null,
        costoPromedio: r.costoPromedio ? formatoCosto(r.costoPromedio) : null,
      };
    }
  }

  return {
    lineas,
    totales: totales && {
      baseImponible: formatoSoles(totales.baseImponible),
      igv: formatoSoles(totales.igv),
      total: formatoSoles(totales.total),
    },
    referencias,
  };
}

/** Cabecera y líneas del formulario. Las líneas llegan como JSON en un campo oculto. */
function leerOrden(f: FormData): DatosOrden {
  let lineas: unknown = [];
  try {
    lineas = JSON.parse(texto(f, "lineas") ?? "[]");
  } catch {
    lineas = [];
  }
  return {
    proveedorId: texto(f, "proveedorId") ?? "",
    almacenDestinoId: texto(f, "almacenDestinoId") ?? "",
    fecha: texto(f, "fecha") ?? "",
    conCreditoFiscal: texto(f, "comprobante") !== "sin_factura",
    observacion: texto(f, "observacion") ?? "",
    // Llegan tal cual: `core` valida cada línea con su esquema y avisa qué está mal.
    lineas: (Array.isArray(lineas) ? lineas : []) as DatosOrden["lineas"],
  };
}

const CANTIDAD_INVALIDA: ResultadoAccion = {
  error: "Revisa las cantidades: cada una es un número entero mayor que cero.",
};

/** Una cantidad vacía o con decimales llega como `null` en el JSON: se avisa en español. */
function cantidadesValidas(datos: DatosOrden): boolean {
  return datos.lineas.every(
    (l) => typeof l.cantidad === "number" && Number.isInteger(l.cantidad) && l.cantidad > 0,
  );
}

export async function accionCrearOrden(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const datos = leerOrden(f);
  if (!cantidadesValidas(datos)) return CANTIDAD_INVALIDA;
  let id = "";
  const resultado = await ejecutar(async () => {
    id = (await crearOrden(actor, datos, ip)).id;
  });
  if (resultado.error) return resultado;
  refrescar();
  redirect(`${RUTA}/${id}?creada=1`);
}

export async function accionEditarOrden(
  ordenId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(ordenId);
  const datos = leerOrden(f);
  if (!cantidadesValidas(datos)) return CANTIDAD_INVALIDA;
  const resultado = await ejecutar(() => editarOrden(actor, id, datos, ip));
  if (resultado.error) return resultado;
  refrescar(id);
  redirect(`${RUTA}/${id}?guardada=1`);
}

/**
 * Tras enviar, liberar, rechazar, cerrar o anular, el botón que se usó ya no aplica al nuevo
 * estado: se vuelve al detalle con un aviso (`?hecho=`) en vez de un mensaje junto al botón.
 */
function alDetalle(id: string, hecho: string, resultado: ResultadoAccion): ResultadoAccion {
  if (resultado.error) return resultado;
  refrescar(id);
  redirect(`${RUTA}/${id}?hecho=${hecho}`);
}

export async function accionEnviarOrden(ordenId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(ordenId);
  return alDetalle(id, "enviada", await ejecutar(() => enviarOrdenALiberacion(actor, id, ip)));
}

export async function accionRetirarOrden(ordenId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(ordenId);
  return alDetalle(id, "retirada", await ejecutar(() => retirarOrdenABorrador(actor, id, ip)));
}

export async function accionLiberarOrden(ordenId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(ordenId);
  return alDetalle(id, "liberada", await ejecutar(() => liberarOrden(actor, id, ip)));
}

export async function accionRechazarOrden(
  ordenId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(ordenId);
  return alDetalle(
    id,
    "rechazada",
    await ejecutar(() => rechazarOrden(actor, id, texto(f, "motivo") ?? "", ip)),
  );
}

export async function accionCopiarOrden(ordenId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let copia = "";
  const resultado = await ejecutar(async () => {
    copia = (await copiarOrden(actor, esquemaId.parse(ordenId), ip)).id;
  });
  if (resultado.error) return resultado;
  refrescar();
  redirect(`${RUTA}/${copia}?copiada=1`);
}

export async function accionCerrarOrden(ordenId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(ordenId);
  return alDetalle(id, "cerrada", await ejecutar(() => cerrarOrden(actor, id, ip)));
}

export async function accionAnularOrden(ordenId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(ordenId);
  return alDetalle(id, "anulada", await ejecutar(() => anularOrden(actor, id, ip)));
}
