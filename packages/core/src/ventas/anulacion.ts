// Anulación de una venta y corrección del medio de pago (docs/modulos/pos.md, secciones 6 y 8;
// revisión, puntos 26 y 27) y quién aprueba una devolución (punto 42). Funciones puras.
import { autorizar, diaEnLima, ErrorNoAutorizado, type Actor } from "../acceso";
import { ErrorDeNegocio } from "../errores";
import { validarQueNoSeaQuienPide } from "./descuentos";
import { pideNumeroOperacion, type MedioPago } from "./pagos";

/**
 * Quién aprueba una anulación o una corrección del medio de pago: alguien con `ventas.aprobar`
 * en la tienda (encargada del local o admin) que no sea quien pide ni quien cobró la venta.
 * Lanza `ErrorDeNegocio`: `AUTOAPROBACION`, `NO_AUTORIZADO`.
 */
export function validarAprobadorDeVenta(datos: {
  aprobador: Actor;
  solicitanteId: string;
  cobradaPor: string;
  localId: string;
  ahora: Date;
}): void {
  validarQueNoSeaQuienPide(datos.aprobador.id, datos.solicitanteId);
  validarQueNoSeaQuienPide(datos.aprobador.id, datos.cobradaPor);
  autorizar(datos.aprobador, "ventas.aprobar", { localId: datos.localId, ahora: datos.ahora });
}

/**
 * Una venta se anula solo si es del turno abierto y del mismo día (en Lima), no se pagó con nota
 * de crédito y no tiene devoluciones; si no, se hace una devolución con nota de crédito.
 * Lanza `ErrorDeNegocio`: `VENTA_YA_ANULADA`, `ANULACION_OTRO_TURNO`, `ANULACION_OTRO_DIA`,
 * `ANULACION_CON_NOTA`, `ANULACION_CON_DEVOLUCION`.
 */
export function validarAnulacion(datos: {
  venta: {
    estado: "completada" | "anulada";
    /** Nulo en una venta por mensaje: no se anula en caja, se devuelve (pedidos-mensaje.md, 9). */
    turnoCajaId: string | null;
    fecha: Date;
    pagadaConNota: boolean;
    conDevoluciones: boolean;
  };
  /** El turno abierto de la caja; `null` si no hay. */
  turnoAbiertoId: string | null;
  ahora: Date;
}): void {
  const { venta } = datos;
  if (venta.estado === "anulada") {
    throw new ErrorDeNegocio("VENTA_YA_ANULADA", "Esta venta ya está anulada.");
  }
  if (venta.turnoCajaId !== datos.turnoAbiertoId) {
    throw new ErrorDeNegocio(
      "ANULACION_OTRO_TURNO",
      "Solo se anulan ventas del turno abierto de esta caja: para las demás, haz una devolución.",
    );
  }
  if (diaEnLima(venta.fecha) !== diaEnLima(datos.ahora)) {
    throw new ErrorDeNegocio(
      "ANULACION_OTRO_DIA",
      "Solo se anulan ventas del día: para las anteriores, haz una devolución.",
    );
  }
  if (venta.pagadaConNota) {
    throw new ErrorDeNegocio(
      "ANULACION_CON_NOTA",
      "Esta venta se pagó con una nota de crédito: no se anula, se hace una devolución.",
    );
  }
  if (venta.conDevoluciones) {
    throw new ErrorDeNegocio(
      "ANULACION_CON_DEVOLUCION",
      "Esta venta ya tiene una devolución: no se puede anular.",
    );
  }
}

/**
 * Corregir el medio de un pago (se marcó Yape y pagó en efectivo): solo en el turno abierto, un
 * pago vigente, nunca desde ni hacia nota de crédito, y con número de operación si el medio
 * nuevo lo pide. El monto no cambia.
 * Lanza `ErrorDeNegocio`: `PAGO_YA_CORREGIDO`, `VENTA_ANULADA`, `CORRECCION_OTRO_TURNO`,
 * `CORRECCION_CON_NOTA`, `MISMO_MEDIO`, `NUMERO_OPERACION_REQUERIDO`.
 */
export function validarCorreccionPago(datos: {
  pago: {
    medio: MedioPago;
    reemplazado: boolean;
    ventaAnulada: boolean;
    turnoCajaId: string | null;
  };
  turnoAbiertoId: string | null;
  nuevo: { medio: MedioPago; numeroOperacion: string | null };
}): void {
  const { pago, nuevo } = datos;
  if (pago.reemplazado) {
    throw new ErrorDeNegocio(
      "PAGO_YA_CORREGIDO",
      "Este pago ya se corrigió: corrige el pago que lo reemplazó.",
    );
  }
  if (pago.ventaAnulada) {
    throw new ErrorDeNegocio("VENTA_ANULADA", "La venta está anulada.");
  }
  if (pago.turnoCajaId !== datos.turnoAbiertoId) {
    throw new ErrorDeNegocio(
      "CORRECCION_OTRO_TURNO",
      "Solo se corrigen pagos del turno abierto de esta caja.",
    );
  }
  if (pago.medio === "nota_credito" || nuevo.medio === "nota_credito") {
    throw new ErrorDeNegocio(
      "CORRECCION_CON_NOTA",
      "Un pago con nota de crédito no se corrige ni se cambia a nota de crédito.",
    );
  }
  if (pago.medio === nuevo.medio) {
    throw new ErrorDeNegocio("MISMO_MEDIO", "El pago ya está registrado con ese medio.");
  }
  if (pideNumeroOperacion(nuevo.medio) && !nuevo.numeroOperacion?.trim()) {
    throw new ErrorDeNegocio(
      "NUMERO_OPERACION_REQUERIDO",
      `Escribe el número de operación del pago con ${nuevo.medio}.`,
    );
  }
}

/**
 * Si quien está en la caja necesita el PIN de otra persona para registrar una devolución
 * (revisión, punto 42): con `ventas.devolver` en la tienda (encargada, admin) la registra sola;
 * con `ventas.vender` (la vendedora), con el PIN de quien puede devolver.
 * Lanza `ErrorDeNegocio` `NO_AUTORIZADO` si no puede ni lo uno ni lo otro.
 */
export function necesitaAprobadorParaDevolver(
  solicitante: Actor,
  localId: string,
  ahora: Date,
): boolean {
  try {
    autorizar(solicitante, "ventas.devolver", { localId, ahora });
    return false;
  } catch (error) {
    if (!(error instanceof ErrorNoAutorizado)) throw error;
  }
  autorizar(solicitante, "ventas.vender", { localId, ahora });
  return true;
}

/**
 * Quién aprueba con su PIN la devolución que registra la vendedora: alguien con
 * `ventas.devolver` en la tienda (encargada del local o admin) que no sea quien pide.
 * Lanza `ErrorDeNegocio`: `AUTOAPROBACION`, `NO_AUTORIZADO`.
 */
export function validarAprobadorDeDevolucion(datos: {
  aprobador: Actor;
  solicitanteId: string;
  localId: string;
  ahora: Date;
}): void {
  validarQueNoSeaQuienPide(datos.aprobador.id, datos.solicitanteId);
  autorizar(datos.aprobador, "ventas.devolver", { localId: datos.localId, ahora: datos.ahora });
}
