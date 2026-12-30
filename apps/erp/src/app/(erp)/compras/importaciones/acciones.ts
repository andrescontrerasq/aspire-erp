"use server";

import {
  anularGasto,
  anularImportacion,
  buscarSkus,
  cerrarPendienteImportacion,
  crearImportacion,
  crearProveedorExterior,
  editarImportacion,
  enviarImportacionALiberacion,
  liberarImportacion,
  liquidarImportacion,
  puedeEnAlgunLocal,
  rechazarImportacion,
  recibirImportacion,
  registrarDua,
  registrarFechasImportacion,
  registrarGasto,
  retirarImportacionABorrador,
  type DatosDua,
  type DatosGasto,
  type DatosImportacion,
  type SkuEncontrado,
} from "@aspire/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { seriesPorSku } from "@/servidor/series";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

const RUTA = "/compras/importaciones";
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
  revalidatePath("/compras/por-recibir");
  revalidatePath("/analisis/importaciones");
  if (id) revalidatePath(`${RUTA}/${id}`);
}

/** Tras una acción que cambia el estado se vuelve al detalle con un aviso (`?hecho=`). */
function alDetalle(id: string, hecho: string, resultado: ResultadoAccion): ResultadoAccion {
  if (resultado.error) return resultado;
  refrescar(id);
  redirect(`${RUTA}/${id}?hecho=${hecho}`);
}

/** Búsqueda de SKUs para armar la factura comercial: nombre, código o código de barras. */
export async function accionBuscarSkuImportacion(textoBuscado: string): Promise<SkuEncontrado[]> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "importaciones.gestionar")) return [];
  const t = z.string().trim().min(1).max(60).safeParse(textoBuscado);
  if (!t.success) return [];
  return (await buscarSkus(actor, t.data)).slice(0, MAX_RESULTADOS);
}

// ── Expediente ───────────────────────────────────────────────────────────────────────────────

const esquemaLineasFormulario = z
  .array(
    z.object({
      skuId: z.uuid(),
      cantidad: z.number(),
      fob: z.object({
        tipo: z.enum(["unitario", "total_linea"]),
        monto: z.string().max(30),
      }),
      precioReferenciaLocal: z.string().trim().max(30).nullable(),
    }),
  )
  .max(500);

/** Cabecera y líneas del formulario. Las líneas llegan como JSON en un campo oculto. */
function leerExpediente(f: FormData): DatosImportacion | { error: string } {
  let json: unknown = [];
  try {
    json = JSON.parse(texto(f, "lineas") ?? "[]");
  } catch {
    json = [];
  }
  const lineas = esquemaLineasFormulario.safeParse(json);
  if (!lineas.success) return { error: "Revisa los productos: faltan datos o están mal escritos." };
  if (!lineas.data.every((l) => Number.isInteger(l.cantidad) && l.cantidad > 0)) {
    return { error: "Revisa las cantidades: cada una es un número entero mayor que cero." };
  }
  return {
    proveedorId: texto(f, "proveedorId") ?? "",
    moneda: (texto(f, "moneda") ?? "") as DatosImportacion["moneda"],
    incoterm: (texto(f, "incoterm") ?? "FOB") as NonNullable<DatosImportacion["incoterm"]>,
    almacenDestinoId: texto(f, "almacenDestinoId") ?? "",
    fechaPedido: texto(f, "fechaPedido") ?? "",
    fechaEmbarque: texto(f, "fechaEmbarque"),
    fechaLlegada: texto(f, "fechaLlegada"),
    observacion: texto(f, "observacion") ?? "",
    // `core` valida cada línea con su esquema y avisa qué está mal.
    lineas: lineas.data.map((l) => ({
      ...l,
      precioReferenciaLocal: l.precioReferenciaLocal === "" ? null : l.precioReferenciaLocal,
    })),
  };
}

export async function accionCrearImportacion(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const datos = leerExpediente(f);
  if ("error" in datos) return { error: datos.error };
  let id = "";
  const resultado = await ejecutar(async () => {
    id = (await crearImportacion(actor, datos, ip)).id;
  });
  if (resultado.error) return resultado;
  refrescar();
  redirect(`${RUTA}/${id}?hecho=creada`);
}

export async function accionEditarImportacion(
  importacionId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  const datos = leerExpediente(f);
  if ("error" in datos) return { error: datos.error };
  const resultado = await ejecutar(() => editarImportacion(actor, id, datos, ip));
  return alDetalle(id, "guardada", resultado);
}

export async function accionEnviarImportacion(
  importacionId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  return alDetalle(
    id,
    "enviada",
    await ejecutar(() =>
      enviarImportacionALiberacion(actor, id, { tipoCambio: texto(f, "tipoCambio") }, ip),
    ),
  );
}

export async function accionRetirarImportacion(importacionId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  return alDetalle(
    id,
    "retirada",
    await ejecutar(() => retirarImportacionABorrador(actor, id, ip)),
  );
}

export async function accionLiberarImportacion(importacionId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  return alDetalle(id, "liberada", await ejecutar(() => liberarImportacion(actor, id, ip)));
}

export async function accionRechazarImportacion(
  importacionId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  return alDetalle(
    id,
    "rechazada",
    await ejecutar(() => rechazarImportacion(actor, id, texto(f, "motivo") ?? "", ip)),
  );
}

export async function accionAnularImportacion(importacionId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  return alDetalle(id, "anulada", await ejecutar(() => anularImportacion(actor, id, ip)));
}

