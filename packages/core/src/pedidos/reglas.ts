// Reglas de los pedidos por mensaje (docs/modulos/pedidos-mensaje.md, secciones 4 a 9).
// Funciones puras: sin base de datos ni HTTP.
import { aTexto, comparar, monto, restar, sumar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { desglosarTotal, totalesVenta, validarCantidadVenta } from "../ventas/montos";
import type { LineaVentaCalculada, MontosVenta } from "../ventas/montos";

export type EstadoPedido =
  "nuevo" | "esperando_pago" | "pagado" | "despachado" | "vencido" | "cancelado";

const TRANSICIONES: Record<EstadoPedido, readonly EstadoPedido[]> = {
  nuevo: ["esperando_pago", "cancelado"],
  esperando_pago: ["pagado", "vencido", "cancelado"],
  pagado: ["despachado"],
  despachado: [],
  // «Reabrir» (pago tardío con stock) o cancelar por «pago tardío sin stock».
  vencido: ["esperando_pago", "cancelado"],
  cancelado: [],
};

export function puedeTransicionar(desde: EstadoPedido, hacia: EstadoPedido): boolean {
  return TRANSICIONES[desde].includes(hacia);
}

export function validarTransicionPedido(desde: EstadoPedido, hacia: EstadoPedido): void {
  if (!puedeTransicionar(desde, hacia)) {
    throw new ErrorDeNegocio(
      "TRANSICION_INVALIDA",
      `Un pedido ${desde} no puede pasar a ${hacia}.`,
    );
  }
}

// --- Reserva -----------------------------------------------------------------------------

export type EstadoReserva = "activa" | "consumida" | "vencida" | "liberada";

export const DURACION_RESERVA_MS = 3 * 3_600_000;
const AVISO_VENCE_PRONTO_MS = 30 * 60_000;

export function venceEnReserva(enviadoAPagoEn: Date): Date {
  return new Date(enviadoAPagoEn.getTime() + DURACION_RESERVA_MS);
}

/** Una reserva `activa` cuya hora ya llegó cuenta como vencida, aunque la tarea no haya corrido. */
export function estadoReserva(estado: EstadoReserva, venceEn: Date, ahora: Date): EstadoReserva {
  return estado === "activa" && venceEn.getTime() <= ahora.getTime() ? "vencida" : estado;
}

export function segundosRestantes(venceEn: Date, ahora: Date): number {
  return Math.max(0, Math.floor((venceEn.getTime() - ahora.getTime()) / 1000));
}

export function vencePronto(venceEn: Date, ahora: Date): boolean {
  const falta = venceEn.getTime() - ahora.getTime();
  return falta > 0 && falta < AVISO_VENCE_PRONTO_MS;
}

export function disponibleDeSku(
  existencia: number,
  reservas: readonly { cantidad: number; estado: EstadoReserva; venceEn: Date }[],
  ahora: Date,
): number {
  const reservado = reservas
    .filter((r) => estadoReserva(r.estado, r.venceEn, ahora) === "activa")
    .reduce((suma, r) => suma + r.cantidad, 0);
  return Math.max(0, existencia - reservado);
}

export function validarDisponibilidad(
  lineas: readonly { skuId: string; cantidad: number; disponible: number }[],
): void {
  const faltan = lineas.filter((l) => l.cantidad > l.disponible);
  if (faltan.length > 0) {
    throw new ErrorDeNegocio(
      "STOCK_INSUFICIENTE",
      `No hay stock suficiente (${faltan.map((l) => l.skuId).join(", ")}).`,
    );
  }
}

// --- Líneas, montos y entrega ------------------------------------------------------------

export function validarLineasPedido(lineas: readonly { skuId: string; cantidad: number }[]): void {
  if (lineas.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Agrega al menos un producto.");
  }
  const vistos = new Set<string>();
  for (const l of lineas) {
    if (vistos.has(l.skuId)) {
      throw new ErrorDeNegocio(
        "SKU_REPETIDO",
        "Un producto solo puede estar una vez en el pedido.",
      );
    }
    vistos.add(l.skuId);
    validarCantidadVenta(l.cantidad);
  }
}

export interface MontosEnvio {
  /** El costo de envío digitado, con IGV. */
  bruto: string;
  /** Todo el bruto con un cupón de envío gratis (cupones.md CU-11); si no, 0.00. */
  descuento: string;
  total: string;
  baseImponible: string;
  igv: string;
}

export interface TotalesPedido extends MontosVenta {
  productos: MontosVenta;
  envio: MontosEnvio;
}

/**
 * El costo de envío digitado incluye IGV y va como línea de servicio gravada. Con un cupón de
 * envío gratis la línea se emite igual, con descuento total: bruto = costo, total 0.00
 * (tienda.md 9.2; cupones.md CU-11).
 */
export function totalesPedido(
  lineas: readonly LineaVentaCalculada[],
  costoEnvio: string,
  opciones: { envioGratis?: boolean } = {},
): TotalesPedido {
  const productos = totalesVenta(lineas);
  if (!/^\d+(\.\d{1,2})?$/.test(costoEnvio)) {
    throw new ErrorDeNegocio(
      "ENVIO_INVALIDO",
      "El costo de envío debe ser un monto mayor o igual que cero, con hasta 2 decimales.",
    );
  }
  const brutoEnvio = monto(costoEnvio);
  const totalEnvio = opciones.envioGratis === true ? monto("0") : brutoEnvio;
  const { base, igv } = desglosarTotal(totalEnvio, "10");
  const envio: MontosEnvio = {
    bruto: aTexto(brutoEnvio),
    descuento: aTexto(restar(brutoEnvio, totalEnvio)),
    total: aTexto(totalEnvio),
    baseImponible: aTexto(base),
    igv: aTexto(igv),
  };
  const suma = (a: string, b: string) => aTexto(sumar(monto(a), monto(b)));
  return {
    bruto: suma(productos.bruto, envio.bruto),
    descuento: suma(productos.descuento, envio.descuento),
    baseImponible: suma(productos.baseImponible, envio.baseImponible),
    igv: suma(productos.igv, envio.igv),
    total: suma(productos.total, envio.total),
    productos,
    envio,
  };
}

export interface DatosEntrega {
  nombre: string;
  telefono: string;
  entrega: "despacho" | "recojo";
  direccion: string | null;
  distrito: string | null;
  localRecojoId: string | null;
  costoEnvio: string;
}

const lleno = (v: string | null): boolean => v !== null && v.trim() !== "";

export function validarEntrega(d: DatosEntrega): void {
  const incompleta = (mensaje: string) => new ErrorDeNegocio("ENTREGA_INCOMPLETA", mensaje);
  if (!lleno(d.nombre) || !lleno(d.telefono)) {
    throw incompleta("Falta el nombre o el teléfono de la cliente.");
  }
  if (d.entrega === "despacho") {
    if (!lleno(d.direccion) || !lleno(d.distrito)) {
      throw incompleta("Un despacho necesita dirección y distrito.");
    }
    if (d.localRecojoId !== null) {
      throw incompleta("Un despacho no lleva local de recojo.");
    }
  } else {
    if (!lleno(d.localRecojoId)) {
      throw incompleta("Un recojo necesita el local donde la cliente lo recoge.");
    }
    if (comparar(monto(d.costoEnvio), monto("0")) !== 0) {
      throw new ErrorDeNegocio("ENVIO_EN_RECOJO", "Un recojo no lleva costo de envío.");
    }
  }
}

// --- Pago --------------------------------------------------------------------------------

export interface PagoPedido {
  medio: "yape" | "plin";
  numeroOperacion: string;
  monto: string;
  pagadoEn: Date;
}

export function validarPagoPedido(
  pago: PagoPedido,
  contexto: { total: string; creadoPor: string; confirmadoPor: string },
): void {
  if (pago.medio !== "yape" && pago.medio !== "plin") {
    throw new ErrorDeNegocio("MEDIO_INVALIDO", "El pago es por Yape o Plin.");
  }
  if (pago.numeroOperacion.trim() === "") {
    throw new ErrorDeNegocio("OPERACION_INVALIDA", "Falta el número de operación.");
  }
  if (comparar(monto(pago.monto), monto(contexto.total)) !== 0) {
    throw new ErrorDeNegocio(
      "MONTO_NO_COINCIDE",
      "El monto pagado debe ser igual al total del pedido.",
    );
  }
  if (contexto.confirmadoPor !== "automatico" && contexto.confirmadoPor === contexto.creadoPor) {
    throw new ErrorDeNegocio(
      "CONFIRMA_QUIEN_CREO",
      "Quien creó el pedido no puede confirmar su pago.",
    );
  }
}
