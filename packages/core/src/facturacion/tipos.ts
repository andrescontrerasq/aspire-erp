// Tipos de la facturación electrónica (docs/modulos/facturacion.md). Sin base de datos ni HTTP.
import type { AfectacionIgvVenta, ClienteDeVenta } from "../ventas";

/** Catálogo SUNAT 01: `01` factura, `03` boleta, `07` nota de crédito. */
export type TipoComprobanteElectronico = "01" | "03" | "07";

/** Estado ante SUNAT (`comprobante.estado_sunat`, facturacion.md sección 4). */
export type EstadoSunat =
  "pendiente" | "enviado" | "aceptado" | "observado" | "rechazado" | "de_baja";

/** Fecha en hora de Lima, `AAAA-MM-DD`. */
export type FechaLima = string;

/** Una línea tal como quedó en `comprobante_linea` (montos como texto, 2 decimales). */
export interface LineaComprobanteGuardada {
  descripcion: string;
  cantidad: number;
  /** Con IGV (y con ICBPER, si es bolsa), antes del descuento. */
  precioUnitario: string;
  afectacionIgv: AfectacionIgvVenta;
  baseImponible: string;
  igv: string;
  icbper: string;
  total: string;
}

/** El comprobante tal como quedó en `comprobante` (la copia que se declara). */
export interface ComprobanteGuardado {
  tipo: TipoComprobanteElectronico;
  serie: string;
  correlativo: number;
  fechaEmision: FechaLima;
  cliente: ClienteDeVenta;
  baseImponible: string;
  igv: string;
  icbper: string;
  total: string;
  /** Solo la nota de crédito: el comprobante que corrige y el motivo (catálogo SUNAT 09). */
  referencia: { tipo: "01" | "03"; serie: string; correlativo: number; motivo: string } | null;
  lineas: readonly LineaComprobanteGuardada[];
}

export interface LineaDocumentoElectronico {
  descripcion: string;
  cantidad: number;
  afectacionIgv: AfectacionIgvVenta;
  /** Sin IGV, sin ICBPER y antes del descuento; 6 decimales. */
  valorUnitario: string;
  /** Con IGV, antes del descuento. */
  precioUnitario: string;
  /** Descuento sin IGV (como lo pide SUNAT): cantidad × valor unitario − base. */
  descuento: string;
  baseImponible: string;
  igv: string;
  icbper: string;
  total: string;
}

/**
 * Documento listo para el adaptador del proveedor (`packages/sunat`). No depende del proveedor:
 * cada adaptador lo traduce a su formato.
 */
export interface DocumentoElectronico {
  tipo: TipoComprobanteElectronico;
  serie: string;
  correlativo: number;
  fechaEmision: FechaLima;
  moneda: "PEN";
  cliente: ClienteDeVenta;
  referencia: ComprobanteGuardado["referencia"];
  lineas: LineaDocumentoElectronico[];
  totales: {
    /** Suma de bases de las líneas gravadas (`10`). */
    gravado: string;
    exonerado: string;
    inafecto: string;
    igv: string;
    icbper: string;
    /** Suma de los descuentos de las líneas, sin IGV. */
    descuentos: string;
    total: string;
  };
  /** Importe en letras (leyenda 1000 de SUNAT). */
  leyenda: string;
}
