// Cuadro de movimientos de banco y efectivo (docs/modulos/contabilidad.md §11 y §12.6, aprobado
// por Andrés el 2026-12-30; casos CB-18 a CB-23 agregados al programar). Funciones puras: la
// lectura de la base y lo que se guarda van en el servicio.
import { aTexto, comparar, monto, restar, sumar, type Monto } from "../dinero";
import { ErrorDeNegocio } from "../errores";

/** Tipos de cuenta de dinero (regla 1). */
export const TIPOS_CUENTA_DINERO = [
  "banco",
  "billetera",
  "caja",
  "boveda",
  "por_liquidar",
] as const;
export type TipoCuentaDinero = (typeof TIPOS_CUENTA_DINERO)[number];

/** Los medios de cobro que son dinero. La nota de crédito no lo es (regla 8). */
export const MEDIOS_CON_CUENTA = ["yape", "plin", "tarjeta", "transferencia", "pasarela"] as const;
export type MedioConCuenta = (typeof MEDIOS_CON_CUENTA)[number];

export type Sentido = "ingreso" | "salida";
export type Sustento = "sustentado" | "por_sustentar";
export type OrigenMovimiento =
  "venta" | "devolucion" | "caja" | "arqueo" | "apertura" | "cierre" | "manual";

/** Un renglón del cuadro, venga del ERP o se haya anotado a mano. */
export interface MovimientoCuadro {
  origen: OrigenMovimiento;
  /** El id de la fila de origen (pago, devolución, movimiento de caja, turno o movimiento manual). */
  origenId: string;
  /** Nulo si el medio aún no tiene cuenta asignada (CB-23). */
  cuentaId: string | null;
  fecha: Date;
  sentido: Sentido;
  /** Siempre positivo, con dos decimales. */
  monto: string;
  numeroOperacion: string | null;
  descripcion: string;
  /** Tipo, serie y número del sustento, si lo hay. */
  comprobante: string | null;
  sustento: Sustento;
  nota: string | null;
  anulado: boolean;
}

/** A qué cuenta va cada medio (CB-P1) y la cuenta de cada caja y de cada bóveda (CB-P2). */
export interface AsignacionCuentas {
  porMedio: Partial<Record<MedioConCuenta, string | undefined>>;
  /** cajaId → cuenta de efectivo de esa caja. */
  cajas: Record<string, string | undefined>;
  /** localId → cuenta de la bóveda de esa tienda. */
  bovedas: Record<string, string | undefined>;
}

/** Lo que el ERP ya registró, leído por el servicio (regla 2). */
export interface FuentesCuadro {
  /** Pagos vigentes de las ventas (sin los reemplazados). */
  cobros: readonly {
    id: string;
    fecha: Date;
    medio: MedioConCuenta | "efectivo" | "nota_credito";
    monto: string;
    numeroOperacion: string | null;
    /** La caja del turno; nulo en el chat y la web. */
    cajaId: string | null;
    ventaAnulada: boolean;
    /** Serie y número del comprobante de la venta. */
    comprobante: string | null;
  }[];
  /** Devoluciones con dinero de vuelta. */
  reembolsos: readonly {
    id: string;
    fecha: Date;
    medio: MedioConCuenta | "efectivo";
    monto: string;
    numeroOperacion: string | null;
    cajaId: string | null;
    /** Serie y número de su nota de crédito. */
    notaCredito: string | null;
  }[];
  movimientosCaja: readonly {
    id: string;
    fecha: Date;
    cajaId: string;
    localId: string;
    tipo: "ingreso" | "egreso";
    monto: string;
    motivo: string;
    /** Egreso marcado «retiro a bóveda» en el POS (CB-18). */
    aBoveda: boolean;
  }[];
  /** Turnos cerrados: lo que fue a bóveda (contado en efectivo menos lo que quedó). */
  cierres: readonly {
    turnoId: string;
    fecha: Date;
    cajaId: string;
    localId: string;
    retiroBoveda: string;
  }[];
  diferenciasArqueo: readonly {
    turnoId: string;
    fecha: Date;
    cajaId: string;
    medio: string;
    /** Contado menos esperado. */
    diferencia: string;
  }[];
  /** Turnos abiertos o cerrados: lo contado al abrir menos lo que quedó en el cierre anterior. */
  aperturas: readonly { turnoId: string; fecha: Date; cajaId: string; diferencia: string }[];
}

const CERO = monto("0");

