// Formatos de dinero (usa core/dinero). Sirve en el servidor y en el navegador.
import { aTexto, monto } from "@aspire/core/cliente";

/** Monto en texto ("1234.5") → "S/ 1,234.50". Sin `number`: redondea con core/dinero. */
export function formatoSoles(valor: string, decimales = 2): string {
  const texto = aTexto(monto(valor), decimales);
  const negativo = texto.startsWith("-");
  const [entero = "0", fraccion] = (negativo ? texto.slice(1) : texto).split(".");
  const conMiles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negativo ? "-" : ""}S/ ${conMiles}${fraccion ? `.${fraccion}` : ""}`;
}

/** Kilos sin ceros de más: "8.500" → "8.5". En Perú «8.500» se puede leer como ocho mil quinientos. */
export function formatoKilos(kilos: string): string {
  return kilos.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** Costo unitario: 2 decimales y hasta 4 cuando hacen falta ("25.00", "31.5833"). */
export function formatoCosto(valor: string): string {
  const texto = aTexto(monto(valor), 4).replace(/(\.\d{2}\d*?)0+$/, "$1");
  // Con los decimales que quedaron (2 a 4): formatoSoles redondea a 2 si no se le dice.
  return formatoSoles(texto, texto.split(".")[1]?.length ?? 2);
}

/** Monto en la moneda del documento: "S/ 1,234.50" o "US$ 1,234.50". */
export function formatoMonto(valor: string, moneda: "USD" | "PEN", decimales = 2): string {
  const enSoles = formatoSoles(valor, decimales);
  return moneda === "USD" ? enSoles.replace("S/", "US$") : enSoles;
}
