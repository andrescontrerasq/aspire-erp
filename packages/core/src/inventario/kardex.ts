// Kardex y costo promedio ponderado (docs/modulos/inventario.md, sección 4). Funciones puras.
// El servicio (entrega B) lee y bloquea `existencia`, llama a estas funciones y guarda el resultado.

export type TipoIngreso =
  | "inventario_inicial"
  | "ingreso_compra"
  | "ingreso_devolucion"
  | "ingreso_transferencia"
  | "ajuste_ingreso";

export type TipoSalida = "salida_venta" | "salida_transferencia" | "ajuste_salida";

export type TipoMovimiento = TipoIngreso | TipoSalida;

/** Saldo de un SKU en un almacén (la fila de `existencia`, o cero si aún no existe). */
export interface Existencia {
  almacenId: string;
  skuId: string;
  cantidad: number;
  /** Sin IGV, con 6 decimales. `null` = nunca tuvo costo en este almacén. */
  costoPromedio: string | null;
}

/** Lo que se pide mover. La cantidad siempre es positiva: el tipo dice si entra o sale. */
export type MovimientoPedido =
  | { tipo: TipoIngreso; cantidad: number; /** Sin IGV. */ costoUnitario: string }
  | { tipo: TipoSalida; cantidad: number };

/** El movimiento listo para guardar en `movimiento_kardex`. */
export interface MovimientoAplicado {
  tipo: TipoMovimiento;
  /** Con signo: positiva entra, negativa sale. */
  cantidad: number;
  /** 6 decimales. En una salida, el promedio vigente. */
  costoUnitario: string;
  /** 2 decimales, con el mismo signo que la cantidad. */
  costoTotal: string;
  saldoCantidad: number;
  saldoCostoPromedio: string;
}

export interface ResultadoMovimiento {
  movimiento: MovimientoAplicado;
  existencia: Existencia;
}

/** Existencia de un SKU que aún no tiene movimientos en el almacén. */
export function existenciaVacia(almacenId: string, skuId: string): Existencia {
  return { almacenId, skuId, cantidad: 0, costoPromedio: null };
}

/** Aplica un movimiento a la existencia: nuevo saldo y nuevo costo promedio. */
export function aplicarMovimiento(
  existencia: Existencia,
  pedido: MovimientoPedido,
): ResultadoMovimiento {
  void existencia;
  void pedido;
  throw new Error("Sin implementar (entrega A de inventario).");
}

export interface CostosDeReferencia {
  /** Costo del documento (compra, inventario inicial). */
  costoDocumento: string | null;
  promedioAlmacen: string | null;
  /** Promedio del SKU en otro almacén (el servicio elige el del último movimiento). */
  promedioOtroAlmacen: string | null;
}

/** Costo de un ingreso: el del documento, el promedio del almacén o el de otro almacén. */
export function resolverCostoIngreso(costos: CostosDeReferencia): string {
  void costos;
  throw new Error("Sin implementar (entrega A de inventario).");
}

/** Orden en que se bloquean las filas de `existencia`: sin repetidos y por `sku_id`. */
export function ordenDeBloqueo(skuIds: readonly string[]): string[] {
  void skuIds;
  throw new Error("Sin implementar (entrega A de inventario).");
}
