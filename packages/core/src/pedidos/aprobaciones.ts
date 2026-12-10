// Aprobaciones de un pedido por mensaje (docs/modulos/pedidos-mensaje.md, sección 15).
// Funciones puras.
import { autorizar, ErrorNoAutorizado, puedeEnAlgunLocal, type Actor } from "../acceso";
import {
  aprobacionVale,
  estadoSolicitud,
  validarAprobadorBajoCosto,
  type AprobacionDescuento,
  type EstadoSolicitud,
  type LineaPorAprobar,
  type Solicitud,
} from "../ventas";
import { validarQueNoSeaQuienPide } from "../ventas/descuentos";
import { DURACION_RESERVA_MS } from "./reglas";

export type SolicitudDePedido = Solicitud;

/** Cuándo vence la espera de una solicitud de un pedido: lo mismo que la reserva (3 h). */
export function venceEnSolicitudPedido(pedidaEn: Date): Date {
  return new Date(pedidaEn.getTime() + DURACION_RESERVA_MS);
}

/** El estado real ahora: una pendiente cuyo plazo pasó está vencida. */
export function estadoSolicitudPedido(
  solicitud: Pick<Solicitud, "estado" | "venceEn">,
  ahora: Date,
): EstadoSolicitud {
  return estadoSolicitud(solicitud, ahora);
}

/**
 * Si la aprobación sirve para la línea como está ahora: aprobada y con el mismo SKU, cantidad,
 * total y clienta. Una aprobada no vence con el tiempo; se invalida si la línea cambia.
 */
export function aprobacionDePedidoVale(
  solicitud: SolicitudDePedido,
  lineaActual: LineaPorAprobar,
  ahora: Date,
): boolean {
  return aprobacionVale(solicitud, lineaActual, ahora);
}

/** Quién debe aprobar una línea; `null` si no necesita aprobación. */
export function aprobadorRequerido(datos: {
  descuento: AprobacionDescuento;
  bajoCosto: boolean;
}): "encargada" | "admin" | null {
  if (datos.bajoCosto || datos.descuento === "admin") return "admin";
  if (datos.descuento === "encargada") return "encargada";
  return null;
}

/**
 * De qué tienda debe ser la encargada que aprueba: la del almacén de salida del pedido. Si sale
 * del central (un local de tipo `almacen`), `null`: no hay encargada del central y lo aprueba la
 * de cualquier tienda (decisión 9 del roadmap maestro, 2026-12-09).
 */
export function localQueAprueba(origen: {
  localId: string;
  tipoLocal: "tienda" | "almacen" | "virtual";
}): string | null {
  return origen.tipoLocal === "almacen" ? null : origen.localId;
}

/**
 * Verifica que `aprobador` pueda aprobar lo pedido. `localId` es la tienda del almacén de
 * salida del pedido (`localQueAprueba`; `null` si sale del central). Lo de encargada lo aprueba
 * la encargada de esa tienda o, si sale del central, la de cualquier tienda; lo de admin (sobre
 * el tope de encargada o bajo costo), solo el admin. Nadie se aprueba a sí mismo. Lanza
 * `ErrorDeNegocio` si no puede.
 */
export function validarAprobadorDePedido(datos: {
  requerido: "encargada" | "admin";
  aprobador: Actor;
  solicitanteId: string;
  localId: string | null;
  ahora: Date;
}): void {
  const { requerido, aprobador, solicitanteId, localId, ahora } = datos;
  validarQueNoSeaQuienPide(aprobador.id, solicitanteId);
  if (requerido === "admin") {
    // Mismo candado que la venta bajo costo: solo el admin.
    validarAprobadorBajoCosto({ aprobador, solicitanteId, localId: localId ?? "", ahora });
    return;
  }
  if (localId === null) {
    // Sale del central: basta con poder aprobar en alguna tienda (activa y vigente).
    if (puedeEnAlgunLocal(aprobador, "ventas.aprobar", ahora)) return;
    // Lanza con el motivo (inactivo, vencido, rol o local).
    autorizar(aprobador, "ventas.aprobar", { ahora });
    throw new ErrorNoAutorizado("ventas.aprobar", "local");
  }
  autorizar(aprobador, "ventas.aprobar", { localId, ahora });
}