export async function accionRegistrarFechas(
  importacionId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  const resultado = await ejecutar(
    () =>
      registrarFechasImportacion(
        actor,
        id,
        { fechaEmbarque: texto(f, "fechaEmbarque"), fechaLlegada: texto(f, "fechaLlegada") },
        ip,
      ),
    "Fechas guardadas.",
  );
  if (!resultado.error) refrescar(id);
  return resultado;
}

export async function accionCerrarPendiente(importacionId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  return alDetalle(id, "cerrada", await ejecutar(() => cerrarPendienteImportacion(actor, id, ip)));
}

// ── DUA y gastos ─────────────────────────────────────────────────────────────────────────────

const esquemaSeriesFormulario = z
  .array(
    z.object({
      numero: z.number(),
      adValorem: z.string().trim().max(20),
      skuIds: z.array(z.uuid()).max(500),
    }),
  )
  .max(500);

export async function accionRegistrarDua(
  importacionId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  let json: unknown = [];
  try {
    json = JSON.parse(texto(f, "series") ?? "[]");
  } catch {
    json = [];
  }
  const series = esquemaSeriesFormulario.safeParse(json);
  if (!series.success) return { error: "Revisa las series: el ad valorem lleva un monto válido." };
  const datos: DatosDua = {
    numero: texto(f, "numero") ?? "",
    fechaNumeracion: texto(f, "fechaNumeracion") ?? "",
    tipoCambio: texto(f, "tipoCambio") ?? "",
    tasaDespacho: texto(f, "tasaDespacho") ?? "",
    igv: texto(f, "igv") ?? "",
    ipm: texto(f, "ipm") ?? "",
    percepcion: texto(f, "percepcion") ?? "",
    series: series.data,
  };
  const resultado = await ejecutar(() => registrarDua(actor, id, datos, ip), "DUA guardada.");
  if (!resultado.error) refrescar(id);
  return resultado;
}

export async function accionRegistrarGasto(
  importacionId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  const datos = {
    concepto: texto(f, "concepto") ?? "",
    comprobante: texto(f, "comprobante") ?? "",
    numeroComprobante: texto(f, "numeroComprobante"),
    fechaEmision: texto(f, "fechaEmision") ?? "",
    moneda: texto(f, "moneda") ?? "",
    tipoCambio: texto(f, "tipoCambio"),
    base: texto(f, "base") ?? "",
    igv: texto(f, "igv") ?? "0",
    metodo: texto(f, "metodo") ?? "fob",
    estimado: texto(f, "estimado") === "si",
    reemplazaA: texto(f, "reemplazaA"),
  } as DatosGasto;
  const resultado = await ejecutar(() => registrarGasto(actor, id, datos, ip), "Gasto registrado.");
  if (!resultado.error) refrescar(id);
  return resultado;
}

export async function accionAnularGasto(
  importacionId: string,
  gastoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  const resultado = await ejecutar(
    () => anularGasto(actor, esquemaId.parse(gastoId), texto(f, "motivo") ?? "", ip),
    "Gasto anulado.",
  );
  if (!resultado.error) refrescar(id);
  return resultado;
}

// ── Recepción ciega ──────────────────────────────────────────────────────────────────────────

const esquemaLecturas = z.array(z.object({ skuId: z.uuid(), cantidad: z.number() }));

/** JSON del campo oculto; si no se puede leer, una lista vacía (y core avisa). */
function leerLecturas(valor: string | null): { skuId: string; cantidad: number }[] {
  try {
    return esquemaLecturas.parse(JSON.parse(valor ?? "[]"));
  } catch {
    return [];
  }
}

/** Búsqueda de SKUs al recibir: la misma de la recepción de una orden. */
export async function accionBuscarParaRecibirImportacion(
  textoBuscado: string,
): Promise<SkuEncontrado[]> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "compras.recibir")) return [];
  const t = z.string().trim().min(1).max(60).safeParse(textoBuscado);
  if (!t.success) return [];
  return (await buscarSkus(actor, t.data)).slice(0, MAX_RESULTADOS);
}

export async function accionRecibirImportacion(
  importacionId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  let destino = "";
  const resultado = await ejecutar(async () => {
    const r = await recibirImportacion(
      actor,
      {
        importacionId: id,
        guiaProveedor: texto(f, "guiaProveedor") ?? "",
        observacion: texto(f, "observacion") ?? "",
        lecturas: leerLecturas(texto(f, "lecturas")),
        series: seriesPorSku(f),
      },
      ip,
    );
    destino = `/compras/por-recibir/recibida/${r.id}?importacion=${r.estadoImportacion}`;
  });
  if (resultado.error) return resultado;
  refrescar(id);
  redirect(destino);
}

// ── Liquidación ──────────────────────────────────────────────────────────────────────────────

export async function accionLiquidarImportacion(importacionId: string): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const id = esquemaId.parse(importacionId);
  return alDetalle(id, "liquidada", await ejecutar(() => liquidarImportacion(actor, id, ip)));
}

// ── Proveedor del exterior ───────────────────────────────────────────────────────────────────

export async function accionCrearProveedorExterior(
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(async () => {
    await crearProveedorExterior(
      actor,
      {
        razonSocial: texto(f, "razonSocial") ?? "",
        pais: texto(f, "pais") ?? "",
        identificadorFiscal: texto(f, "identificadorFiscal"),
        contacto: texto(f, "contacto"),
        telefono: texto(f, "telefono"),
        email: texto(f, "email"),
        direccion: texto(f, "direccion"),
      },
      ip,
    );
  });
  if (resultado.error) return resultado;
  revalidatePath(`${RUTA}/proveedores`);
  redirect(`${RUTA}/proveedores?creado=1`);
}
