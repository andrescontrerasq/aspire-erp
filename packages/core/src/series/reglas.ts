// Número de serie (docs/modulos/garantias.md, sección 4; aprobada 2026-12-19): normalización,
// unicidad por producto, tantas series como unidades mueve el kardex, estados, cuadre con la
// existencia, tomas y activación con stock (GS-P4). Funciones puras, sin base: la persistencia,
// los candados y el kardex van en la 10.5c. La serie no crea saldos (regla de oro 3).
import { ErrorDeNegocio } from "../errores";

export type EstadoSerie =
  "en_stock" | "en_transito" | "vendida" | "en_garantia" | "baja" | "devuelta_proveedor";

export type OrigenSerie = "inicial" | "compra" | "ajuste" | "reposicion_proveedor";

/** Lo que le pasa a una unidad con serie; cada evento acompaña a un movimiento de kardex. */
export type EventoSerie =
  | "ingreso"
  | "envio_transferencia"
  | "recepcion_transferencia"
  | "venta"
  | "devolucion"
  | "anulacion"
  | "ajuste_salida"
  | "ingreso_garantia"
  | "salida_garantia_proveedor";

export interface UbicacionSerie {
  estado: EstadoSerie;
  /** Nulo si no está en un almacén (vendida, baja, devuelta al proveedor). */
  almacenId: string | null;
}

export const SERIE_MIN = 4;
export const SERIE_MAX = 40;
const SERIE_VALIDA = /^[A-Z0-9/-]+$/;

/**
 * Sección 4.1: se quitan espacios y guiones de los bordes y se pasa a mayúsculas. Entre 4 y 40
 * caracteres, solo letras, números, guion y barra; si no, `SERIE_INVALIDA`.
 */
export function normalizarSerie(texto: string): string {
  const serie = texto.replace(/^[\s-]+|[\s-]+$/g, "").toUpperCase();
  if (serie.length < SERIE_MIN || serie.length > SERIE_MAX || !SERIE_VALIDA.test(serie)) {
    throw new ErrorDeNegocio(
      "SERIE_INVALIDA",
      `La serie «${texto.trim()}» no es válida: de ${String(SERIE_MIN)} a ${String(SERIE_MAX)} caracteres, solo letras, números, guion y barra.`,
    );
  }
  return serie;
}

function normalizarSinRepetir(series: readonly string[]): string[] {
  const vistas = new Set<string>();
  return series.map((s) => {
    const serie = normalizarSerie(s);
    if (vistas.has(serie)) {
      throw new ErrorDeNegocio("SERIE_DUPLICADA", `La serie ${serie} se escaneó dos veces.`);
    }
    vistas.add(serie);
    return serie;
  });
}

/**
 * Sección 4.2: un movimiento de kardex de un SKU con serie lleva tantas series como unidades
 * mueve (`SERIES_INCOMPLETAS`), sin repetir (`SERIE_DUPLICADA`). Devuelve las series normalizadas.
 */
export function validarSeriesDeMovimiento(cantidad: number, series: readonly string[]): string[] {
  if (series.length !== cantidad) {
    throw new ErrorDeNegocio(
      "SERIES_INCOMPLETAS",
      `Se mueven ${String(cantidad)} unidades y se escanearon ${String(series.length)} series.`,
    );
  }
  return normalizarSinRepetir(series);
}

/**
 * Sección 4.3 (recepción y ajuste de ingreso): series nuevas de un producto. La serie es única por
 * producto (GS-P3): otra marca o modelo puede tener la misma numeración.
 */
export function validarSeriesNuevas(
  productoId: string,
  series: readonly string[],
  existentes: readonly { productoId: string; serie: string }[],
): string[] {
  const delProducto = new Set(
    existentes.filter((e) => e.productoId === productoId).map((e) => e.serie),
  );
  const nuevas = normalizarSinRepetir(series);
  for (const serie of nuevas) {
    if (delProducto.has(serie)) {
      throw new ErrorDeNegocio(
        "SERIE_DUPLICADA",
        `La serie ${serie} ya está registrada para este producto.`,
      );
    }
  }
  return nuevas;
}

/**
 * Sección 4.3 (venta, ajuste de salida, envío de transferencia, despacho): cada serie debe estar
 * `en_stock` en el almacén de la salida; si no, `SERIE_NO_DISPONIBLE`.
 */
export function validarSeriesDeSalida(
  almacenId: string,
  cantidad: number,
  series: readonly string[],
  ubicaciones: ReadonlyMap<string, UbicacionSerie>,
): string[] {
  const normalizadas = validarSeriesDeMovimiento(cantidad, series);
  for (const serie of normalizadas) {
    const u = ubicaciones.get(serie);
    if (u?.estado !== "en_stock" || u.almacenId !== almacenId) {
      throw new ErrorDeNegocio(
        "SERIE_NO_DISPONIBLE",
        `La serie ${serie} no está disponible en este almacén.`,
      );
    }
  }
  return normalizadas;
}

