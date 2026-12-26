// Definiciones de los reportes de Análisis (docs/modulos/analisis.md, secciones 4 a 6 y 7b;
// ADR 0018: una sola definición, aquí). Funciones puras: las consultas viven aparte.
import {
  aTexto,
  comparar,
  dividir,
  esCero,
  monto,
  multiplicar,
  redondear,
  restar,
  sumar,
  type Monto,
} from "../dinero";

const CERO = monto("0");
const CIEN = monto("100");
const IGV = monto("1.18");
const DIA_MS = 24 * 60 * 60 * 1000;
const DESFASE_LIMA_MS = 5 * 60 * 60 * 1000;

/** Días de calendario de Lima entre dos instantes (el 11 de setiembre al 10 de diciembre = 90). */
export function diasCalendarioLima(desde: Date, hasta: Date): number {
  const dia = (f: Date) => Math.floor((f.getTime() - DESFASE_LIMA_MS) / DIA_MS);
  return dia(hasta) - dia(desde);
}

/** Porcentaje con un decimal; nulo si el total es 0. */
function porcentaje(parte: Monto, total: Monto): string | null {
  if (esCero(total)) return null;
  return aTexto(multiplicar(dividir(parte, total), CIEN), 1);
}

// ---------------------------------------------------------------- Stock parado (sección 4)

export interface SkuEnAlmacen {
  skuId: string;
  almacenId: string;
  existencia: number;
  /** Sin IGV, 6 decimales. */
  costoPromedio: string;
  /** Primer ingreso a este almacén (compra, inventario inicial, transferencia o ajuste). */
  primerIngreso: Date | null;
  /** Última salida por venta en este almacén. Transferencias y ajustes no cuentan. */
  ultimaVenta: Date | null;
}

export interface SkuParado {
  skuId: string;
  almacenId: string;
  existencia: number;
  costoPromedio: string;
  valor: string;
  diasSinVenta: number;
  /** Otros almacenes donde el mismo SKU vendió en los últimos N días (un dato, no una acción). */
  demandaEn: string[];
}

export interface ResultadoStockParado {
  parados: SkuParado[];
  totalParado: string;
  totalInventario: string;
  /** % del inventario a costo que está parado; nulo sin inventario. */
  porcentaje: string | null;
  /** Existencias negativas: no deberían existir (el kardex las impide); no se suman. */
  erroresDeDatos: { skuId: string; almacenId: string; existencia: number }[];
}

const valorDe = (i: SkuEnAlmacen) =>
  redondear(multiplicar(monto(String(i.existencia)), monto(i.costoPromedio)));

export function stockParado(
  items: readonly SkuEnAlmacen[],
  ahora: Date,
  dias: number,
): ResultadoStockParado {
  const conStock = items.filter((i) => i.existencia > 0);
  const vendioHace = (i: SkuEnAlmacen) =>
    i.ultimaVenta === null ? null : diasCalendarioLima(i.ultimaVenta, ahora);

  const parados: SkuParado[] = [];
  for (const i of conStock) {
    if (i.primerIngreso === null) continue;
    const desdeIngreso = diasCalendarioLima(i.primerIngreso, ahora);
    const desdeVenta = vendioHace(i);
    const diasSinVenta = desdeVenta ?? desdeIngreso;
    if (desdeIngreso < dias || diasSinVenta < dias) continue;
    const demandaEn = items
      .filter((o) => o.skuId === i.skuId && o.almacenId !== i.almacenId)
      .filter((o) => {
        const d = vendioHace(o);
        return d !== null && d < dias;
      })
      .map((o) => o.almacenId);
    parados.push({
      skuId: i.skuId,
      almacenId: i.almacenId,
      existencia: i.existencia,
      costoPromedio: i.costoPromedio,
      valor: aTexto(valorDe(i)),
      diasSinVenta,
      demandaEn,
    });
  }

  const totalParado = sumar(...parados.map((p) => monto(p.valor)));
  const totalInventario = sumar(...conStock.map(valorDe));
  return {
    parados,
    totalParado: aTexto(totalParado),
    totalInventario: aTexto(totalInventario),
    porcentaje: porcentaje(totalParado, totalInventario),
    erroresDeDatos: items
      .filter((i) => i.existencia < 0)
      .map((i) => ({ skuId: i.skuId, almacenId: i.almacenId, existencia: i.existencia })),
  };
}

