// Reglas de las tomas de inventario con conteo ciego (docs/modulos/inventario.md, sección 7).
// Funciones puras.

export type TipoToma = "inicial" | "completa" | "ciclica";

/** Solo en la toma cíclica. Entra un SKU de cualquiera de las categorías o de las marcas. */
export interface AlcanceToma {
  categoriaIds: readonly string[];
  marcaIds: readonly string[];
}

export interface PedidoAperturaToma {
  tipo: TipoToma;
  alcance: AlcanceToma | null;
  zonas: readonly string[];
  /** Si el almacén ya tiene una toma abierta. */
  hayTomaAbierta: boolean;
}

export const MAX_LARGO_ZONA = 40;
/** Tope de una cantidad escrita a mano: atrapa un código escaneado en el campo de cantidad. */
export const MAX_CANTIDAD_LECTURA = 999;

/** Valida la apertura. Devuelve los nombres de zona limpios (sin espacios de más). */
export function validarAperturaToma(pedido: PedidoAperturaToma): string[] {
  void pedido;
  throw new Error("Sin implementar (entrega A de inventario).");
}

export interface SkuEnToma {
  id: string;
  /** Su categoría y la categoría padre. */
  categoriaIds: readonly string[];
  marcaId: string | null;
}

export function estaEnAlcance(sku: SkuEnToma, alcance: AlcanceToma | null): boolean {
  void sku;
  void alcance;
  throw new Error("Sin implementar (entrega A de inventario).");
}

export type Ronda = "conteo" | "recuento";

export interface PedidoLectura {
  /** El SKU del código escaneado; `null` si el código no existe. */
  sku: SkuEnToma | null;
  cantidad: number;
  alcance: AlcanceToma | null;
  ronda: Ronda;
  /** En el recuento, solo se leen estos SKUs. */
  skusEnRecuento: ReadonlySet<string>;
}

/** Valida una lectura antes de guardarla. No se suma si no pasa. */
export function validarLectura(pedido: PedidoLectura): void {
  void pedido;
  throw new Error("Sin implementar (entrega A de inventario).");
}

export interface Lectura {
  skuId: string;
  cantidad: number;
}

export interface ResultadoConteo {
  skuId: string;
  sistema: number;
  conteo: number;
  /** Tuvo movimientos durante la toma. */
  movido: boolean;
  requiereRecuento: boolean;
}

export interface PedidoCierreConteo {
  tipo: TipoToma;
  zonas: readonly { nombre: string; estado: "pendiente" | "contada" }[];
  /** Stock del sistema de los SKUs del alcance con saldo, por `skuId`. */
  sistema: ReadonlyMap<string, number>;
  /** Lecturas de la ronda de conteo, de todas las zonas. */
  lecturas: readonly Lectura[];
  /** SKUs del alcance que tuvieron movimientos desde que se abrió la toma. */
  movidos: ReadonlySet<string>;
}

/** Compara lo contado con el sistema. Ordenado por `skuId`. */
export function cerrarConteo(pedido: PedidoCierreConteo): ResultadoConteo[] {
  void pedido;
  throw new Error("Sin implementar (entrega A de inventario).");
}

export interface ResultadoFinal extends ResultadoConteo {
  recuento: number | null;
  final: number;
}

export interface PedidoCierreToma {
  tipo: TipoToma;
  resultados: readonly ResultadoConteo[];
  lecturasRecuento: readonly Lectura[];
  recuentoTerminado: boolean;
}

export interface CierreToma {
  resultados: ResultadoFinal[];
  /** Líneas del ajuste `conteo` (completa y cíclica). Vacío: no hace falta ajuste. */
  lineasConteo: { skuId: string; cantidadContada: number }[];
  /** Líneas del ajuste `inventario_inicial` (toma inicial), aún sin costo. */
  lineasInicial: { skuId: string; cantidad: number }[];
}

/** Cierra la toma: manda el recuento y arma las líneas del ajuste. */
export function cerrarToma(pedido: PedidoCierreToma): CierreToma {
  void pedido;
  throw new Error("Sin implementar (entrega A de inventario).");
}