function nuevo(
  datos: Omit<MovimientoCuadro, "nota" | "anulado" | "numeroOperacion" | "comprobante"> &
    Partial<Pick<MovimientoCuadro, "numeroOperacion" | "comprobante" | "nota">>,
): MovimientoCuadro {
  return {
    numeroOperacion: null,
    comprobante: null,
    nota: null,
    anulado: false,
    ...datos,
  };
}

function cuentaDeMedio(
  asignacion: AsignacionCuentas,
  medio: MedioConCuenta | "efectivo",
  cajaId: string | null,
): string | null {
  if (medio === "efectivo") return (cajaId && asignacion.cajas[cajaId]) || null;
  return asignacion.porMedio[medio] ?? null;
}

/** Un monto con signo a sentido y valor absoluto; null si es cero. */
function conSigno(valor: string): { sentido: Sentido; monto: string } | null {
  const m = monto(valor);
  const c = comparar(m, CERO);
  if (c === 0) return null;
  return c > 0
    ? { sentido: "ingreso", monto: aTexto(m) }
    : { sentido: "salida", monto: aTexto(restar(CERO, m)) };
}

/**
 * Lo que el ERP ya sabe, convertido en renglones del cuadro (regla 2), ordenados por fecha.
 * No entran el pago con nota de crédito (regla 8, CB-15), el cobro de una venta anulada (regla 9,
 * CB-16) ni la diferencia de arqueo de un medio que no es efectivo (CB-20).
 */
export function movimientosDelErp(
  fuentes: FuentesCuadro,
  asignacion: AsignacionCuentas,
): MovimientoCuadro[] {
  const movs: MovimientoCuadro[] = [];

  for (const c of fuentes.cobros) {
    if (c.medio === "nota_credito" || c.ventaAnulada) continue;
    movs.push(
      nuevo({
        origen: "venta",
        origenId: c.id,
        cuentaId: cuentaDeMedio(asignacion, c.medio, c.cajaId),
        fecha: c.fecha,
        sentido: "ingreso",
        monto: aTexto(monto(c.monto)),
        numeroOperacion: c.numeroOperacion,
        descripcion: c.comprobante ? `Venta ${c.comprobante}` : "Venta",
        comprobante: c.comprobante,
        sustento: c.comprobante ? "sustentado" : "por_sustentar",
      }),
    );
  }

  for (const r of fuentes.reembolsos) {
    movs.push(
      nuevo({
        origen: "devolucion",
        origenId: r.id,
        cuentaId: cuentaDeMedio(asignacion, r.medio, r.cajaId),
        fecha: r.fecha,
        sentido: "salida",
        monto: aTexto(monto(r.monto)),
        numeroOperacion: r.numeroOperacion,
        descripcion: r.notaCredito ? `Reembolso ${r.notaCredito}` : "Reembolso",
        comprobante: r.notaCredito,
        sustento: r.notaCredito ? "sustentado" : "por_sustentar",
      }),
    );
  }

  for (const m of fuentes.movimientosCaja) {
    const cuentaCaja = asignacion.cajas[m.cajaId] ?? null;
    const valor = aTexto(monto(m.monto));
    if (m.tipo === "egreso" && m.aBoveda) {
      // CB-18: traslado entre cuentas propias, sustentado por sí mismo.
      const base = {
        origen: "caja" as const,
        origenId: m.id,
        fecha: m.fecha,
        monto: valor,
        descripcion: `Retiro a bóveda: ${m.motivo}`,
        sustento: "sustentado" as const,
      };
      movs.push(nuevo({ ...base, cuentaId: cuentaCaja, sentido: "salida" }));
      movs.push(
        nuevo({ ...base, cuentaId: asignacion.bovedas[m.localId] ?? null, sentido: "ingreso" }),
      );
      continue;
    }
    // CB-06: pago menor o ingreso de sencillo, sin comprobante en el ERP.
    movs.push(
      nuevo({
        origen: "caja",
        origenId: m.id,
        cuentaId: cuentaCaja,
        fecha: m.fecha,
        sentido: m.tipo === "egreso" ? "salida" : "ingreso",
        monto: valor,
        descripcion: m.motivo,
        sustento: "por_sustentar",
      }),
    );
  }

  for (const c of fuentes.cierres) {
    const retiro = monto(c.retiroBoveda);
    if (comparar(retiro, CERO) <= 0) continue;
    const base = {
      origen: "cierre" as const,
      origenId: c.turnoId,
      fecha: c.fecha,
      monto: aTexto(retiro),
      descripcion: "Retiro a bóveda al cerrar",
      sustento: "sustentado" as const,
    };
    movs.push(nuevo({ ...base, cuentaId: asignacion.cajas[c.cajaId] ?? null, sentido: "salida" }));
    movs.push(
      nuevo({ ...base, cuentaId: asignacion.bovedas[c.localId] ?? null, sentido: "ingreso" }),
    );
  }

  for (const d of fuentes.diferenciasArqueo) {
    if (d.medio !== "efectivo") continue;
    const s = conSigno(d.diferencia);
    if (!s) continue;
    movs.push(
      nuevo({
        origen: "arqueo",
        origenId: d.turnoId,
        cuentaId: asignacion.cajas[d.cajaId] ?? null,
        fecha: d.fecha,
        ...s,
        descripcion: s.sentido === "salida" ? "Faltante de arqueo" : "Sobrante de arqueo",
        sustento: "por_sustentar",
      }),
    );
  }

  for (const a of fuentes.aperturas) {
    const s = conSigno(a.diferencia);
    if (!s) continue;
    movs.push(
      nuevo({
        origen: "apertura",
        origenId: a.turnoId,
        cuentaId: asignacion.cajas[a.cajaId] ?? null,
        fecha: a.fecha,
        ...s,
        descripcion: "Diferencia al abrir",
        sustento: "por_sustentar",
      }),
    );
  }

  return ordenarPorFecha(movs);
}

