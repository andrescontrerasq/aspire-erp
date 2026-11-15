// Tipos que comparten el formulario de la orden (cliente) y sus acciones (servidor).

export type TipoPrecio = "valor_unitario" | "precio_unitario" | "total_linea";
export type AfectacionIgv = "10" | "20" | "30";

/** Una línea tal como se digita. `clave` la identifica en el formulario. */
export interface LineaDigitada {
  clave: string;
  skuId: string;
  cantidad: number;
  afectacionIgv: AfectacionIgv;
  precio: { tipo: TipoPrecio; monto: string };
}

/** Una línea al abrir el formulario (nueva o desde un borrador). */
export interface LineaInicial extends LineaDigitada {
  codigoSku: string;
  descripcion: string;
}

/** Lo que calcula el servidor mientras se digita, ya con formato «S/ 1,234.50». */
export interface CalculoOrden {
  lineas: Record<string, { valorUnitario: string; igv: string; total: string } | { error: string }>;
  totales: { baseImponible: string; igv: string; total: string } | null;
  referencias: Record<string, { ultimoCosto: string | null; costoPromedio: string | null }>;
}
