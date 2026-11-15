// Arqueo del turno por medio de pago (docs/modulos/pos.md, sección 10). Funciones puras.
import { aTexto, comparar, monto, restar, sumar, type Monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { MedioPago } from "../ventas";
import { montoContado } from "./fondo";

const CERO = monto("0");

/** Los medios que se cuentan. La nota de crédito no es dinero: se informa, no se cuenta. */
export const MEDIOS_ARQUEO = ["efectivo", "yape", "plin", "tarjeta", "transferencia"] as const;
export type MedioArqueo = (typeof MEDIOS_ARQUEO)[number];

export interface DatosTurno {
  fondoInicial: string;
  /** Pagos de las ventas del turno; el efectivo ya sin vuelto. */
  pagos: readonly { medio: MedioPago; monto: string; ventaAnulada: boolean }[];
  /** Retiros a bóveda, pagos menores (egresos) e ingresos de sencillo. */
  movimientos: readonly { tipo: "ingreso" | "egreso"; monto: string }[];
  /** Reembolsos por falla hechos en el turno. */
  reembolsos: readonly { medio: MedioArqueo; monto: string }[];
}

/**
 * Lo esperado por medio.
 * Efectivo: fondo + ventas en efectivo + ingresos − egresos − reembolsos en efectivo.
 * Los demás: sus ventas − sus reembolsos. Las ventas anuladas no cuentan.
 * `pagadoConNotas`: lo cobrado con saldos de nota de crédito (solo para el reporte).
 */
export function calcularEsperado(turno: DatosTurno): {
  esperado: Record<MedioArqueo, string>;
  pagadoConNotas: string;
} {
  const esperado = Object.fromEntries(MEDIOS_ARQUEO.map((m) => [m, CERO])) as Record<
    MedioArqueo,
    Monto
  >;
  esperado.efectivo = monto(turno.fondoInicial);
  let pagadoConNotas = CERO;

  for (const pago of turno.pagos) {
    if (pago.ventaAnulada) continue;
    if (pago.medio === "nota_credito") pagadoConNotas = sumar(pagadoConNotas, monto(pago.monto));
    else esperado[pago.medio] = sumar(esperado[pago.medio], monto(pago.monto));
  }
  for (const mov of turno.movimientos) {
    const valor = monto(mov.monto);
    esperado.efectivo =
      mov.tipo === "ingreso" ? sumar(esperado.efectivo, valor) : restar(esperado.efectivo, valor);
  }
  for (const reembolso of turno.reembolsos) {
    esperado[reembolso.medio] = restar(esperado[reembolso.medio], monto(reembolso.monto));
  }

  return {
    esperado: Object.fromEntries(MEDIOS_ARQUEO.map((m) => [m, aTexto(esperado[m])])) as Record<
      MedioArqueo,
      string
    >,
    pagadoConNotas: aTexto(pagadoConNotas),
  };
}

export interface FilaArqueo {
  medio: MedioArqueo;
  esperado: string;
  contado: string;
  /** contado − esperado: negativo es faltante; positivo, sobrante. */
  diferencia: string;
}

/**
 * Compara lo contado (a ciegas) con lo esperado. Toda diferencia distinta de cero pide
 * observación (`OBSERVACION_REQUERIDA`); no bloquea el cierre.
 */
export function calcularArqueo(datos: {
  esperado: Record<MedioArqueo, string>;
  contado: Record<MedioArqueo, string>;
  observacion: string | null;
}): { filas: FilaArqueo[]; hayDiferencia: boolean } {
  const filas = MEDIOS_ARQUEO.map((medio) => {
    const contado = montoContado(datos.contado[medio]);
    const esperado = monto(datos.esperado[medio]);
    return {
      medio,
      esperado: aTexto(esperado),
      contado: aTexto(contado),
      diferencia: restar(contado, esperado),
    };
  });
  const hayDiferencia = filas.some((f) => comparar(f.diferencia, CERO) !== 0);
  if (hayDiferencia && !datos.observacion?.trim()) {
    throw new ErrorDeNegocio(
      "OBSERVACION_REQUERIDA",
      "Hay diferencias en el arqueo: anota qué pasó.",
    );
  }
  return {
    hayDiferencia,
    filas: filas.map((f) => ({ ...f, diferencia: aTexto(f.diferencia) })),
  };
}
