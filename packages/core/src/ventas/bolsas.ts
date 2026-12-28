// Bolsas plásticas en la caja e ICBPER (docs/modulos/bolsas.md, secciones 3 y 4). Funciones puras.
// El ICBPER no es base del IGV ni ingreso: va aparte. total = base + IGV + ICBPER.
import { diaEnLima } from "../acceso";
import { aTexto, comparar, monto, multiplicar, redondear, sumar } from "../dinero";
import { ErrorDeNegocio, exigir } from "../errores";
import {
  calcularLineaVenta,
  totalesVenta,
  type LineaVentaCalculada,
  type MontosVenta,
} from "./montos";

const CERO = monto("0");

export interface TarifaIcbper {
  /** Primer día en que rige, en Lima (`YYYY-MM-DD`). Rige hasta que empieza la siguiente. */
  vigenteDesde: string;
  /** Soles por bolsa. */
  monto: string;
}

/** La tarifa que rige el día de la venta (regla 4). Lanza `SIN_TARIFA_ICBPER` si no hay ninguna. */
export function tarifaIcbperVigente(historial: readonly TarifaIcbper[], fecha: Date): string {
  const dia = diaEnLima(fecha);
  let vigente: TarifaIcbper | null = null;
  for (const t of historial) {
    if (t.vigenteDesde <= dia && (vigente === null || t.vigenteDesde > vigente.vigenteDesde)) {
      vigente = t;
    }
  }
  if (vigente === null) {
    throw new ErrorDeNegocio(
      "SIN_TARIFA_ICBPER",
      "No hay una tarifa del impuesto a las bolsas para esta fecha.",
    );
  }
  return vigente.monto;
}

/**
 * `bruto` y `valorUnitario` son del precio de la bolsa, sin el ICBPER; `total` lo incluye:
 * total = bruto + impuestoBolsas = baseImponible + igv + impuestoBolsas.
 */
export interface LineaBolsaCalculada extends LineaVentaCalculada {
  impuestoBolsas: string;
}

/** Montos de la línea de bolsa (regla 3). Es gravada y nunca lleva descuento (regla 5). */
export function calcularLineaBolsa(datos: {
  cantidad: number;
  /** Con IGV, sin el ICBPER. */
  precioUnitario: string;
  tarifaIcbper: string;
}): LineaBolsaCalculada {
  const tarifa = monto(datos.tarifaIcbper);
  if (comparar(tarifa, CERO) <= 0 || comparar(tarifa, redondear(tarifa)) !== 0) {
    throw new ErrorDeNegocio(
      "TARIFA_ICBPER_INVALIDA",
      "La tarifa del impuesto a las bolsas debe ser mayor que cero y tener hasta 2 decimales.",
    );
  }
  const linea = calcularLineaVenta({
    cantidad: datos.cantidad,
    precioUnitario: datos.precioUnitario,
    afectacionIgv: "10",
    descuento: null,
  });
  const impuesto = multiplicar(tarifa, monto(String(datos.cantidad)));
  return {
    ...linea,
    impuestoBolsas: aTexto(impuesto),
    total: aTexto(sumar(monto(linea.total), impuesto)),
  };
}

export interface MontosVentaConBolsas extends MontosVenta {
  impuestoBolsas: string;
}

/** Totales de la venta con el ICBPER aparte: la suma de sus líneas. */
export function totalesVentaConBolsas(
  lineas: readonly (LineaVentaCalculada | LineaBolsaCalculada)[],
): MontosVentaConBolsas {
  const impuestos = lineas.map((l) => ("impuestoBolsas" in l ? monto(l.impuestoBolsas) : CERO));
  return { ...totalesVenta(lineas), impuestoBolsas: aTexto(sumar(...impuestos)) };
}

/** Las líneas que cuentan para descuentos, cupones y puntos (regla 5): todas menos las bolsas. */
export function sinBolsas<T extends { esBolsa: boolean }>(lineas: readonly T[]): T[] {
  return lineas.filter((l) => !l.esBolsa);
}

/**
 * Reparte un descuento o un canje solo entre lo que no es bolsa. `repartir` recibe esas líneas y
 * devuelve la parte de cada una; el resultado sigue el orden original, con `null` en las bolsas.
 */
export function repartirSinBolsas<T extends { esBolsa: boolean }, R>(
  lineas: readonly T[],
  repartir: (productos: T[]) => readonly R[],
): (R | null)[] {
  const productos = sinBolsas(lineas);
  if (productos.length === 0) {
    throw new ErrorDeNegocio("SOLO_BOLSAS", "Las bolsas no llevan descuentos ni puntos.");
  }
  const partes = repartir(productos);
  let siguiente = 0;
  return lineas.map((l) =>
    l.esBolsa ? null : exigir(partes[siguiente++], "parte de la línea en el reparto"),
  );
}

export interface ResumenBolsas {
  bolsas: number;
  impuesto: string;
}

/**
 * Bolsas e ICBPER de un periodo, para la declaración mensual. Suma el impuesto que guardó cada
 * línea (no lo recalcula con la tarifa de hoy) y deja fuera las ventas anuladas.
 */
export function resumenBolsas(
  lineas: readonly { cantidad: number; impuestoBolsas: string; ventaAnulada: boolean }[],
): ResumenBolsas {
  const vigentes = lineas.filter((l) => !l.ventaAnulada);
  return {
    bolsas: vigentes.reduce((suma, l) => suma + l.cantidad, 0),
    impuesto: aTexto(sumar(...vigentes.map((l) => monto(l.impuestoBolsas)))),
  };
}
