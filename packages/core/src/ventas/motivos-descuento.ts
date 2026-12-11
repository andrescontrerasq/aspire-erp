// La lista corta de motivos del descuento manual (docs/modulos/pos.md, sección 5). Va aparte
// para que el navegador la importe (`@aspire/core/cliente`) sin arrastrar los permisos.

/** Lista corta de motivos del descuento manual. `liquidacion` limita el cambio (sección 9). */
export const MOTIVOS_DESCUENTO = [
  "cliente_frecuente",
  "producto_con_falla",
  "ajuste_precio",
  "liquidacion",
  "otro",
] as const;
export type MotivoDescuento = (typeof MOTIVOS_DESCUENTO)[number];

/** El motivo guardado en una línea: además de la lista, `cupon` (cupones.md, sección 6). */
export type MotivoDescuentoLinea = MotivoDescuento | "cupon";
