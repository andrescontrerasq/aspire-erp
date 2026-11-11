const PESOS_RUC = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

/** Prefijos de RUC vigentes: 10 persona natural, 15/16/17 casos especiales, 20 persona jurídica. */
const PREFIJOS_RUC = new Set(["10", "15", "16", "17", "20"]);

/** RUC de 11 dígitos con prefijo válido y dígito verificador (módulo 11) correcto. */
export function esRucValido(ruc: string): boolean {
  if (!/^\d{11}$/.test(ruc) || !PREFIJOS_RUC.has(ruc.slice(0, 2))) return false;
  const suma = PESOS_RUC.reduce((acc, peso, i) => acc + Number(ruc[i]) * peso, 0);
  const resto = 11 - (suma % 11);
  const verificador = resto === 10 ? 0 : resto === 11 ? 1 : resto;
  return verificador === Number(ruc[10]);
}

/** Tipos de documento SUNAT (catálogo 01) que usa la V1. */
export const TIPOS_DOCUMENTO_SERIE = ["01", "03", "07", "09"] as const;
export type TipoDocumentoSerie = (typeof TIPOS_DOCUMENTO_SERIE)[number];

/**
 * Formato de serie electrónica por tipo: 4 caracteres en mayúscula, el primero indica el tipo.
 * Factura `F…`, boleta `B…`, nota de crédito con la letra de su documento (`F…` o `B…`), guía `T…`.
 * La misma expresión se usa en el CHECK de la tabla `erp.serie`.
 */
export const FORMATO_SERIE: Record<TipoDocumentoSerie, RegExp> = {
  "01": /^F[A-Z0-9]{3}$/,
  "03": /^B[A-Z0-9]{3}$/,
  "07": /^[FB][A-Z0-9]{3}$/,
  "09": /^T[A-Z0-9]{3}$/,
};

export function esSerieValida(tipoDocumento: TipoDocumentoSerie, serie: string): boolean {
  return FORMATO_SERIE[tipoDocumento].test(serie);
}