/** Orden estable por fecha. */
export function ordenarPorFecha<T extends { fecha: Date }>(movs: readonly T[]): T[] {
  return movs
    .map((m, i) => [m, i] as const)
    .sort(([a, i], [b, j]) => a.fecha.getTime() - b.fecha.getTime() || i - j)
    .map(([m]) => m);
}

const MONTO_VALIDO = /^\d+(\.\d{1,2})?$/;

/** Monto escrito a mano: positivo y con hasta dos decimales (CB-17). */
function montoPositivo(valor: string): string {
  const texto = valor.trim();
  if (!MONTO_VALIDO.test(texto) || comparar(monto(texto), CERO) <= 0) {
    throw new ErrorDeNegocio(
      "MONTO_INVALIDO",
      "El monto debe ser mayor que cero y tener hasta dos decimales.",
    );
  }
  return aTexto(monto(texto));
}

function textoOpcional(valor: string | null | undefined): string | null {
  const t = valor?.trim() ?? "";
  return t === "" ? null : t;
}

export interface DatosMovimientoManual {
  cuentaId: string;
  fecha: Date;
  sentido: Sentido;
  monto: string;
  numeroOperacion: string | null;
  descripcion: string;
  comprobante: string | null;
  nota: string | null;
}

/**
 * Movimiento anotado a mano (regla 3). Sin comprobante se anota igual, por sustentar (regla 4).
 * Devuelve el renglón sin `origenId`: lo pone el servicio al guardarlo.
 */
export function validarMovimientoManual(
  datos: DatosMovimientoManual,
): Omit<MovimientoCuadro, "origenId"> {
  const descripcion = datos.descripcion.trim();
  if (descripcion === "") {
    throw new ErrorDeNegocio("DESCRIPCION_REQUERIDA", "Escribe una descripción.");
  }
  const comprobante = textoOpcional(datos.comprobante);
  return {
    origen: "manual",
    cuentaId: datos.cuentaId,
    fecha: datos.fecha,
    sentido: datos.sentido,
    monto: montoPositivo(datos.monto),
    numeroOperacion: textoOpcional(datos.numeroOperacion),
    descripcion,
    comprobante,
    sustento: comprobante ? "sustentado" : "por_sustentar",
    nota: textoOpcional(datos.nota),
    anulado: false,
  };
}

