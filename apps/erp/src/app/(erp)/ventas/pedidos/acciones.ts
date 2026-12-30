"use server";

import {
  buscarClientesParaPedido,
  buscarClientesParaPedidoPorTexto,
  buscarSkus,
  cancelarPedido,
  cancelarPedidoPagado,
  confirmarPago,
  cotizarPedido,
  sugerirEnvioChat,
  type SugerenciaEnvio,
  crearPedido,
  despacharPedido,
  disponiblePorAlmacen,
  editarPedido,
  entregarRecojo,
  enviarAPago,
  esErrorDeNegocio,
  esquemaPedido,
  marcarAprobacionesPedidoVistas,
  pedirAprobacionesPedido,
  puedeEnAlgunLocal,
  reabrirYConfirmar,
  registrarClienteParaPedido,
  type ClienteParaPedido,
  type DatosClienteRapido,
  type DatosCotizacionDePedido,
  type DisponibleEnAlmacen,
  type PedidoCotizado,
} from "@aspire/core";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ejecutar, texto, type ResultadoAccion } from "@/servidor/acciones";
import { seriesPorSku } from "@/servidor/series";
import { obtenerIp, requerirSesion } from "@/servidor/sesion";

// El id llega ligado desde el servidor (`.bind`), pero viaja por el cliente: se valida.
const id = z.uuid();

async function contexto() {
  const { actor } = await requerirSesion();
  return { actor, ip: await obtenerIp() };
}

function refrescar(pedidoId: string): void {
  revalidatePath(`/ventas/pedidos/${pedidoId}`);
  revalidatePath("/ventas/pedidos");
}

/** Reserva el stock 3 horas y pasa el pedido a `esperando_pago`; el mensaje se ve en el detalle. */
export async function accionEnviarAPago(
  pedidoId: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => enviarAPago(actor, id.parse(pedidoId), ip),
    "Stock reservado por 3 horas. Copia el mensaje y envíalo a la cliente.",
  );
  refrescar(pedidoId);
  return resultado;
}

/** Pide a una encargada o al admin que apruebe lo que el pedido necesita (sección 15 de la spec). */
export async function accionPedirAprobacion(
  pedidoId: string,
  _previo: ResultadoAccion,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(async () => {
    const { aprobacionIds } = await pedirAprobacionesPedido(actor, id.parse(pedidoId), ip);
    if (aprobacionIds.length === 0) {
      throw new Error("Ya se pidió todo lo que hace falta: espera la respuesta.");
    }
  }, "Aprobación pedida. Te avisamos aquí cuando respondan.");
  refrescar(pedidoId);
  return resultado;
}

/** Cancela con motivo y libera la reserva. */
export async function accionCancelarPedido(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => cancelarPedido(actor, id.parse(pedidoId), texto(f, "motivo") ?? "", ip),
    "Pedido cancelado.",
  );
  refrescar(pedidoId);
  return resultado;
}

// --- Lecturas y altas del formulario de pedido (entrega C1b) ---------------------------------

/** Un SKU de los resultados de búsqueda del formulario. */
export interface SkuDePedido {
  id: string;
  codigoSku: string;
  producto: string;
  talla: string | null;
  color: string | null;
}

const MAX_RESULTADOS = 20;

/** Busca productos por nombre, código o código de barras. Solo quien arma pedidos. */
export async function accionBuscarSkuPedido(textoBuscado: string): Promise<SkuDePedido[]> {
  const { actor } = await requerirSesion();
  if (!puedeEnAlgunLocal(actor, "pedidos.crear")) return [];
  const t = z.string().trim().min(1).max(60).safeParse(textoBuscado);
  if (!t.success) return [];
  const encontrados = await buscarSkus(actor, t.data);
  return encontrados.slice(0, MAX_RESULTADOS).map((e) => ({
    id: e.id,
    codigoSku: e.codigoSku,
    producto: e.producto,
    talla: e.talla,
    color: e.color,
  }));
}

/** La cliente por su documento exacto; vacío si no hay o el número no sirve. */
export async function accionBuscarClientePedido(numero: string): Promise<ClienteParaPedido[]> {
  const { actor } = await requerirSesion();
  try {
    return await buscarClientesParaPedido(actor, numero);
  } catch (error) {
    if (esErrorDeNegocio(error) || error instanceof z.ZodError) return [];
    throw error;
  }
}

export interface ResultadoBusquedaPorTexto {
  clientes: ClienteParaPedido[];
  error?: string;
}

/**
 * La cliente por nombre o teléfono (cuando no se sabe el documento). Si lo escrito son solo
 * números, espacios y signos de teléfono, se busca por teléfono; si no, por nombre.
 */
