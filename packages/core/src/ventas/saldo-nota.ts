// Saldo de una nota de crédito y reembolso por falla (docs/modulos/pos.md, sección 9).
// Funciones puras.
import { aTexto, comparar, monto, restar } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { MotivoDevolucion } from "./devolucion";
import { pideNumeroOperacion, type MedioPago } from "./pagos";

export interface NotaCreditoSaldo {
  id: string;
  total: string;
  /** Tienda de la venta original: solo ahí se usa. `null`: vale en cualquier tienda (venta por chat). */
  localId: string | null;
  /** Vale mientras `ahora < venceEn`. */
  venceEn: Date;
  /** Ya se pagó una venta con ella. */
  usada: boolean;
}

/**
 * Verifica que la nota pague esta venta: entera, una sola vez, en su tienda, sin vencer, en
 * una compra de igual o mayor total. Devuelve lo que falta pagar con otros medios.
 * Lanza `ErrorDeNegocio`: `NOTA_USADA`, `NOTA_VENCIDA`, `NOTA_OTRA_TIENDA`,
 * `DEBE_COMPLETAR_SALDO` (el mensaje dice cuánto falta).
 */
export function validarPagoConNota(datos: {
  nota: NotaCreditoSaldo;
  totalVenta: string;
  localId: string;
  ahora: Date;
}): { montoNota: string; diferencia: string } {
  const { nota } = datos;
  if (nota.usada) {
    throw new ErrorDeNegocio("NOTA_USADA", "Esta nota de crédito ya se usó.");
  }
  if (datos.ahora >= nota.venceEn) {
    throw new ErrorDeNegocio("NOTA_VENCIDA", "El saldo de esta nota de crédito venció.");
  }
  if (nota.localId !== null && nota.localId !== datos.localId) {
    throw new ErrorDeNegocio(
      "NOTA_OTRA_TIENDA",
      "Esta nota de crédito solo se usa en la tienda donde se hizo la compra.",
    );
  }
  const saldo = monto(nota.total);
  const diferencia = restar(monto(datos.totalVenta), saldo);
  if (comparar(diferencia, monto("0")) < 0) {
    throw new ErrorDeNegocio(
      "DEBE_COMPLETAR_SALDO",
      `El saldo es de S/ ${aTexto(saldo)} y se usa entero: agrega productos por S/ ${aTexto(restar(saldo, monto(datos.totalVenta)))} o más.`,
    );
  }
  return { montoNota: aTexto(saldo), diferencia: aTexto(diferencia) };
}

/**
 * El dinero solo se devuelve por falla: en efectivo o por un medio con que se pagó la venta
 * (que no sea la nota de crédito); fuera del efectivo, con número de operación.
 * Lanza `ErrorDeNegocio`: `REEMBOLSO_SOLO_FALLA`, `MEDIO_REEMBOLSO_INVALIDO`,
 * `NUMERO_OPERACION_REQUERIDO`.
 */
export function validarReembolso(datos: {
  motivo: MotivoDevolucion;
  medio: MedioPago;
  mediosDeLaVenta: readonly MedioPago[];
  numeroOperacion: string | null;
}): void {
  const web = datos.mediosDeLaVenta.includes("pasarela");
  if (datos.medio === "pasarela" || web) {
    // DW-11 y P15: una venta web vuelve a la tarjeta por la pasarela (también en un cambio) o
    // queda como saldo; su dinero nunca pasó por la caja. La transacción la pone el servidor.
    if (datos.medio !== "pasarela" || !web) {
      throw new ErrorDeNegocio(
        "MEDIO_REEMBOLSO_INVALIDO",
        "Una venta web se reembolsa a la tarjeta por la pasarela o queda como saldo.",
      );
    }
    return;
  }
  if (datos.motivo !== "falla") {
    throw new ErrorDeNegocio(
      "REEMBOLSO_SOLO_FALLA",
      "El dinero solo se devuelve por falla del producto; en los demás casos queda como saldo.",
    );
  }
  const permitido =
    datos.medio === "efectivo" ||
    (datos.medio !== "nota_credito" && datos.mediosDeLaVenta.includes(datos.medio));
  if (!permitido) {
    throw new ErrorDeNegocio(
      "MEDIO_REEMBOLSO_INVALIDO",
      "Se reembolsa en efectivo o por el mismo medio con que se pagó la venta.",
    );
  }
  if (pideNumeroOperacion(datos.medio) && !datos.numeroOperacion?.trim()) {
    throw new ErrorDeNegocio(
      "NUMERO_OPERACION_REQUERIDO",
      `Escribe el número de operación del reembolso por ${datos.medio}.`,
    );
  }
}

export type EstadoSaldoNota = "vigente" | "usada" | "vencida" | "sin_saldo";

/**
 * Estado del saldo de una nota de crédito (pantalla 12 de `pos.md`). Una nota reembolsada por
 * falla no tiene vencimiento: no dejó saldo. Una usada sigue usada aunque haya pasado la fecha.
 */
export function estadoSaldoNota(
  nota: { venceEn: Date | null; usada: boolean },
  ahora: Date,
): EstadoSaldoNota {
  if (nota.venceEn === null) return "sin_saldo";
  if (nota.usada) return "usada";
  return ahora >= nota.venceEn ? "vencida" : "vigente";
}