const TRANSICIONES: Record<EventoSerie, Partial<Record<EstadoSerie | "nueva", EstadoSerie>>> = {
  ingreso: { nueva: "en_stock" },
  envio_transferencia: { en_stock: "en_transito" },
  recepcion_transferencia: { en_transito: "en_stock" },
  venta: { en_stock: "vendida" },
  devolucion: { vendida: "en_stock" },
  anulacion: { vendida: "en_stock" },
  ajuste_salida: { en_stock: "baja", en_garantia: "baja" },
  ingreso_garantia: { vendida: "en_garantia" },
  salida_garantia_proveedor: { en_garantia: "devuelta_proveedor" },
};

/**
 * Sección 4.2: el estado que deja un evento. Lo usa solo la función de kardex. Una serie que ya
 * existe no vuelve a ingresar (`SERIE_DUPLICADA`); cualquier otra transición imposible es
 * `SERIE_NO_DISPONIBLE`.
 */
export function siguienteEstadoSerie(actual: EstadoSerie | null, evento: EventoSerie): EstadoSerie {
  const siguiente = TRANSICIONES[evento][actual ?? "nueva"];
  if (siguiente) return siguiente;
  if (evento === "ingreso") {
    throw new ErrorDeNegocio("SERIE_DUPLICADA", "La serie ya está registrada para este producto.");
  }
  throw new ErrorDeNegocio(
    "SERIE_NO_DISPONIBLE",
    actual === null
      ? "La serie no está registrada."
      : `La serie está ${actual.replace("_", " ")}: no se puede mover así.`,
  );
}

/**
 * Sección 4.3 (recepción ciega): las que llegan y venían entran; las que venían y no llegaron
 * siguen `en_transito` (van al ajuste `diferencia_transferencia`); las que no venían no entran.
 */
export function recibirSeriesDeTransferencia(
  enviadas: readonly string[],
  recibidas: readonly string[],
): { reciben: string[]; faltantes: string[]; sobrantes: string[] } {
  const llegaron = new Set(recibidas.map(normalizarSerie));
  const venian = new Set(enviadas);
  return {
    reciben: enviadas.filter((s) => llegaron.has(s)),
    faltantes: enviadas.filter((s) => !llegaron.has(s)),
    sobrantes: [...llegaron].filter((s) => !venian.has(s)),
  };
}

/** Sección 4.3 (devolución en caja): solo vuelven series de esa venta (`SERIE_NO_ES_DE_LA_VENTA`). */
export function validarSeriesDeDevolucion(
  cantidad: number,
  devueltas: readonly string[],
  seriesDeLaVenta: readonly string[],
): string[] {
  const normalizadas = validarSeriesDeMovimiento(cantidad, devueltas);
  const deLaVenta = new Set(seriesDeLaVenta);
  for (const serie of normalizadas) {
    if (!deLaVenta.has(serie)) {
      throw new ErrorDeNegocio(
        "SERIE_NO_ES_DE_LA_VENTA",
        `La serie ${serie} no se vendió en esta venta.`,
      );
    }
  }
  return normalizadas;
}

/**
 * Sección 4.2: por almacén y SKU con serie, `series en_stock = existencia + unidades de chat o web
 * que salieron de ese almacén sin serie asignada`. `diferencia` > 0: sobran series.
 */
export function cuadreDeSeries(d: {
  seriesEnStock: number;
  existencia: number;
  porAsignar: number;
}): { cuadra: boolean; diferencia: number } {
  const diferencia = d.seriesEnStock - (d.existencia + d.porAsignar);
  return { cuadra: diferencia === 0, diferencia };
}

/** Sección 4.4: un pedido no pasa a `despachado` sin todas sus series (`SERIES_INCOMPLETAS`). */
export function validarDespacho(
  lineas: readonly { controlaSerie: boolean; cantidad: number; series: readonly string[] }[],
): void {
  for (const l of lineas) {
    if (l.controlaSerie) validarSeriesDeMovimiento(l.cantidad, l.series);
  }
}

export interface ResultadoTomaSeries {
  /** `en_stock` en el almacén y no aparecieron: el ajuste `conteo` las saca (`baja`). */
  faltantes: string[];
  /** Aparecieron y no existen: el ajuste las crea. */
  sobrantes: string[];
  /** Figuran en otro almacén o en tránsito: no se ajustan y bloquean la aprobación. */
  enOtroLugar: string[];
  /** Figuran vendidas: no se ajustan; se revisa la venta. */
  vendidas: string[];
  /** Lo que queda en el almacén tras el ajuste. */
  cantidadFinal: number;
}

/**
 * Sección 4.5: compara series, no solo cantidades. `ubicaciones` trae las series del producto que
 * están en el almacén y las escaneadas que ya existen. En otro estado sin almacén (baja, devuelta
 * al proveedor, en garantía) se tratan como en otro lugar: no se ajustan sin revisarlas.
 */
