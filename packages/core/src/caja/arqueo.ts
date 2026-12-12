// Arqueo del turno por medio de pago (docs/modulos/pos.md, sección 10). Funciones puras.
import { aTexto, comparar, monto, restar, sumar, type Monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { MEDIOS_PAGO, type MedioPago } from "../ventas/pagos";
import { montoContado } from "./fondo";

const CERO = monto("0");

/** Los medios que se cuentan. La nota de crédito no es dinero: se informa, no se cuenta. */
export const MEDIOS_ARQUEO = ["efectivo", "yape", "plin", "tarjeta", "transferencia"] as const;
export type MedioArqueo = (typeof MEDIOS_ARQUEO)[number];

/** Cómo se nombra cada medio en los mensajes de la caja. */
export const NOMBRE_MEDIO_ARQUEO: Record<MedioArqueo, string> = {
  efectivo: "Efectivo",
  yape: "Yape",
  plin: "Plin",
  tarjeta: "Tarjeta",
  transferencia: "Transferencia",
};

/** «a», «a y b», «a, b y c». */
function enumerar(nombres: readonly string[]): string {
  if (nombres.length <= 1) return nombres.join("");
  return `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}`;
}

/**
 * Hay diferencia y falta la observación. Dice en qué medios, **sin el monto ni si falta o
 * sobra**: el arqueo sigue siendo ciego y se puede contar de nuevo (pos.md, punto 46).
 */
export class ErrorDiferenciaArqueo extends ErrorDeNegocio {
  override readonly name: string = "ErrorDiferenciaArqueo";
  readonly medios: readonly MedioArqueo[];

  constructor(medios: readonly MedioArqueo[]) {
    const nombres = enumerar(medios.map((m) => NOMBRE_MEDIO_ARQUEO[m]));
    super(
      "OBSERVACION_REQUERIDA",
      `Hay una diferencia en ${nombres}: cuenta de nuevo o anota qué pasó.`,
    );
    this.medios = medios;
  }
}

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
    // La pasarela es de la tienda web: nunca entra a una caja ni a su arqueo (pago-web.md, P8).
    else if (pago.medio !== "pasarela") {
      esperado[pago.medio] = sumar(esperado[pago.medio], monto(pago.monto));
    }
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
  const conDiferencia = filas.filter((f) => comparar(f.diferencia, CERO) !== 0);
  const hayDiferencia = conDiferencia.length > 0;
  if (hayDiferencia && !datos.observacion?.trim()) {
    throw new ErrorDiferenciaArqueo(conDiferencia.map((f) => f.medio));
  }
  return {
    hayDiferencia,
    filas: filas.map((f) => ({ ...f, diferencia: aTexto(f.diferencia) })),
  };
}

export interface DatosResumenTurno {
  /** Las ventas del turno con sus pagos vigentes (sin los reemplazados). */
  ventas: readonly {
    total: string;
    anulada: boolean;
    pagos: readonly { medio: MedioPago; monto: string }[];
  }[];
  movimientos: readonly { tipo: "ingreso" | "egreso"; monto: string }[];
  reembolsos: readonly { medio: MedioArqueo; monto: string }[];
}

export const MEDIOS_TURNO = MEDIOS_PAGO.filter(
  (m): m is Exclude<MedioPago, "pasarela"> => m !== "pasarela",
);
export type MedioTurno = (typeof MEDIOS_TURNO)[number];

export interface ResumenTurno {
  ventas: { cantidad: number; total: string };
  anuladas: { cantidad: number; total: string };
  /**
   * Pagos de las ventas no anuladas; una venta mixta cuenta un pago en cada medio. Sin la
   * pasarela: es de la tienda web y nunca entra a un turno (pago-web.md, P8).
   */
  porMedio: Record<MedioTurno, { pagos: number; total: string }>;
  ingresos: string;
  egresos: string;
  reembolsos: Record<MedioArqueo, string>;
}

/** Las cifras del reporte de cierre (sección 10). Lo esperado y el arqueo van aparte. */
export function resumirTurno(datos: DatosResumenTurno): ResumenTurno {
  const ventas = { cantidad: 0, total: CERO };
  const anuladas = { cantidad: 0, total: CERO };
  const porMedio = Object.fromEntries(
    MEDIOS_TURNO.map((m) => [m, { pagos: 0, total: CERO }]),
  ) as Record<MedioTurno, { pagos: number; total: Monto }>;

  for (const venta of datos.ventas) {
    const grupo = venta.anulada ? anuladas : ventas;
    grupo.cantidad += 1;
    grupo.total = sumar(grupo.total, monto(venta.total));
    if (venta.anulada) continue;
    for (const pago of venta.pagos) {
      if (pago.medio === "pasarela") continue;
      porMedio[pago.medio].pagos += 1;
      porMedio[pago.medio].total = sumar(porMedio[pago.medio].total, monto(pago.monto));
    }
  }

  let ingresos = CERO;
  let egresos = CERO;
  for (const mov of datos.movimientos) {
    if (mov.tipo === "ingreso") ingresos = sumar(ingresos, monto(mov.monto));
    else egresos = sumar(egresos, monto(mov.monto));
  }

  const reembolsos = Object.fromEntries(MEDIOS_ARQUEO.map((m) => [m, CERO])) as Record<
    MedioArqueo,
    Monto
  >;
  for (const r of datos.reembolsos) {
    reembolsos[r.medio] = sumar(reembolsos[r.medio], monto(r.monto));
  }

  return {
    ventas: { cantidad: ventas.cantidad, total: aTexto(ventas.total) },
    anuladas: { cantidad: anuladas.cantidad, total: aTexto(anuladas.total) },
    porMedio: Object.fromEntries(
      MEDIOS_TURNO.map((m) => [m, { pagos: porMedio[m].pagos, total: aTexto(porMedio[m].total) }]),
    ) as ResumenTurno["porMedio"],
    ingresos: aTexto(ingresos),
    egresos: aTexto(egresos),
    reembolsos: Object.fromEntries(
      MEDIOS_ARQUEO.map((m) => [m, aTexto(reembolsos[m])]),
    ) as ResumenTurno["reembolsos"],
  };
}