export async function accionBuscarClientePedidoPorTexto(
  texto: string,
): Promise<ResultadoBusquedaPorTexto> {
  const { actor } = await requerirSesion();
  const t = typeof texto === "string" ? texto.trim() : "";
  const busqueda = /^[+\d\s()-]+$/.test(t) ? { telefono: t } : { nombre: t };
  try {
    return { clientes: await buscarClientesParaPedidoPorTexto(actor, busqueda) };
  } catch (error) {
    if (esErrorDeNegocio(error)) {
      const sinPermiso = error.codigo === "NO_AUTORIZADO";
      return {
        clientes: [],
        error: sinPermiso
          ? "Tu rol no puede buscar clientes por nombre o teléfono."
          : error.message,
      };
    }
    throw error;
  }
}

export interface ResultadoClienteNueva {
  cliente?: ClienteParaPedido;
  error?: string;
}

/** Registra a la cliente de un pedido (documento, nombre, teléfono y, con RUC, dirección). */
export async function accionRegistrarClientePedido(
  datos: DatosClienteRapido,
): Promise<ResultadoClienteNueva> {
  const { actor } = await requerirSesion();
  try {
    const creada = await registrarClienteParaPedido(actor, datos);
    return {
      cliente: {
        ...creada,
        telefono:
          typeof datos.telefono === "string" && datos.telefono.trim() !== ""
            ? datos.telefono.trim()
            : null,
      },
    };
  } catch (error) {
    if (esErrorDeNegocio(error)) return { error: error.message };
    if (error instanceof z.ZodError)
      return { error: error.issues[0]?.message ?? "Revisa los datos." };
    throw error;
  }
}

/** El disponible de cada producto en cada almacén (sin costos). */
export async function accionDisponiblePedido(skuIds: string[]): Promise<DisponibleEnAlmacen[]> {
  const { actor } = await requerirSesion();
  try {
    return await disponiblePorAlmacen(actor, skuIds);
  } catch (error) {
    if (esErrorDeNegocio(error) || error instanceof z.ZodError) return [];
    throw error;
  }
}

/**
 * La tarifa del tarifario para el distrito escrito (envios.md, E2): el formulario la precarga y
 * la vendedora puede escribir otro monto. Si el distrito no se reconoce, `no_reconocido`.
 */
export async function accionSugerirEnvio(datos: {
  distrito: string;
  totalProductos: string;
}): Promise<SugerenciaEnvio> {
  const { actor } = await requerirSesion();
  try {
    return await sugerirEnvioChat(actor, datos);
  } catch (error) {
    if (esErrorDeNegocio(error) || error instanceof z.ZodError) return { tipo: "no_reconocido" };
    throw error;
  }
}

export interface ResultadoCotizacion {
  cotizado?: PedidoCotizado;
  error?: string;
}

/** Lo que valdría el pedido, para mostrar los totales mientras se arma. */
export async function accionCotizarPedido(
  datos: DatosCotizacionDePedido,
): Promise<ResultadoCotizacion> {
  const { actor } = await requerirSesion();
  try {
    return { cotizado: await cotizarPedido(actor, datos) };
  } catch (error) {
    if (esErrorDeNegocio(error)) return { error: error.message };
    if (error instanceof z.ZodError)
      return { error: error.issues[0]?.message ?? "Revisa los datos." };
    throw error;
  }
}

/**
 * Guarda el pedido (nuevo o editado) y, con `modo = enviar`, reserva el stock. Si se guardó pero no
 * se pudo reservar (por ejemplo, sin stock), el pedido queda `nuevo` y se abre su detalle con el
 * motivo, para no duplicarlo al volver a intentar.
 */
export async function accionGuardarPedido(
  pedidoId: string | null,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let destino = "";
  let avisoCanje: string | null = null;
  const resultado = await ejecutar(async () => {
    const crudo = f.get("datos");
    let objeto: unknown;
    try {
      objeto = JSON.parse(typeof crudo === "string" ? crudo : "");
    } catch {
      throw new z.ZodError([{ code: "custom", message: "Revisa los datos del pedido.", path: [] }]);
    }
    const datos = esquemaPedido.parse(objeto);
    let idDelPedido: string;
    if (pedidoId) {
      idDelPedido = id.parse(pedidoId);
      const { canjeLiberado } = await editarPedido(actor, idDelPedido, datos, ip);
      if (canjeLiberado) {
        avisoCanje =
          "El canje de puntos ya no cabía en el pedido (cambió el cliente o los productos) y se liberó: pide un código nuevo si el cliente quiere usarlos.";
      }
    } else {
      idDelPedido = await crearPedido(actor, datos, ip);
    }
    destino = `/ventas/pedidos/${idDelPedido}`;
    if (avisoCanje) {
      // Se avisa y no se envía a pago: la vendedora decide si pide un código nuevo (PP-8).
      destino = `${destino}?aviso=${encodeURIComponent(avisoCanje)}`;
    } else if (f.get("modo") === "enviar") {
      try {
        await enviarAPago(actor, idDelPedido, ip);
      } catch (error) {
        if (!esErrorDeNegocio(error)) throw error;
        destino = `${destino}?aviso=${encodeURIComponent(`Se guardó, pero no se pudo reservar: ${error.message}`)}`;
      }
    }
  });
  refrescarTodo();
  if (resultado.error) return resultado;
  redirect(destino);
}

