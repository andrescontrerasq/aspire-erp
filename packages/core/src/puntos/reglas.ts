// Programa de puntos (docs/modulos/puntos.md, aprobada el 2026-12-15). Reglas puras: sin base
// de datos ni HTTP. El saldo nunca se guarda: es la suma de los movimientos (regla 1 del módulo).
import { diasCalendarioLima } from "../analisis/reportes";
import {
  aTexto,
  comparar,
  dividir,
  monto,
  multiplicar,
  piso,
  redondearHaciaAbajo,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";
import { desglosarTotal, type AfectacionIgvVenta } from "../ventas/montos";

const CERO = monto("0");
const DIEZ = monto("10");
const CIEN = monto("100");
const HORA_MS = 60 * 60 * 1000;
const DIA_MS = 24 * HORA_MS;
const DESFASE_LIMA_MS = 5 * HORA_MS;

// ---------------------------------------------------------------- Parámetros (regla 26)

export interface ParametrosPuntos {
  /** Puntos por cada sol de productos. */
  puntosPorSol: number;
  /** Soles por punto al canjear (texto decimal). */
  valorPunto: string;
  minimoCanje: number;
  multiploCanje: number;
  /** Tope del canje sobre los productos después del cupón, en %. */
  topePorcentaje: number;
  /** Horas de espera, en días de 24 h, para que lo ganado se pueda usar. */
  diasDisponible: number;
  /** Vence todo el saldo positivo si pasan MÁS de estos días sin comprar. */
  diasVencer: number;
  /** Días antes del vencimiento en que se envía el aviso. */
  diasAviso: number;
}

export const PARAMETROS_PUNTOS_POR_DEFECTO: ParametrosPuntos = {
  puntosPorSol: 1,
  valorPunto: "0.02",
  minimoCanje: 100,
  multiploCanje: 5,
  topePorcentaje: 30,
  diasDisponible: 7,
  diasVencer: 365,
  diasAviso: 30,
};

export interface ParametrosPuntosVigencia extends ParametrosPuntos {
  vigenteDesde: Date;
  vigenteHasta: Date | null;
}

/** El juego vigente en `fecha`; sin historial, los valores por defecto. */
export function parametrosPuntosVigentes(
  historial: readonly ParametrosPuntosVigencia[],
  fecha: Date,
): ParametrosPuntos {
  const vigente = historial.find(
    (h) =>
      h.vigenteDesde.getTime() <= fecha.getTime() &&
      (h.vigenteHasta === null || fecha.getTime() < h.vigenteHasta.getTime()),
  );
  if (!vigente) return PARAMETROS_PUNTOS_POR_DEFECTO;
  return {
    puntosPorSol: vigente.puntosPorSol,
    valorPunto: vigente.valorPunto,
    minimoCanje: vigente.minimoCanje,
    multiploCanje: vigente.multiploCanje,
    topePorcentaje: vigente.topePorcentaje,
    diasDisponible: vigente.diasDisponible,
    diasVencer: vigente.diasVencer,
    diasAviso: vigente.diasAviso,
  };
}

function esEnteroEntre(n: number, min: number, max: number): boolean {
  return Number.isInteger(n) && n >= min && n <= max;
}

/**
 * Rangos razonables y coherencia: el mínimo es múltiplo del múltiplo, y el valor de un múltiplo
 * es múltiplo de S/ 0.10 (el canje se reparte en décimos, regla 15; PP-5).
 */
export function validarParametrosPuntos(p: ParametrosPuntos): void {
  const invalido = (detalle: string): never => {
    throw new ErrorDeNegocio("PUNTOS_PARAMETROS_INVALIDOS", detalle);
  };
  if (!/^\d+(\.\d{1,4})?$/.test(p.valorPunto) || comparar(monto(p.valorPunto), CERO) <= 0) {
    invalido("El valor del punto debe ser mayor que cero.");
  }
  if (!esEnteroEntre(p.puntosPorSol, 1, 100)) invalido("Puntos por sol: de 1 a 100.");
  if (!esEnteroEntre(p.multiploCanje, 1, 1000)) invalido("El múltiplo debe ser de 1 a 1000.");
  if (!esEnteroEntre(p.minimoCanje, 1, 100_000) || p.minimoCanje % p.multiploCanje !== 0) {
    invalido("El mínimo de canje debe ser un múltiplo del múltiplo.");
  }
  if (!esEnteroEntre(p.topePorcentaje, 1, 100)) invalido("El tope va de 1 % a 100 %.");
  if (!esEnteroEntre(p.diasDisponible, 0, 90)) invalido("Días para estar disponibles: 0 a 90.");
  if (!esEnteroEntre(p.diasVencer, 30, 3650)) invalido("Días para vencer: 30 a 3650.");
  if (!esEnteroEntre(p.diasAviso, 1, p.diasVencer - 1)) {
    invalido("El aviso va de 1 día a un día antes de vencer.");
  }
  const valorMultiplo = multiplicar(monto(p.valorPunto), monto(String(p.multiploCanje)));
  if (!esMultiploDeDecimo(valorMultiplo)) {
    invalido("El múltiplo de canje debe valer un múltiplo de S/ 0.10.");
  }
}

function esMultiploDeDecimo(valor: Monto): boolean {
  return multiplicar(valor, DIEZ).isInteger();
}

// ---------------------------------------------------------------- Inscripción (reglas 1 a 4)

/** DNI y carné de extranjería (catálogo 06 de SUNAT). */
const DOCUMENTOS_INSCRIBIBLES = new Set(["1", "4"]);

export function validarInscripcion(datos: {
  tipoDocumento: string;
  aceptaTerminos: boolean;
}): void {
  if (!DOCUMENTOS_INSCRIBIBLES.has(datos.tipoDocumento)) {
    throw new ErrorDeNegocio(
      "PUNTOS_DOCUMENTO",
      "Solo se inscribe un cliente con DNI o carné de extranjería.",
    );
  }
  if (!datos.aceptaTerminos) {
    throw new ErrorDeNegocio(
      "PUNTOS_TERMINOS",
      "El cliente debe aceptar los términos del programa.",
    );
  }
}

/** PP-2: al retirarse se pierde el saldo positivo; un saldo negativo queda anotado. */
export function puntosAlRetirarse(saldo: number): number {
  return saldo > 0 ? -saldo : 0;
}

// ---------------------------------------------------------------- Ganar (reglas 5 a 9)

export interface CuentaParaGanar {
  inscritoEn: Date;
  retiradoEn: Date | null;
}

export interface VentaParaPuntos {
  /** `03` boleta; `01` factura (no suma, P7). */
  tipoComprobante: string;
  /** Emisión de la venta (en chat y web, la confirmación del pago). */
  fecha: Date;
  /** Totales con IGV de las líneas de producto, ya con descuentos, cupón y canje. Sin el envío. */
  lineasProducto: readonly string[];
}

/** Parte entera de los productos × puntos por sol (regla 6). */
export function puntosDeProductos(lineasProducto: readonly string[], p: ParametrosPuntos): number {
  const total = sumar(...lineasProducto.map((l) => monto(l)));
  return piso(multiplicar(total, monto(String(p.puntosPorSol)))).toNumber();
}

/** Puntos que gana una venta emitida, o 0 si no suma (reglas 4, 5 y 6; PP-2). */
export function puntosGanados(
  venta: VentaParaPuntos,
  cuenta: CuentaParaGanar | null,
  p: ParametrosPuntos,
): number {
  if (cuenta === null || cuenta.retiradoEn !== null) return 0;
  if (venta.tipoComprobante !== "03") return 0;
  if (venta.fecha.getTime() < cuenta.inscritoEn.getTime()) return 0;
  return puntosDeProductos(venta.lineasProducto, p);
}

/** Regla 9: fecha y hora de la venta + días × 24 h. */
export function disponibleDesde(fecha: Date, p: ParametrosPuntos): Date {
  return new Date(fecha.getTime() + p.diasDisponible * DIA_MS);
}

// ---------------------------------------------------------------- Saldo (reglas 14 y 21)

export interface MovimientoPuntos {
  /** Con signo. */
  puntos: number;
  disponibleDesde: Date;
}

export interface SaldoPuntos {
  saldo: number;
  /**
   * Ganados que aún no llegan a su fecha de disponibilidad, menos lo revertido de ellos (la
   * reversión lleva la fecha de lo ganado que quita).
   */
  porLiberar: number;
  /** En canjes sin cerrar. */
  reservado: number;
  /** Lo que se puede canjear ahora (puede ser negativo). */
  disponible: number;
}

export function saldoPuntos(
  movimientos: readonly MovimientoPuntos[],
  ahora: Date,
  reservado = 0,
): SaldoPuntos {
  let saldo = 0;
  let porLiberar = 0;
  for (const m of movimientos) {
    saldo += m.puntos;
    // Lo ganado que aún no se libera, neto de lo revertido con la misma fecha (regla 19).
    if (m.disponibleDesde.getTime() > ahora.getTime()) porLiberar += m.puntos;
  }
  return { saldo, porLiberar, reservado, disponible: saldo - porLiberar - reservado };
}

// ---------------------------------------------------------------- Canje (reglas 11 a 18)

/** Soles de `puntos` al valor vigente. */
export function montoDePuntos(puntos: number, p: ParametrosPuntos): Monto {
  return multiplicar(monto(String(puntos)), monto(p.valorPunto));
}

/** Regla 13: % de los productos después del cupón, hacia abajo a S/ 0.10, en múltiplos válidos. */
export function topeCanje(
  productos: readonly string[],
  p: ParametrosPuntos,
): { monto: string; puntos: number } {
  const base = sumar(...productos.map((l) => monto(l)));
  const tope = redondearHaciaAbajo(
    dividir(multiplicar(base, monto(String(p.topePorcentaje))), CIEN),
    1,
  );
  const enPuntos = piso(dividir(tope, monto(p.valorPunto))).toNumber();
  const puntos = enPuntos - (enPuntos % p.multiploCanje);
  return { monto: aTexto(montoDePuntos(puntos, p)), puntos };
}

export interface CanjeValidado {
  puntos: number;
  /** En soles, múltiplo de S/ 0.10. */
  monto: string;
}

/** Reglas 12 a 14. `productos`: totales de las líneas de producto después del cupón. */
export function validarCanje(
  datos: { puntos: number; disponible: number; productos: readonly string[] },
  p: ParametrosPuntos,
): CanjeValidado {
  const { puntos } = datos;
  if (!Number.isInteger(puntos) || puntos <= 0) {
    throw new ErrorDeNegocio("PUNTOS_INVALIDOS", "Indica cuántos puntos se canjean.");
  }
  if (puntos < p.minimoCanje) {
    throw new ErrorDeNegocio(
      "PUNTOS_MINIMO",
      `Se canjean como mínimo ${String(p.minimoCanje)} puntos.`,
    );
  }
  if (puntos % p.multiploCanje !== 0) {
    throw new ErrorDeNegocio(
      "PUNTOS_MULTIPLO",
      `Se canjea en múltiplos de ${String(p.multiploCanje)} puntos.`,
    );
  }
  if (puntos > datos.disponible) {
    throw new ErrorDeNegocio(
      "PUNTOS_SALDO_INSUFICIENTE",
      `Solo hay ${String(Math.max(0, datos.disponible))} puntos disponibles.`,
    );
  }
  const valor = montoDePuntos(puntos, p);
  const tope = topeCanje(datos.productos, p);
  if (comparar(valor, monto(tope.monto)) > 0) {
    throw new ErrorDeNegocio(
      "PUNTOS_TOPE",
      `En esta compra se pueden canjear hasta ${String(tope.puntos)} puntos (S/ ${tope.monto}).`,
    );
  }
  if (!esMultiploDeDecimo(valor)) {
    // Con parámetros válidos no pasa (validarParametrosPuntos); se protege el reparto en décimos.
    throw new ErrorDeNegocio("PUNTOS_MULTIPLO", "El canje debe valer un múltiplo de S/ 0.10.");
  }
  return { puntos, monto: aTexto(valor) };
}

/**
 * Regla 15: reparte el canje entre las líneas en proporción a su total (después del cupón), en
 * décimos de sol; los décimos sobrantes van a los mayores restos, luego a la de mayor total y
 * luego a la primera. Devuelve la parte de cada línea, en el mismo orden.
 */
export function repartirCanje(lineas: readonly string[], montoCanje: string): string[] {
  const totales = lineas.map((l) => monto(l));
  const suma = sumar(...totales);
  const canje = monto(montoCanje);
  if (
    lineas.length === 0 ||
    comparar(canje, CERO) <= 0 ||
    comparar(canje, suma) > 0 ||
    !esMultiploDeDecimo(canje)
  ) {
    throw new ErrorDeNegocio("PUNTOS_REPARTO", "El canje no se puede repartir en esta venta.");
  }
  const decimos = multiplicar(canje, DIEZ);
  const partes = totales.map((total, indice) => {
    const exacta = dividir(multiplicar(decimos, total), suma);
    const entera = piso(exacta);
    return { indice, total, entera, resto: restar(exacta, entera), extra: 0 };
  });
  let faltan = restar(decimos, sumar(...partes.map((p) => p.entera))).toNumber();
  const orden = [...partes].sort(
    (a, b) => comparar(b.resto, a.resto) || comparar(b.total, a.total) || a.indice - b.indice,
  );
  for (const parte of orden) {
    if (faltan <= 0) break;
    parte.extra = 1;
    faltan -= 1;
  }
  return partes.map((p) => aTexto(dividir(sumar(p.entera, monto(String(p.extra))), DIEZ)));
}

/** Montos de la línea tras su parte del canje: el IGV se recalcula sobre el total (regla 15). */
export function lineaConCanje(
  totalLinea: string,
  parte: string,
  afectacionIgv: AfectacionIgvVenta,
): { total: string; baseImponible: string; igv: string } {
  const total = restar(monto(totalLinea), monto(parte));
  if (comparar(total, CERO) < 0) {
    throw new ErrorDeNegocio("PUNTOS_REPARTO", "El canje no puede pasar el total de la línea.");
  }
  const { base, igv } = desglosarTotal(total, afectacionIgv);
  return { total: aTexto(total), baseImponible: aTexto(base), igv: aTexto(igv) };
}

/** Una línea de producto antes del canje (ya con el descuento manual y el cupón). */
export interface LineaParaCanje {
  total: string;
  cantidad: number;
  afectacionIgv: AfectacionIgvVenta;
}

export interface LineaCanjeada {
  /** La parte del canje de la línea (`venta_linea.descuento_puntos`). */
  descuentoPuntos: string;
  total: string;
  baseImponible: string;
  igv: string;
  /** Sin IGV, 6 decimales. */
  valorUnitario: string;
}

/** Reglas 11 y 15: reparte el canje entre las líneas de producto y recalcula sus montos. */
export function canjeEnLineas(
  lineas: readonly LineaParaCanje[],
  montoCanje: string,
): LineaCanjeada[] {
  const partes = repartirCanje(
    lineas.map((l) => l.total),
    montoCanje,
  );
  return lineas.map((l, i) => {
    const parte = partes[i] ?? "0.00";
    const montos = lineaConCanje(l.total, parte, l.afectacionIgv);
    if (comparar(monto(montos.total), CERO) <= 0) {
      throw new ErrorDeNegocio("PUNTOS_REPARTO", "El canje no puede dejar una línea en cero.");
    }
    const { baseExacta } = desglosarTotal(monto(montos.total), l.afectacionIgv);
    return {
      descuentoPuntos: parte,
      ...montos,
      valorUnitario: aTexto(dividir(baseExacta, monto(String(l.cantidad))), 6),
    };
  });
}

// ---------------------------------------------------------------- Código (regla 17)

export const MINUTOS_CODIGO_PUNTOS = 10;
export const MAX_INTENTOS_CODIGO_PUNTOS = 5;

export function venceCodigoEn(creado: Date): Date {
  return new Date(creado.getTime() + MINUTOS_CODIGO_PUNTOS * 60 * 1000);
}

export function exigirCorreoParaCanje(correoVerificable: string | null): void {
  if (correoVerificable === null || correoVerificable.trim() === "") {
    throw new ErrorDeNegocio(
      "PUNTOS_SIN_CORREO",
      "El cliente no tiene un correo verificable. Regístralo en su ficha para canjear.",
    );
  }
}

export type EstadoCanje = "pedido" | "reservado" | "aplicado" | "liberado";

/**
 * Lanza si el código no sirve. `coincide`: el hash del código escrito es el guardado.
 * Orden: usado, vencido, bloqueado y, al final, incorrecto (el servicio suma el intento).
 */
export function verificarCodigoCanje(
  canje: { estado: EstadoCanje; intentos: number; venceCodigoEn: Date },
  coincide: boolean,
  ahora: Date,
): void {
  if (canje.estado !== "pedido") {
    throw new ErrorDeNegocio("PUNTOS_CODIGO_USADO", "Ese código ya se usó. Pide uno nuevo.");
  }
  if (ahora.getTime() >= canje.venceCodigoEn.getTime()) {
    throw new ErrorDeNegocio("PUNTOS_CODIGO_VENCIDO", "El código venció. Pide uno nuevo.");
  }
  if (canje.intentos >= MAX_INTENTOS_CODIGO_PUNTOS) {
    throw new ErrorDeNegocio(
      "PUNTOS_CODIGO_BLOQUEADO",
      "Demasiados intentos con ese código. Pide uno nuevo.",
    );
  }
  if (!coincide) {
    throw new ErrorDeNegocio("PUNTOS_CODIGO_INCORRECTO", "El código no es correcto.");
  }
}

// ---------------------------------------------------------------- Devolver y anular (19 a 22)

/** Regla 19: parte entera de antes menos parte entera de lo que queda (nunca más de lo ganado). */
export function puntosARevertir(
  productosAntes: string,
  productosQuedan: string,
  p: ParametrosPuntos,
): number {
  return puntosDeProductos([productosAntes], p) - puntosDeProductos([productosQuedan], p);
}

/**
 * Regla 20: puntos del canje que regresan al devolver unidades de una línea. La línea tiene
 * `parteLinea` soles del canje, que valen `parteLinea × puntosCanje ÷ montoCanje` puntos; por
 * unidades se reparte con la misma resta de partes enteras (PP-6), así la suma nunca pasa.
 */
export function puntosCanjeADevolver(datos: {
  puntosCanje: number;
  montoCanje: string;
  parteLinea: string;
  cantidadLinea: number;
  cantidadYaDevuelta: number;
  cantidadDevuelta: number;
}): number {
  const { cantidadLinea, cantidadYaDevuelta, cantidadDevuelta } = datos;
  if (
    !Number.isInteger(cantidadDevuelta) ||
    cantidadDevuelta <= 0 ||
    cantidadYaDevuelta + cantidadDevuelta > cantidadLinea
  ) {
    throw new ErrorDeNegocio("PUNTOS_DEVOLUCION", "La cantidad devuelta no cuadra con la línea.");
  }
  const puntosLinea = piso(
    dividir(
      multiplicar(monto(datos.parteLinea), monto(String(datos.puntosCanje))),
      monto(datos.montoCanje),
    ),
  );
  const hasta = (cantidad: number) =>
    piso(
      dividir(multiplicar(puntosLinea, monto(String(cantidad))), monto(String(cantidadLinea))),
    ).toNumber();
  return hasta(cantidadYaDevuelta + cantidadDevuelta) - hasta(cantidadYaDevuelta);
}

export type TipoMovimientoPuntos =
  "gana" | "revierte" | "canjea" | "devuelve_canje" | "vence" | "ajuste" | "retiro" | "regalo";

/** Regla 22: lo que falta revertir y devolver de una venta anulada, según sus movimientos. */
export function anulacionPuntos(
  movimientosDeLaVenta: readonly { tipo: TipoMovimientoPuntos; puntos: number }[],
): { revertir: number; devolverCanje: number } {
  let ganado = 0;
  let usado = 0;
  for (const m of movimientosDeLaVenta) {
    if (m.tipo === "gana" || m.tipo === "revierte") ganado += m.puntos;
    if (m.tipo === "canjea" || m.tipo === "devuelve_canje") usado -= m.puntos;
  }
  return { revertir: ganado === 0 ? 0 : -ganado, devolverCanje: usado };
}

// ---------------------------------------------------------------- Vencer (reglas 23 a 25)

/** 00:00 de Lima del día de `fecha` más `dias`. */
function inicioDiaLima(fecha: Date, dias: number): Date {
  const dia = Math.floor((fecha.getTime() - DESFASE_LIMA_MS) / DIA_MS) + dias;
  return new Date(dia * DIA_MS + DESFASE_LIMA_MS);
}

/** Regla 25-A: días en que nada vence después de un regalo de campaña. Fijo, no es parámetro. */
export const DIAS_MINIMOS_REGALO = 30;

/** De qué depende cuándo vence el saldo de una cuenta. */
export interface PlazoPuntos {
  /** La última compra o, sin compras después de inscribirse, la inscripción. */
  ultimaCompra: Date;
  /** El regalo de campaña más reciente, si hubo. */
  ultimoRegalo?: Date | null;
}

/**
 * Primer día (00:00 de Lima) en que el saldo ya está vencido: el del plazo normal (regla 23) o el
 * del último regalo (regla 25-A), el que termine después.
 */
export function fechaVencimientoPuntos(plazo: PlazoPuntos, p: ParametrosPuntos): Date {
  const normal = inicioDiaLima(plazo.ultimaCompra, p.diasVencer + 1);
  if (!plazo.ultimoRegalo) return normal;
  const porRegalo = inicioDiaLima(plazo.ultimoRegalo, DIAS_MINIMOS_REGALO + 1);
  return porRegalo.getTime() > normal.getTime() ? porRegalo : normal;
}

/**
 * Reglas 23, 25 y 25-A: si el plazo ya terminó y el saldo es positivo, vence todo con la fecha que
 * correspondía (aunque la tarea corra después).
 */
export function vencimientoPuntos(
  datos: PlazoPuntos & { saldo: number; hoy: Date },
  p: ParametrosPuntos,
): { puntos: number; fecha: Date } | null {
  if (datos.saldo <= 0) return null;
  const fecha = fechaVencimientoPuntos(datos, p);
  if (datos.hoy.getTime() < fecha.getTime()) return null;
  return { puntos: -datos.saldo, fecha };
}

/**
 * Regla 24: un aviso desde el día `diasVencer − diasAviso`, una vez por última compra. Regla 25-B:
 * pasado `diasVencer`, si un regalo alargó el plazo, un aviso más por regalo.
 */
export function debeAvisarVencimiento(
  datos: PlazoPuntos & {
    saldo: number;
    hoy: Date;
    tieneCorreo: boolean;
    avisoEnviadoEn: Date | null;
  },
  p: ParametrosPuntos,
): boolean {
  if (datos.saldo <= 0 || !datos.tieneCorreo) return false;
  const dias = diasCalendarioLima(datos.ultimaCompra, datos.hoy);
  if (dias < p.diasVencer - p.diasAviso) return false;
  if (datos.hoy.getTime() >= fechaVencimientoPuntos(datos, p).getTime()) return false;
  // Pasado el plazo normal, solo un regalo mantiene vivo el saldo: el aviso va por ese regalo.
  const desde = dias > p.diasVencer && datos.ultimoRegalo ? datos.ultimoRegalo : datos.ultimaCompra;
  return datos.avisoEnviadoEn === null || datos.avisoEnviadoEn.getTime() < desde.getTime();
}

// ---------------------------------------------------------------- Ajuste (regla 27)

export const MAX_MOTIVO_AJUSTE_PUNTOS = 300;

export function validarAjustePuntos(datos: { puntos: number; motivo: string }): {
  puntos: number;
  motivo: string;
} {
  if (!Number.isInteger(datos.puntos) || datos.puntos === 0 || Math.abs(datos.puntos) > 1_000_000) {
    throw new ErrorDeNegocio(
      "PUNTOS_AJUSTE_INVALIDO",
      "El ajuste debe ser un número entero de puntos, distinto de cero.",
    );
  }
  const motivo = datos.motivo.trim();
  if (motivo === "" || motivo.length > MAX_MOTIVO_AJUSTE_PUNTOS) {
    throw new ErrorDeNegocio(
      "PUNTOS_AJUSTE_MOTIVO",
      `Escribe el motivo del ajuste (hasta ${String(MAX_MOTIVO_AJUSTE_PUNTOS)} caracteres).`,
    );
  }
  return { puntos: datos.puntos, motivo };
}

// ---------------------------------------------------------------- Indicadores (sección 7)

/** Lo que costaría si todos canjearan hoy: saldo positivo vivo × valor vigente. */
export function pasivoDePuntos(saldoPositivoVivo: number, p: ParametrosPuntos): string {
  return aTexto(montoDePuntos(Math.max(0, saldoPositivoVivo), p));
}

/** Soles canjeados en el periodo (cada canje con el valor al canjear). */
export function costoDelPrograma(montosCanjeados: readonly string[]): string {
  return aTexto(sumar(...montosCanjeados.map((m) => monto(m))));
}
