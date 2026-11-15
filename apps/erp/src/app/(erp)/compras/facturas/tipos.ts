// Tipos que comparten el formulario de la factura (cliente) y sus acciones (servidor).
import type { AfectacionIgv, TipoPrecio } from "../ordenes/tipos";

/** Una línea tal como se digita. Sin `skuId` es una línea de gasto (flete, embalaje). */
export interface LineaFacturaDigitada {
  clave: string;
  skuId: string | null;
  descripcion: string;
  cantidad: number;
  afectacionIgv: AfectacionIgv;
  precio: { tipo: TipoPrecio; monto: string };
}

/** Una línea propuesta a partir de las recepciones, con lo que se muestra del SKU. */
export interface LineaFacturaInicial extends LineaFacturaDigitada {
  codigoSku: string;
  producto: string;
}

/** Lo que calcula el servidor mientras se digita, ya con formato «S/ 1,234.50». */
export interface CalculoFactura {
  lineas: Record<string, { valorUnitario: string; total: string } | { error: string }>;
  totales: { baseImponible: string; igv: string; total: string } | null;
  /** Comparación con el total impreso, cuando hay totales y un total impreso válido. */
  cuadre:
    | { estado: "cuadra" | "redondeo"; diferencia: string; totalAPagar: string }
    | { estado: "no_cuadra"; mensaje: string }
    | null;
}
