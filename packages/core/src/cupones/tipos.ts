// Tipos del cupón (docs/modulos/cupones.md, sección 6). Sin lógica.
import type { AfectacionIgvVenta, LineaVentaCalculada } from "../ventas/montos";

export const TIPOS_CUPON = ["porcentaje", "monto_fijo", "envio_gratis"] as const;
export type TipoCupon = (typeof TIPOS_CUPON)[number];

export const ALCANCES_CUPON = ["pedido", "categoria", "marca"] as const;
export type AlcanceCupon = (typeof ALCANCES_CUPON)[number];

/** Dónde se usa: la web, la caja (POS) o un pedido por mensaje (WhatsApp, Instagram, teléfono). */
export const CANALES_CUPON = ["web", "tienda", "chat"] as const;
export type CanalCupon = (typeof CANALES_CUPON)[number];

export const ESTADOS_CUPON = ["activo", "por_aprobar", "desactivado"] as const;
export type EstadoCupon = (typeof ESTADOS_CUPON)[number];

export const ESTADOS_USO_CUPON = ["reservado", "consumido", "liberado"] as const;
export type EstadoUsoCupon = (typeof ESTADOS_USO_CUPON)[number];

/** Lo que define el descuento y sus límites (lo que se escribe al crear o editar). */
export interface ReglasCupon {
  tipo: TipoCupon;
  /** Porcentaje (10.00 = 10 %) o soles; nulo en envío gratis. */
  valor: string | null;
  alcance: AlcanceCupon;
  categoriaId: string | null;
  marcaId: string | null;
  canalWeb: boolean;
  canalTienda: boolean;
  canalChat: boolean;
  vigenteDesde: Date | null;
  /** Exclusivo: «hasta el 31 de enero» es el 1 de febrero a las 00:00 en Lima. */
  vigenteHasta: Date | null;
  usosMaximos: number | null;
  usosPorDocumento: number | null;
  compraMinima: string | null;
  topeDescuento: string | null;
}

/** Un cupón guardado, tal como lo necesitan las reglas al usarlo. */
export interface CuponParaUso extends ReglasCupon {
  id: string;
  codigo: string;
  estado: EstadoCupon;
  /** Si un `admin` aprobó que deje productos bajo costo. */
  aprobadoBajoCosto: boolean;
}

/** Un uso ya registrado del cupón (de cualquier canal). */
export interface UsoCupon {
  estado: EstadoUsoCupon;
  /** Obligatorio si está reservado. */
  venceEn: Date | null;
  tipoDocumento: string | null;
  numeroDocumento: string | null;
}

/** Documento de la clienta: tipo SUNAT (`1` DNI, `4` CE, `6` RUC, `7` pasaporte) y número. */
export interface DocumentoCupon {
  tipo: string;
  numero: string;
}

/** Una línea de producto del carrito o del pedido, con lo que el cupón necesita saber. */
export interface LineaParaCupon {
  cantidad: number;
  /** Con IGV. */
  precioUnitario: string;
  afectacionIgv: AfectacionIgvVenta;
  /** La categoría del producto y todas sus categorías padre (P5). */
  categorias: readonly string[];
  marcaId: string | null;
  /** Casilla «En liquidación» del producto (P1). */
  enLiquidacion: boolean;
  /** Descuento manual de la línea (solo caja y chat). */
  descuentoManual: { motivo: string } | null;
  /** Costo promedio sin IGV del SKU en el almacén de salida. */
  costoPromedio: string;
  /** Bolsa plástica: nunca participa (bolsas.md, regla 5). Opcional hasta que el producto tenga la marca (B2). */
  esBolsa?: boolean;
}

export interface EnvioParaCupon {
  entrega: "despacho" | "recojo";
  /** Con IGV. */
  costo: string;
}

export interface MontosEnvioCupon {
  bruto: string;
  descuento: string;
  total: string;
  baseImponible: string;
  igv: string;
}

export type MotivoNoParticipa =
  "bolsa" | "fuera_de_alcance" | "liquidacion" | "bajo_costo" | "envio_gratis";

export type ResultadoLineaCupon =
  | { participa: true; montos: LineaVentaCalculada }
  | { participa: false; motivo: MotivoNoParticipa; aviso: string | null };

export type ResultadoCupon =
  | {
      aplicado: true;
      /** En el mismo orden que las líneas recibidas. */
      lineas: ResultadoLineaCupon[];
      /** La línea de envío con su descuento (solo envío gratis). */
      envio: MontosEnvioCupon | null;
      /** Lo que cuesta este uso: la suma de los descuentos (para `cupon_uso`). */
      descuentoTotal: string;
    }
  /** El cupón no se aplica y no gasta uso (el envío ya era gratis, P7). */
  | { aplicado: false; aviso: string };
