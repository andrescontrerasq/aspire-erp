// Reglas de ajustes (docs/modulos/inventario.md, secciones 5 y 6). Funciones puras.
// Quién puede aprobar (y que no sea quien lo creó) lo verifica `autorizar` de acceso.
import type { Existencia, TipoMovimiento } from "./kardex";

export type MotivoAjuste =
  | "inventario_inicial"
  | "conteo"
  | "merma"
  | "dañado"
  | "robo"
  | "diferencia_transferencia"
  | "otro";

/** Los que una persona crea a mano. Los demás los generan las tomas y las transferencias. */
export const MOTIVOS_MANUALES = ["merma", "dañado", "robo", "otro"] as const;
export type MotivoManual = (typeof MOTIVOS_MANUALES)[number];

export type EstadoAjuste = "borrador" | "aprobado" | "rechazado";

/** Línea con la diferencia con signo: negativa sale, positiva entra. */
export interface LineaDiferencia {
  skuId: string;
  diferencia: number;
}

export interface AjusteManual {
  motivo: MotivoManual;
  observacion: string;
  lineas: readonly LineaDiferencia[];
}

/** Valida un ajuste creado a mano. Devuelve las líneas con cada SKU una sola vez. */
export function validarAjusteManual(ajuste: AjusteManual): LineaDiferencia[] {
  void ajuste;
  throw new Error("Sin implementar (entrega A de inventario).");
}

export interface LineaInicial {
  skuId: string;
  cantidad: number;
  /** Sin IGV. `null` = aún sin costo: no se puede aprobar. */
  costoUnitario: string | null;
  costoEstimado: boolean;
}

export type AjusteParaAprobar =
  | {
      estado: EstadoAjuste;
      motivo: MotivoManual | "diferencia_transferencia";
      lineas: readonly LineaDiferencia[];
    }
  | {
      estado: EstadoAjuste;
      motivo: "conteo";
      lineas: readonly { skuId: string; cantidadContada: number }[];
    }
  | { estado: EstadoAjuste; motivo: "inventario_inicial"; lineas: readonly LineaInicial[] };

/** Lo que se guarda en `ajuste_linea` al aprobar. */
export interface LineaAprobada {
  skuId: string;
  cantidadSistema: number;
  cantidadContada: number | null;
  diferencia: number;
}

/**
 * Un movimiento que el servicio aplica con `aplicarMovimiento`. Sin costo en un
 * `ajuste_ingreso`: el servicio lo resuelve con `resolverCostoIngreso`.
 */
export interface MovimientoPlaneado {
  skuId: string;
  tipo: Extract<TipoMovimiento, "inventario_inicial" | "ajuste_ingreso" | "ajuste_salida">;
  cantidad: number;
  costoUnitario?: string;
}

export interface ResultadoAprobacion {
  lineas: LineaAprobada[];
  movimientos: MovimientoPlaneado[];
}

/**
 * Calcula el efecto de aprobar un ajuste con el stock leído en ese momento.
 * `existencias` es del almacén del ajuste, por `skuId`; un SKU ausente no tiene movimientos.
 */
export function calcularAprobacion(
  almacenId: string,
  ajuste: AjusteParaAprobar,
  existencias: ReadonlyMap<string, Existencia>,
): ResultadoAprobacion {
  void almacenId;
  void ajuste;
  void existencias;
  throw new Error("Sin implementar (entrega A de inventario).");
}

export interface CostoIngresado {
  costo: string;
  estimado: boolean;
}

export interface PedidoCostosIniciales {
  lineas: readonly { skuId: string; productoId: string; cantidad: number }[];
  porProducto: ReadonlyMap<string, CostoIngresado>;
  /** Corrección por SKU (por ejemplo, una talla comprada en promoción). Gana sobre el producto. */
  porSku: ReadonlyMap<string, CostoIngresado>;
}

export interface CostosIniciales {
  lineas: LineaInicial[];
  /** SKUs que aún no tienen costo. */
  sinCosto: string[];
}

/** Arma las líneas del inventario inicial con el costo de su producto o de su SKU. */
export function asignarCostosIniciales(pedido: PedidoCostosIniciales): CostosIniciales {
  void pedido;
  throw new Error("Sin implementar (entrega A de inventario).");
}
