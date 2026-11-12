// Formatos de dinero para pantallas del servidor (usa core/dinero; no importar desde el navegador).
import { aTexto, monto } from "@aspire/core";

/** Monto en texto ("1234.5") → "S/ 1,234.50". Sin `number`: redondea con core/dinero. */
export function formatoSoles(valor: string, decimales = 2): string {
  const texto = aTexto(monto(valor), decimales);
  const negativo = texto.startsWith("-");
  const [entero = "0", fraccion] = (negativo ? texto.slice(1) : texto).split(".");
  const conMiles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negativo ? "-" : ""}S/ ${conMiles}${fraccion ? `.${fraccion}` : ""}`;
}
