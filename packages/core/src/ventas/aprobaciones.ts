// Venta bajo costo y vigencia de una aprobación (docs/modulos/pos.md, secciones 5 y 7).
// Funciones puras.
import { autorizar, type Actor } from "../acceso";
import { comparar, monto } from "../dinero";
import { validarQueNoSeaQuienPide } from "./descuentos";

/** Una solicitud sin respuesta vence a los 10 minutos. */
export const VIGENCIA_SOLICITUD_MS = 10 * 60 * 1000;

/**
 * Si la línea queda bajo costo: valor unitario sin IGV menor que el costo promedio del SKU en
 * el almacén de la tienda (también sin IGV). Igual al costo no es bajo costo.
 */
export function esBajoCosto(datos: { valorUnitario: string; costoPromedio: string }): boolean {
  return comparar(monto(datos.valorUnitario), monto(datos.costoPromedio)) < 0;
}

/** Lo que se aprobó: la aprobación vale solo para esa línea tal como se pidió. */
export interface LineaPorAprobar {
  skuId: string;
  cantidad: number;
  /** Total final de la línea (con descuento e IGV). */
  total: string;
  /** `null` = VARIOS. */
  clienteId: string | null;
}

export type EstadoSolicitud = "pendiente" | "aprobada" | "rechazada" | "vencida";

export interface Solicitud {
  estado: EstadoSolicitud;
  venceEn: Date;
  linea: LineaPorAprobar;
}

/** Cuándo vence una solicitud pedida en `pedidaEn`. */
export function venceEnSolicitud(pedidaEn: Date): Date {
  return new Date(pedidaEn.getTime() + VIGENCIA_SOLICITUD_MS);
}

/** El estado real ahora: una pendiente cuyo plazo pasó está vencida. */
export function estadoSolicitud(
  solicitud: Pick<Solicitud, "estado" | "venceEn">,
  ahora: Date,
): EstadoSolicitud {
  if (solicitud.estado === "pendiente" && ahora >= solicitud.venceEn) return "vencida";
  return solicitud.estado;
}

/**
 * Si la aprobación sirve para cobrar la línea como está ahora: aprobada y para el mismo SKU,
 * cantidad, total y cliente. Una aprobada no vence: lo que vence es la espera.
 */
export function aprobacionVale(
  solicitud: Solicitud,
  lineaActual: LineaPorAprobar,
  ahora: Date,
): boolean {
  const aprobada = solicitud.linea;
  return (
    estadoSolicitud(solicitud, ahora) === "aprobada" &&
    aprobada.skuId === lineaActual.skuId &&
    aprobada.cantidad === lineaActual.cantidad &&
    comparar(monto(aprobada.total), monto(lineaActual.total)) === 0 &&
    aprobada.clienteId === lineaActual.clienteId
  );
}

/**
 * La venta bajo costo la aprueba solo quien tiene `ventas.aprobar_bajo_costo` (admin), y no
 * quien la pide. Lanza `ErrorDeNegocio` si no puede.
 */
export function validarAprobadorBajoCosto(datos: {
  aprobador: Actor;
  solicitanteId: string;
  localId: string;
  ahora: Date;
}): void {
  validarQueNoSeaQuienPide(datos.aprobador.id, datos.solicitanteId);
  autorizar(datos.aprobador, "ventas.aprobar_bajo_costo", {
    localId: datos.localId,
    ahora: datos.ahora,
  });
}
