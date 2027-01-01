// Devolución con nota de crédito (docs/modulos/pos.md, sección 9). Función pura.
import { diaEnLima } from "../acceso";
import {
  aTexto,
  dividir,
  monto,
  multiplicar,
  redondearHaciaAbajo,
  restar,
  sumar,
  type Monto,
} from "../dinero";
import { ErrorDeNegocio } from "../errores";
import type { MotivoDescuentoLinea } from "./motivos-descuento";
import { desglosarTotal, validarCantidadVenta, type AfectacionIgvVenta } from "./montos";

/** Días para cambiar o devolver, desde la venta; y días que vale el saldo, desde la devolución. */
export const PLAZO_DEVOLUCION_DIAS = 15;
export const VIGENCIA_SALDO_DIAS = 15;

const DIA_MS = 24 * 60 * 60 * 1000;

/** `falla` es la garantía legal: no aplican las exclusiones y es el único con reembolso. */
export type MotivoDevolucion = "cambio" | "falla" | "cancelacion" | "recojo_vencido" | "anticipo";

/** Catálogo SUNAT 09: `06` devolución total; `07` devolución por ítem. */
export type MotivoNotaCredito = "01" | "06" | "07";

export interface MontosDevueltos {
  cantidad: number;
  total: string;
  baseImponible: string;
  igv: string;
}

export interface LineaVendida {
  ventaLineaId: string;
  cantidad: number;
  total: string;
  baseImponible: string;
  igv: string;
  afectacionIgv: AfectacionIgvVenta;
  /** Costo promedio que se copió al vender (6 decimales). */
  costoUnitario: string;
  /** `producto.admite_cambio`. */
  admiteCambio: boolean;
  descuentoMotivo: MotivoDescuentoLinea | null;
  /** Lo devuelto antes de esta línea, en devoluciones anteriores. */
  devuelto: MontosDevueltos;
  /** Bolsa plástica: no se devuelve (bolsas.md, regla 7). */
  esBolsa: boolean;
}

export interface LineaDevuelta {
  ventaLineaId: string;
  cantidad: number;
  total: string;
  baseImponible: string;
  igv: string;
  /** Lo que reingresa al kardex: el costo de la venta, no el promedio de hoy. */
  costoUnitario: string;
}

export interface DevolucionCalculada {
  tipo: "parcial" | "total";
  motivoNota: MotivoNotaCredito;
  lineas: LineaDevuelta[];
  total: string;
  baseImponible: string;
  igv: string;
  /** El saldo vale mientras `ahora < saldoVenceEn` (inicio de un día en Lima). */
  saldoVenceEn: Date;
}

// Días de calendario en Lima como `YYYY-MM-DD`. Perú no cambia de hora: siempre UTC−5.
function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(hasta) - Date.parse(desde)) / DIA_MS);
}

function sumarDias(dia: string, dias: number): string {
  return new Date(Date.parse(dia) + dias * DIA_MS).toISOString().slice(0, 10);
}

function inicioDelDiaEnLima(dia: string): Date {
  return new Date(`${dia}T00:00:00-05:00`);
}

/**
 * Montos de lo que se devuelve de una línea. La devolución que completa la línea lleva el
 * resto (así todas suman lo vendido); una parcial lleva la parte proporcional del total
 * bajada a múltiplo de S/ 0.10, para que el saldo se pueda completar con monedas. Su base e IGV
 * son los de todo lo devuelto hasta ahora menos lo ya devuelto: si se calcularan por separado, el
 * redondeo se acumularía en la última, que podría salir con IGV negativo.
 */
function montosDevueltos(linea: LineaVendida, cantidad: number) {
  const pendiente = linea.cantidad - linea.devuelto.cantidad;
  if (cantidad === pendiente) {
    return {
      total: restar(monto(linea.total), monto(linea.devuelto.total)),
      base: restar(monto(linea.baseImponible), monto(linea.devuelto.baseImponible)),
      igv: restar(monto(linea.igv), monto(linea.devuelto.igv)),
    };
  }
  const proporcional = dividir(
    multiplicar(monto(linea.total), monto(String(cantidad))),
    monto(String(linea.cantidad)),
  );
  const total = redondearHaciaAbajo(proporcional, 1);
  if (aTexto(total) === "0.00") {
    throw new ErrorDeNegocio(
      "DEVOLUCION_BAJO_MINIMO",
      "Esa devolución vale menos de S/ 0.10: devuelve más unidades o toda la línea.",
    );
  }
  const acumulado = desglosarTotal(sumar(monto(linea.devuelto.total), total), linea.afectacionIgv);
  return {
    total,
    base: restar(acumulado.base, monto(linea.devuelto.baseImponible)),
    igv: restar(acumulado.igv, monto(linea.devuelto.igv)),
  };
}