/** Movimiento entre cuentas propias (regla 6, CB-12): una salida y una entrada del mismo monto. */
export function trasladoEntreCuentas(datos: {
  desdeCuentaId: string;
  haciaCuentaId: string;
  fecha: Date;
  monto: string;
  numeroOperacion: string | null;
  descripcion: string;
}): [Omit<MovimientoCuadro, "origenId">, Omit<MovimientoCuadro, "origenId">] {
  if (datos.desdeCuentaId === datos.haciaCuentaId) {
    throw new ErrorDeNegocio("MISMA_CUENTA", "Elige dos cuentas distintas.");
  }
  const base = {
    fecha: datos.fecha,
    monto: datos.monto,
    numeroOperacion: datos.numeroOperacion,
    descripcion: datos.descripcion,
    // El traslado se sustenta solo: no cambia el dinero de la empresa.
    comprobante: null,
    nota: null,
  };
  const sale = validarMovimientoManual({
    ...base,
    cuentaId: datos.desdeCuentaId,
    sentido: "salida",
  });
  const entra = validarMovimientoManual({
    ...base,
    cuentaId: datos.haciaCuentaId,
    sentido: "ingreso",
  });
  return [
    { ...sale, sustento: "sustentado" },
    { ...entra, sustento: "sustentado" },
  ];
}

/** Ponerle el comprobante a uno por sustentar (regla 4, CB-13): solo cambian sustento y nota. */
export function sustentarMovimiento(
  mov: Pick<MovimientoCuadro, "sustento" | "anulado">,
  datos: { comprobante: string; nota: string | null },
): { sustento: "sustentado"; comprobante: string; nota: string | null } {
  if (mov.anulado) {
    throw new ErrorDeNegocio("MOVIMIENTO_ANULADO", "El movimiento está anulado.");
  }
  if (mov.sustento === "sustentado") {
    throw new ErrorDeNegocio("YA_SUSTENTADO", "El movimiento ya está sustentado.");
  }
  const comprobante = textoOpcional(datos.comprobante);
  if (!comprobante) {
    throw new ErrorDeNegocio("COMPROBANTE_REQUERIDO", "Escribe el comprobante que lo sustenta.");
  }
  return { sustento: "sustentado", comprobante, nota: textoOpcional(datos.nota) };
}

/** Anular un movimiento manual (regla 5, CB-14): con motivo y una sola vez. */
export function anularMovimiento(
  mov: Pick<MovimientoCuadro, "origen" | "anulado">,
  motivo: string,
): { motivo: string } {
  if (mov.origen !== "manual") {
    throw new ErrorDeNegocio(
      "NO_ES_MANUAL",
      "Solo se anula un movimiento anotado a mano; lo demás se corrige en su módulo.",
    );
  }
  if (mov.anulado) {
    throw new ErrorDeNegocio("MOVIMIENTO_ANULADO", "El movimiento ya está anulado.");
  }
  const m = motivo.trim();
  if (m === "") throw new ErrorDeNegocio("MOTIVO_REQUERIDO", "Escribe el motivo de la anulación.");
  return { motivo: m };
}

export interface SaldoInicial {
  monto: string;
  /** Desde cuándo vale: los movimientos anteriores ya están dentro del saldo. */
  fecha: Date;
}

function cuentaEnSaldo(
  cuentaId: string,
  inicial: SaldoInicial | null,
  hasta: Date | undefined,
): (m: MovimientoCuadro) => boolean {
  return (m) =>
    m.cuentaId === cuentaId &&
    (!inicial || m.fecha.getTime() >= inicial.fecha.getTime()) &&
    (!hasta || m.fecha.getTime() <= hasta.getTime());
}

function efecto(m: MovimientoCuadro): Monto {
  if (m.anulado) return CERO;
  return m.sentido === "ingreso" ? monto(m.monto) : restar(CERO, monto(m.monto));
}

/** Saldo de una cuenta (regla 7): saldo inicial más ingresos menos salidas hasta `hasta`. */
export function saldoDeCuentaDinero(
  cuentaId: string,
  inicial: SaldoInicial | null,
  movs: readonly MovimientoCuadro[],
  hasta?: Date,
): string {
  const deLaCuenta = movs.filter(cuentaEnSaldo(cuentaId, inicial, hasta));
  return aTexto(sumar(monto(inicial?.monto ?? "0"), ...deLaCuenta.map(efecto)));
}

/** El cuadro de una cuenta, en orden de fecha, con el saldo después de cada renglón. */
export function cuadroDeCuenta(
  cuentaId: string,
  inicial: SaldoInicial | null,
  movs: readonly MovimientoCuadro[],
  hasta?: Date,
): { movimiento: MovimientoCuadro; saldo: string }[] {
  let saldo = monto(inicial?.monto ?? "0");
  return ordenarPorFecha(movs.filter(cuentaEnSaldo(cuentaId, inicial, hasta))).map((m) => {
    saldo = sumar(saldo, efecto(m));
    return { movimiento: m, saldo: aTexto(saldo) };
  });
}