// ---------------------------------------------------------------- Margen real (sección 5)

export interface LineaMargen {
  /** Categoría, marca, producto o tienda: lo que elija el reporte. */
  grupo: string;
  tipo: "producto" | "servicio";
  /**
   * Una línea de nota de crédito resta en su periodo, al costo original de la venta. El ajuste
   * por costeo de importación (importaciones.md, sección 9, IM-32) suma solo costo, en el mes de
   * la liquidación: la parte de la diferencia que no quedó en el stock.
   */
  documento: "venta" | "nota" | "ajuste_importacion";
  cantidad: number;
  /** Con IGV, por unidad. */
  precioLista: string;
  /** Con IGV. */
  total: string;
  /** Sin IGV. */
  base: string;
  /** Con IGV, como lo guarda la línea. */
  descuento: string;
  costo: string;
}

export interface MargenDeGrupo {
  unidades: number;
  ventaNeta: string;
  costo: string;
  margen: string;
  /** Nulo si la venta neta es 0. */
  margenPct: string | null;
  /** Sin IGV (descuento ÷ 1.18). Solo de las ventas. */
  descuento: string;
  /** Descuento con IGV ÷ precio de lista × cantidad. */
  descuentoPct: string | null;
  /** Envío (línea de servicio): fuera del margen de productos (A5). */
  ingresoEnvio: string;
  /** Líneas de producto con costo 0: fuera del margen, aparte (costo no confiable). */
  sinCosto: { unidades: number; ventaNeta: string };
  /** «Ajuste por costeo de importación»: ya incluido en `costo` (IM-32). */
  ajusteImportacion: string;
}

interface Acumulado {
  unidades: number;
  venta: Monto;
  costo: Monto;
  descuento: Monto;
  descuentoSinIgv: Monto;
  lista: Monto;
  envio: Monto;
  sinCostoUnidades: number;
  sinCostoVenta: Monto;
  ajusteImportacion: Monto;
}

/**
 * Tipo de la línea para el margen. El servicio de una venta que regulariza un adelanto (el
 * sublimado de personalización) lleva su costo y es parte del margen real, no un envío
 * (personalizacion.md, 8.3 y PZ-18): cuenta como producto.
 */
export function tipoParaMargen(
  tipo: "producto" | "servicio",
  regularizaAnticipo: boolean,
): "producto" | "servicio" {
  return tipo === "servicio" && regularizaAnticipo ? "producto" : tipo;
}

export function margenPorGrupo(lineas: readonly LineaMargen[]): Map<string, MargenDeGrupo> {
  const acumulados = new Map<string, Acumulado>();
  for (const l of lineas) {
    const a = acumulados.get(l.grupo) ?? {
      unidades: 0,
      venta: CERO,
      costo: CERO,
      descuento: CERO,
      descuentoSinIgv: CERO,
      lista: CERO,
      envio: CERO,
      sinCostoUnidades: 0,
      sinCostoVenta: CERO,
      ajusteImportacion: CERO,
    };
    if (l.documento === "ajuste_importacion") {
      const ajuste = monto(l.costo);
      a.costo = sumar(a.costo, ajuste);
      a.ajusteImportacion = sumar(a.ajusteImportacion, ajuste);
      acumulados.set(l.grupo, a);
      continue;
    }
    const signo = l.documento === "nota" ? -1 : 1;
    const conSigno = (m: Monto) => (signo === 1 ? m : m.negated());
    const base = conSigno(monto(l.base));
    if (l.tipo === "servicio") {
      a.envio = sumar(a.envio, base);
    } else if (esCero(monto(l.costo))) {
      a.sinCostoUnidades += signo * l.cantidad;
      a.sinCostoVenta = sumar(a.sinCostoVenta, base);
    } else {
      a.unidades += signo * l.cantidad;
      a.venta = sumar(a.venta, base);
      a.costo = sumar(a.costo, conSigno(monto(l.costo)));
      if (l.documento === "venta") {
        const descuento = monto(l.descuento);
        a.descuento = sumar(a.descuento, descuento);
        a.descuentoSinIgv = sumar(a.descuentoSinIgv, redondear(dividir(descuento, IGV)));
        a.lista = sumar(a.lista, multiplicar(monto(l.precioLista), monto(String(l.cantidad))));
      }
    }
    acumulados.set(l.grupo, a);
  }

  const resultado = new Map<string, MargenDeGrupo>();
  for (const [grupo, a] of acumulados) {
    const margen = restar(a.venta, a.costo);
    resultado.set(grupo, {
      unidades: a.unidades,
      ventaNeta: aTexto(a.venta),
      costo: aTexto(a.costo),
      margen: aTexto(margen),
      margenPct: porcentaje(margen, a.venta),
      descuento: aTexto(a.descuentoSinIgv),
      descuentoPct: porcentaje(a.descuento, a.lista),
      ingresoEnvio: aTexto(a.envio),
      sinCosto: { unidades: a.sinCostoUnidades, ventaNeta: aTexto(a.sinCostoVenta) },
      ajusteImportacion: aTexto(a.ajusteImportacion),
    });
  }
  return resultado;
}

