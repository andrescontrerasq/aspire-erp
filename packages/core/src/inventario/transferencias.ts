// Reglas de transferencias (docs/modulos/inventario.md, sección 8). Funciones puras.
import type { Existencia } from "./kardex";

export type EstadoTransferencia =
  "borrador" | "enviada" | "recibida" | "recibida_con_diferencias" | "anulada";

export type AccionTransferencia = "editar" | "enviar" | "anular" | "recibir";

export interface AlmacenRef {
  id: string;
  tipo: "normal" | "transito";
  activo: boolean;
}

export interface LineaCantidad {
  skuId: string;
  cantidad: number;
}

export interface PedidoEnvio {
  origen: AlmacenRef;
  destino: AlmacenRef;
  lineas: readonly LineaCantidad[];
  /** Existencias del origen, por `skuId`. Un SKU ausente no tiene stock. */
  existenciasOrigen: ReadonlyMap<string, Existencia>;
}

/** Valida que la transferencia se pueda enviar. Devuelve las líneas con cada SKU una sola vez. */
export function validarEnvio(pedido: PedidoEnvio): LineaCantidad[] {
  void pedido;
  throw new Error("Sin implementar (entrega A de inventario).");
}

/** Rechaza una acción que el estado de la transferencia no permite. */
export function validarAccionTransferencia(
  estado: EstadoTransferencia,
  accion: AccionTransferencia,
): void {
  void estado;
  void accion;
  throw new Error("Sin implementar (entrega A de inventario).");
}

export interface LineaRecibida {
  skuId: string;
  cantidadEnviada: number;
  /** Nunca mayor que lo enviado: el exceso va a `sobrantes`. */
  cantidadRecibida: number;
  faltante: number;
}

export interface ResultadoRecepcion {
  estado: "recibida" | "recibida_con_diferencias";
  lineas: LineaRecibida[];
  /** Lo que queda en tránsito: va a un ajuste `diferencia_transferencia` en borrador. */
  faltantes: LineaCantidad[];
  /** Lo que llegó de más o no venía: no entra por la transferencia, va a un ajuste aparte. */
  sobrantes: LineaCantidad[];
}

export interface PedidoRecepcion {
  enviadas: readonly { skuId: string; cantidadEnviada: number }[];
  /** Lo escaneado al recibir (recepción ciega): un SKU puede repetirse. */
  lecturas: readonly LineaCantidad[];
}

/** Compara lo escaneado con lo enviado. */
export function calcularRecepcion(pedido: PedidoRecepcion): ResultadoRecepcion {
  void pedido;
  throw new Error("Sin implementar (entrega A de inventario).");
}