function refrescarTodo(): void {
  revalidatePath("/ventas/pedidos");
}

// --- Pago, despacho, recojo y cancelación con reembolso (entrega C2a) ------------------------

/** La fecha y hora que escribió quien confirma (hora de Lima, UTC−5); vacío = ahora. */
function fechaDelPago(f: FormData): Date {
  const crudo = texto(f, "pagadoEn");
  if (crudo === null) return new Date();
  const fecha = new Date(`${crudo}:00-05:00`);
  if (Number.isNaN(fecha.getTime())) {
    throw new z.ZodError([{ code: "custom", message: "Revisa la fecha del pago.", path: [] }]);
  }
  return fecha;
}

const medioPago = z.enum(["yape", "plin"], "Elige Yape o Plin.");

function datosDelPago(f: FormData) {
  return {
    medio: medioPago.parse(texto(f, "medio")),
    numeroOperacion: texto(f, "numeroOperacion") ?? "",
    monto: texto(f, "monto") ?? "",
    pagadoEn: fechaDelPago(f),
  };
}

/** Confirma el pago exacto: nacen la venta, el comprobante y la salida de stock. */
export async function accionConfirmarPago(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => confirmarPago(actor, id.parse(pedidoId), datosDelPago(f), ip),
    "Pago confirmado: ya hay venta y comprobante.",
  );
  refrescar(pedidoId);
  return resultado;
}

/**
 * Pago que llegó después de las 3 horas: reserva de nuevo y confirma, o cancela si ya no se puede
 * (el dinero se devuelve fuera del ERP).
 */
export async function accionReabrirYConfirmar(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  let mensaje = "Pago confirmado: ya hay venta y comprobante.";
  const resultado = await ejecutar(async () => {
    const r = await reabrirYConfirmar(actor, id.parse(pedidoId), datosDelPago(f), ip);
    if (r.resultado === "cancelado") {
      // El motivo dice por qué: stock, puntos o tienda desactivada.
      mensaje = `El pedido se canceló (${r.motivo}). Devuelve el dinero a la cliente fuera del ERP.`;
    }
  }, mensaje);
  refrescar(pedidoId);
  return resultado.error ? resultado : { ok: mensaje };
}

export async function accionDespacharPedido(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      despacharPedido(
        actor,
        id.parse(pedidoId),
        {
          courier: texto(f, "courier") ?? "",
          guia: texto(f, "guia") ?? "",
          series: seriesPorSku(f),
        },
        ip,
      ),
    "Pedido despachado.",
  );
  refrescar(pedidoId);
  return resultado;
}

export async function accionEntregarRecojo(
  pedidoId: string,
  _previo: ResultadoAccion,
  f?: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () => entregarRecojo(actor, id.parse(pedidoId), ip, f ? seriesPorSku(f) : {}),
    "Recojo entregado.",
  );
  refrescar(pedidoId);
  return resultado;
}

/** Cancela un pedido pagado que no salió: nota de crédito, stock de vuelta y reembolso anotado. */
export async function accionCancelarPedidoPagado(
  pedidoId: string,
  _previo: ResultadoAccion,
  f: FormData,
): Promise<ResultadoAccion> {
  const { actor, ip } = await contexto();
  const resultado = await ejecutar(
    () =>
      cancelarPedidoPagado(
        actor,
        id.parse(pedidoId),
        {
          motivo: texto(f, "motivo") ?? "",
          reembolso: {
            medio: medioPago.parse(texto(f, "medio")),
            numeroOperacion: texto(f, "numeroOperacion") ?? "",
          },
        },
        ip,
      ),
    "Pedido cancelado: se emitió la nota de crédito.",
  );
  refrescar(pedidoId);
  return resultado;
}

/**
 * El detalle se abrió: las respuestas a lo que pidió quien lo abre dejan de avisarse en el
 * encabezado (entrega 2.3). `core` solo marca las filas del propio usuario.
 */
export async function accionMarcarAprobacionesVistas(pedidoId: string): Promise<void> {
  const { actor } = await requerirSesion();
  const marcadas = await marcarAprobacionesPedidoVistas(actor, id.parse(pedidoId));
  if (marcadas > 0) revalidatePath("/", "layout");
}