// ---------------------------------------------------------------- Curva de tallas (sección 6)

export const MINIMO_UNIDADES_CURVA = 10;
const VENTA_LENTA_PCT = monto("5");
const STOCK_ALTO_PCT = monto("15");

export interface TallaParaCurva {
  talla: string;
  /** Netas de devoluciones del periodo. */
  vendidas: number;
  existencia: number;
  costoPromedio: string;
}

export interface TallaEnCurva {
  talla: string;
  pctVenta: string;
  /** Nulo si el producto no tiene stock. */
  pctStock: string | null;
  /** % de stock − % de venta. Positivo: sobra; negativo: falta. */
  desajuste: string | null;
  agotadaConDemanda: boolean;
}

export interface Curva {
  estado: "ok" | "pocos_datos" | "talla_unica";
  tallas: TallaEnCurva[];
  /** A costo: tallas con venta < 5 % del producto y stock > 15 %. */
  dineroEnTallasLentas: string;
}

/** Curva de un producto, con las tallas que realmente tiene y en su orden. */
export function curvaTallas(tallas: readonly TallaParaCurva[]): Curva {
  const vacia = (estado: Curva["estado"]): Curva => ({
    estado,
    tallas: [],
    dineroEnTallasLentas: "0.00",
  });
  if (tallas.length < 2) return vacia("talla_unica");
  const vendidas = tallas.reduce((s, t) => s + Math.max(t.vendidas, 0), 0);
  if (vendidas < MINIMO_UNIDADES_CURVA) return vacia("pocos_datos");
  const stock = tallas.reduce((s, t) => s + Math.max(t.existencia, 0), 0);

  let lento = CERO;
  const filas = tallas.map((t) => {
    const pv = dividir(
      multiplicar(monto(String(Math.max(t.vendidas, 0))), CIEN),
      monto(String(vendidas)),
    );
    const ps =
      stock === 0
        ? null
        : dividir(
            multiplicar(monto(String(Math.max(t.existencia, 0))), CIEN),
            monto(String(stock)),
          );
    if (ps !== null && comparar(pv, VENTA_LENTA_PCT) < 0 && comparar(ps, STOCK_ALTO_PCT) > 0) {
      lento = sumar(lento, multiplicar(monto(String(t.existencia)), monto(t.costoPromedio)));
    }
    return {
      talla: t.talla,
      pctVenta: aTexto(pv, 1),
      pctStock: ps === null ? null : aTexto(ps, 1),
      desajuste: ps === null ? null : aTexto(restar(ps, pv), 1),
      agotadaConDemanda: t.existencia <= 0 && t.vendidas > 0,
    };
  });
  return { estado: "ok", tallas: filas, dineroEnTallasLentas: aTexto(redondear(lento)) };
}