export function compararToma(d: {
  almacenId: string;
  escaneadas: readonly string[];
  ubicaciones: ReadonlyMap<string, UbicacionSerie>;
}): ResultadoTomaSeries {
  const escaneadas = [...new Set(d.escaneadas.map(normalizarSerie))];
  const vistas = new Set(escaneadas);
  const r: ResultadoTomaSeries = {
    faltantes: [],
    sobrantes: [],
    enOtroLugar: [],
    vendidas: [],
    cantidadFinal: 0,
  };
  for (const [serie, u] of d.ubicaciones) {
    if (u.estado === "en_stock" && u.almacenId === d.almacenId && !vistas.has(serie)) {
      r.faltantes.push(serie);
    }
  }
  for (const serie of escaneadas) {
    const u = d.ubicaciones.get(serie);
    if (!u) r.sobrantes.push(serie);
    else if (u.estado === "vendida") r.vendidas.push(serie);
    else if (u.estado !== "en_stock" || u.almacenId !== d.almacenId) r.enOtroLugar.push(serie);
    else r.cantidadFinal += 1;
  }
  r.cantidadFinal += r.sobrantes.length;
  return r;
}

/** Sección 4.5: el ajuste no se aprueba con series en otro lugar sin resolver. */
export function validarAprobacionToma(r: ResultadoTomaSeries): void {
  if (r.enOtroLugar.length > 0) {
    throw new ErrorDeNegocio(
      "SERIE_EN_OTRO_ALMACEN",
      `Series que figuran en otro lugar: ${r.enOtroLugar.join(", ")}. Resuélvelas antes de aprobar.`,
    );
  }
}

export interface SerieInicial {
  almacenId: string;
  serie: string;
  estado: "en_stock";
  origen: "inicial";
}

/**
 * Sección 4.6 (GS-P4): activar la serie en un producto con stock. Sin tránsito ni pedidos pagados
 * sin despachar (`PRODUCTO_EN_MOVIMIENTO`); cada almacén con tantas series como su existencia
 * (`SERIES_NO_CUADRAN`). Devuelve las series a crear; no mueve el kardex.
 */
export function validarActivacionSerie(d: {
  existencias: readonly { almacenId: string; cantidad: number }[];
  seriesPorAlmacen: readonly { almacenId: string; series: readonly string[] }[];
  unidadesEnTransito: number;
  pedidosSinDespachar: number;
}): SerieInicial[] {
  if (d.unidadesEnTransito > 0 || d.pedidosSinDespachar > 0) {
    throw new ErrorDeNegocio(
      "PRODUCTO_EN_MOVIMIENTO",
      "Hay unidades en tránsito o pedidos pagados sin despachar: termínalos antes de activar la serie.",
    );
  }
  const existencia = new Map<string, number>();
  for (const e of d.existencias) {
    existencia.set(e.almacenId, (existencia.get(e.almacenId) ?? 0) + e.cantidad);
  }
  const escaneadas = new Map<string, readonly string[]>();
  for (const s of d.seriesPorAlmacen) {
    escaneadas.set(s.almacenId, [...(escaneadas.get(s.almacenId) ?? []), ...s.series]);
  }
  for (const almacenId of new Set([...existencia.keys(), ...escaneadas.keys()])) {
    const tiene = existencia.get(almacenId) ?? 0;
    const series = escaneadas.get(almacenId)?.length ?? 0;
    if (tiene !== series) {
      throw new ErrorDeNegocio(
        "SERIES_NO_CUADRAN",
        `Un almacén tiene ${String(tiene)} unidades y se escanearon ${String(series)} series. Haz primero una toma y su ajuste.`,
      );
    }
  }
  normalizarSinRepetir([...escaneadas.values()].flat());
  return [...escaneadas].flatMap(([almacenId, series]) =>
    series.map((s): SerieInicial => ({
      almacenId,
      serie: normalizarSerie(s),
      estado: "en_stock",
      origen: "inicial",
    })),
  );
}

/**
 * Sección 4.6: desactivar la serie (solo el admin, con motivo) exige el producto sin stock, ni en
 * tránsito, y sin casos de garantía abiertos.
 */
export function validarDesactivacionSerie(d: {
  unidadesEnStock: number;
  unidadesEnTransito: number;
  casosAbiertos: number;
  motivo: string;
}): void {
  if (d.unidadesEnStock > 0 || d.unidadesEnTransito > 0) {
    throw new ErrorDeNegocio(
      "PRODUCTO_CON_STOCK",
      "El producto tiene stock: no se puede dejar de controlar su serie.",
    );
  }
  if (d.casosAbiertos > 0) {
    throw new ErrorDeNegocio(
      "GARANTIAS_ABIERTAS",
      "El producto tiene casos de garantía abiertos: ciérralos antes de desactivar la serie.",
    );
  }
  if (d.motivo.trim() === "") {
    throw new ErrorDeNegocio("MOTIVO_REQUERIDO", "Indica el motivo para desactivar la serie.");
  }
}
