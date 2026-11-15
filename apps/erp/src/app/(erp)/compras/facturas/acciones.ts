"use server";

import {
  anularFactura,
  calcularLineaCompra,
  cuadrarFactura,
  esErrorDeNegocio,
  esquemaLineaFactura,
  puedeEnAlgunLocal,
  registrarFactura,
  totalesCompra,
  type DatosFactura,
  type LineaCompraCalculada,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { formatoCosto, formatoSoles } from "@/componentes/formatos";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";
import type { CalculoFactura, LineaFacturaDigitada } from "./tipos";

const RUTA = "/compras/facturas";
// Los ids llegan ligados desde el servidor (`.bind`), pero viajan por el cliente: se validan.
const esquemaId = z.uuid();
const montoDocumento = /^\d{1,9}(\.\d{1,2})?$/;

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function refrescar(id?: string) {
  revalidatePath(RUTA);
  revalidatePath("/compras/recepciones", "layout");
  revalidatePath("/compras/diferencias");
  if (id) revalidatePath(`${RUTA}/${id}`);
}

const esquemaCalculo = z.object({
  totalImpreso: z.string().max(30),
  percepcion: z.string().max(30),
  lineas: z
    .array(
      z.object({
        clave: z.string().max(80),
        skuId: z.uuid().nullable(),
        descripcion: z.string().max(300),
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
 * Montos de cada línea y cuadre con el total impreso mientras se digita, calculados por `core`
 * (sin `number` para dinero). No guarda nada.
 */
export async function accionCalcularFactura(entrada: {
  totalImpreso: string;
  percepcion: string;
  lineas: LineaFacturaDigitada[];
}): Promise<CalculoFactura> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.gestionar")) {
    return { lineas: {}, totales: null, cuadre: null };
  }
  const datos = esquemaCalculo.parse(entrada);

  const lineas: CalculoFactura["lineas"] = {};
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
    // El mismo esquema con que `core` valida al guardar.
    const linea = esquemaLineaFactura.safeParse(l);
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
        total: formatoSoles(c.total),
      };
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      lineas[l.clave] = { error: error.message };
    }
  }
  const completo = calculadas.length > 0 && calculadas.length === datos.lineas.length;
  const totales = completo ? totalesCompra(calculadas) : null;

  let cuadre: CalculoFactura["cuadre"] = null;
  const impreso = datos.totalImpreso.trim();
  const percepcion = datos.percepcion.trim();
  if (
    totales &&
    montoDocumento.test(impreso) &&
    (percepcion === "" || montoDocumento.test(percepcion))
  ) {
    try {
      const c = cuadrarFactura({
        sumaLineas: totales.total,
        totalImpreso: impreso,
        ...(percepcion === "" ? {} : { percepcion }),
      });
      cuadre = {
        estado: c.porRedondeo ? "redondeo" : "cuadra",
        diferencia: formatoSoles(c.diferencia),
        totalAPagar: formatoSoles(c.totalAPagar),
      };
    } catch (error) {
      if (!esErrorDeNegocio(error)) throw error;
      cuadre = { estado: "no_cuadra", mensaje: error.message };
    }
  }

  return {
    lineas,
    totales: totales && {
      baseImponible: formatoSoles(totales.baseImponible),
      igv: formatoSoles(totales.igv),
      total: formatoSoles(totales.total),
    },
    cuadre,
  };
}

function leerFactura(f: FormData): DatosFactura {
  const json = (campo: string): unknown[] => {
    try {
      const valor: unknown = JSON.parse(texto(f, campo) ?? "[]");
      return Array.isArray(valor) ? valor : [];
    } catch {
      return [];
    }
  };
  const tipo = texto(f, "tipoDocumento");
  return {
    proveedorId: texto(f, "proveedorId") ?? "",
    tipoDocumento: tipo === "03" ? "03" : "01",
    serie: texto(f, "serie") ?? "",
    numero: texto(f, "numero") ?? "",
    fechaEmision: texto(f, "fechaEmision") ?? "",
    fechaVencimiento: texto(f, "fechaVencimiento"),
    totalImpreso: texto(f, "totalImpreso") ?? "",
    percepcion: texto(f, "percepcion"),
    recepcionIds: json("recepcionIds") as string[],
    // Llegan tal cual: `core` valida cada línea con su esquema y avisa qué está mal.
    lineas: json("lineas") as DatosFactura["lineas"],
  };
}

/** Registra la factura o boleta del proveedor como está en el papel. */
export async function accionRegistrarFactura(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const datos = leerFactura(f);
  // Una cantidad vacía o con decimales llega como `null` en el JSON: se avisa en español.
  if (!datos.lineas.every((l) => Number.isInteger(l.cantidad) && l.cantidad > 0)) {
    return { error: "Revisa las cantidades: cada una es un número entero mayor que cero." };
  }
  let id = "";
  const resultado = await ejecutar(async () => {
    id = (await registrarFactura(actor, datos, ip)).id;
  });
  if (resultado.error) return resultado;
  refrescar(id);
  redirect(`${RUTA}/${id}?hecho=registrada`);
}

/** Anula, con motivo, una factura mal digitada. */
export async function accionAnularFactura(
  facturaId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(facturaId);
  const resultado = await ejecutar(() => anularFactura(actor, id, texto(f, "motivo") ?? "", ip));
  if (resultado.error) return resultado;
  refrescar(id);
  redirect(`${RUTA}/${id}?hecho=anulada`);
}
