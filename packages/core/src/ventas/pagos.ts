// Cobro con uno o varios medios (docs/modulos/pos.md, sección 6). Función pura.
import { aTexto, comparar, monto, restar, sumar, type Monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";

const CERO = monto("0");

export const MEDIOS_PAGO = [
  "efectivo",
  "yape",
  "plin",
  "tarjeta",
  "transferencia",
  "nota_credito",
  /** Cobro de la tienda web por la pasarela (pago-web.md, P8). Caja no lo acepta ni lo arquea. */
  "pasarela",
] as const;
export type MedioPago = (typeof MEDIOS_PAGO)[number];

export interface PagoIngresado {
  medio: MedioPago;
  /** En efectivo, lo que entregó el cliente; en los demás, lo cobrado. */
  monto: string;
  /** Obligatorio salvo en efectivo y nota de crédito (voucher en tarjeta). */
  numeroOperacion: string | null;
  /** Solo en `nota_credito`: el comprobante de la nota que se usa. */
  notaCreditoId?: string;
}

export interface PagoRegistrado {
  medio: MedioPago;
  /** Lo que queda en la venta: en efectivo, ya sin el vuelto. */
  monto: string;
  numeroOperacion: string | null;
  notaCreditoId?: string;
}

/** Medios que necesitan número de operación para conciliar. */
export function pideNumeroOperacion(medio: MedioPago): boolean {
  return medio !== "efectivo" && medio !== "nota_credito";
}

/**
 * Verifica los pagos contra el total y calcula el vuelto, que solo sale del efectivo.
 * Lanza `ErrorDeNegocio`: `SIN_PAGOS`, `MONTO_INVALIDO`, `PAGO_INSUFICIENTE`, `PAGO_EXCEDE`
 * (sobra plata y el efectivo no alcanza para darla de vuelto, o sobra todo el efectivo),
 * `NUMERO_OPERACION_REQUERIDO`, `NOTA_CREDITO_REQUERIDA`.
 */
export function validarPagos(
  total: string,
  pagos: readonly PagoIngresado[],
): { pagos: PagoRegistrado[]; vuelto: string } {
  if (pagos.length === 0) {
    throw new ErrorDeNegocio("SIN_PAGOS", "Agrega al menos un medio de pago.");
  }

  const leidos = pagos.map((p) => {
    const valor = monto(p.monto);
    if (comparar(valor, CERO) <= 0) {
      throw new ErrorDeNegocio("MONTO_INVALIDO", "Cada pago debe ser mayor que cero.");
    }
    const numeroOperacion = p.numeroOperacion?.trim() ?? "";
    if (pideNumeroOperacion(p.medio) && numeroOperacion === "") {
      throw new ErrorDeNegocio(
        "NUMERO_OPERACION_REQUERIDO",
        `Escribe el número de operación del pago con ${p.medio}.`,
      );
    }
    if (p.medio === "nota_credito" && !p.notaCreditoId) {
      throw new ErrorDeNegocio("NOTA_CREDITO_REQUERIDA", "Elige la nota de crédito que se usa.");
    }
    return { ...p, valor, numeroOperacion: pideNumeroOperacion(p.medio) ? numeroOperacion : null };
  });

  const pagado = sumar(...leidos.map((p) => p.valor));
  const totalVenta = monto(total);
  if (comparar(pagado, totalVenta) < 0) {
    throw new ErrorDeNegocio(
      "PAGO_INSUFICIENTE",
      `Faltan S/ ${aTexto(restar(totalVenta, pagado))} para completar el total.`,
    );
  }
  const vuelto = restar(pagado, totalVenta);
  const efectivo = sumar(...leidos.filter((p) => p.medio === "efectivo").map((p) => p.valor));
  if (comparar(vuelto, CERO) > 0 && comparar(vuelto, efectivo) >= 0) {
    throw new ErrorDeNegocio(
      "PAGO_EXCEDE",
      "Los pagos pasan el total: el vuelto solo se da del efectivo recibido.",
    );
  }

  // El vuelto se descuenta del efectivo, empezando por el último pago en efectivo.
  let porDescontar: Monto = vuelto;
  const registrados = [...leidos].reverse().map((p) => {
    if (p.medio !== "efectivo" || comparar(porDescontar, CERO) === 0) return p;
    const descuento = comparar(porDescontar, p.valor) < 0 ? porDescontar : p.valor;
    porDescontar = restar(porDescontar, descuento);
    return { ...p, valor: restar(p.valor, descuento) };
  });

  return {
    vuelto: aTexto(vuelto),
    pagos: registrados
      .reverse()
      .filter((p) => comparar(p.valor, CERO) > 0)
      .map((p) => ({
        medio: p.medio,
        monto: aTexto(p.valor),
        numeroOperacion: p.numeroOperacion,
        ...(p.notaCreditoId ? { notaCreditoId: p.notaCreditoId } : {}),
      })),
  };
}