/**
 * Verifica y calcula una devolución.
 * - Cantidad por línea: entero mayor que cero, hasta lo vendido menos lo ya devuelto.
 * - Plazo: hasta el día 15 (calendario de Lima) desde la venta.
 * - Motivo `cambio`: exige condiciones confirmadas y que el producto admita cambio.
 * - Montos de una devolución parcial de la línea: la parte proporcional del total, bajada a
 *   múltiplo de S/ 0.10; la devolución que completa la línea lleva el resto. Base e IGV, sobre lo
 *   devuelto en total menos lo ya devuelto.
 * - Saldo: vence a los 15 días de la devolución; si alguna línea se vendió en liquidación (y el
 *   motivo no es falla), vence al terminar el mismo día.
 * - `total` y motivo SUNAT `06` solo si devuelve toda la venta de una vez.
 * Lanza `ErrorDeNegocio`: `SIN_LINEAS`, `LINEA_INVALIDA`, `CANTIDAD_INVALIDA`,
 * `CANTIDAD_EXCEDE`, `DEVOLUCION_BAJO_MINIMO` (una parcial que vale menos de S/ 0.10), `PLAZO_VENCIDO`, `PRODUCTO_SIN_CAMBIO`, `CONDICIONES_NO_CONFIRMADAS`,
 * `BOLSA_SIN_DEVOLUCION`.
 */
export function calcularDevolucion(datos: {
  fechaVenta: Date;
  lineasVendidas: readonly LineaVendida[];
  pedido: readonly { ventaLineaId: string; cantidad: number }[];
  motivo: MotivoDevolucion;
  condicionesConfirmadas: boolean;
  ahora: Date;
  /**
   * La nota de crédito de un caso de garantía (garantias.md 6.1): el caso reemplaza los 15 días
   * por el plazo de la garantía, que se validó al abrirlo (o por excepción del admin, GS-P10).
   */
  porGarantia?: boolean;
}): DevolucionCalculada {
  if (datos.pedido.length === 0) {
    throw new ErrorDeNegocio("SIN_LINEAS", "Marca lo que el cliente devuelve.");
  }
  if (datos.porGarantia && datos.motivo !== "falla") {
    throw new ErrorDeNegocio("MOTIVO_INVALIDO", "Una garantía se devuelve por falla.");
  }
  const hoy = diaEnLima(datos.ahora);
  if (!datos.porGarantia && diasEntre(diaEnLima(datos.fechaVenta), hoy) > PLAZO_DEVOLUCION_DIAS) {
    throw new ErrorDeNegocio(
      "PLAZO_VENCIDO",
      `Pasaron más de ${String(PLAZO_DEVOLUCION_DIAS)} días desde la venta: ya no se puede devolver.`,
    );
  }
  const esCambio = datos.motivo === "cambio";
  if (esCambio && !datos.condicionesConfirmadas) {
    throw new ErrorDeNegocio(
      "CONDICIONES_NO_CONFIRMADAS",
      "Confirma que la prenda está sin uso, con etiquetas, en su empaque y con su comprobante.",
    );
  }

  const vistas = new Set<string>();
  let enLiquidacion = false;
  const lineas = datos.pedido.map((pedida) => {
    const linea = datos.lineasVendidas.find((l) => l.ventaLineaId === pedida.ventaLineaId);
    if (!linea || vistas.has(pedida.ventaLineaId)) {
      throw new ErrorDeNegocio("LINEA_INVALIDA", "Una de las líneas no es de esta venta.");
    }
    vistas.add(pedida.ventaLineaId);
    if (linea.esBolsa) {
      throw new ErrorDeNegocio("BOLSA_SIN_DEVOLUCION", "Las bolsas no se devuelven.");
    }
    validarCantidadVenta(pedida.cantidad);
    const pendiente = linea.cantidad - linea.devuelto.cantidad;
    if (pedida.cantidad > pendiente) {
      throw new ErrorDeNegocio(
        "CANTIDAD_EXCEDE",
        `Se pueden devolver hasta ${String(pendiente)} de esa línea (se vendieron ${String(linea.cantidad)}).`,
      );
    }
    if (esCambio && !linea.admiteCambio) {
      throw new ErrorDeNegocio(
        "PRODUCTO_SIN_CAMBIO",
        "Este producto no tiene cambio, salvo por falla.",
      );
    }
    if (linea.descuentoMotivo === "liquidacion") enLiquidacion = true;
    const montos = montosDevueltos(linea, pedida.cantidad);
    return {
      ventaLineaId: linea.ventaLineaId,
      cantidad: pedida.cantidad,
      montos,
      costoUnitario: aTexto(monto(linea.costoUnitario), 6),
    };
  });

  const todaLaVenta = datos.lineasVendidas.every(
    (l) =>
      l.devuelto.cantidad === 0 &&
      datos.pedido.some((p) => p.ventaLineaId === l.ventaLineaId && p.cantidad === l.cantidad),
  );
  const suma = (campo: "total" | "base" | "igv"): Monto =>
    sumar(...lineas.map((l) => l.montos[campo]));
  const diasSaldo = enLiquidacion && esCambio ? 0 : VIGENCIA_SALDO_DIAS;

  return {
    tipo: todaLaVenta ? "total" : "parcial",
    motivoNota: todaLaVenta ? "06" : "07",
    lineas: lineas.map((l) => ({
      ventaLineaId: l.ventaLineaId,
      cantidad: l.cantidad,
      total: aTexto(l.montos.total),
      baseImponible: aTexto(l.montos.base),
      igv: aTexto(l.montos.igv),
      costoUnitario: l.costoUnitario,
    })),
    total: aTexto(suma("total")),
    baseImponible: aTexto(suma("base")),
    igv: aTexto(suma("igv")),
    saldoVenceEn: inicioDelDiaEnLima(sumarDias(hoy, diasSaldo + 1)),
  };
}
