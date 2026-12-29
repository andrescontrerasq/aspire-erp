// Utilidades puras de formato para las plantillas.
export function escapar(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Montos llegan como texto decimal ("289.8" o "289.80"); nunca como `number` (regla de dinero). */
export function soles(monto: string): string {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(monto.trim());
  if (!m) throw new Error("Monto inválido para el correo");
  return `S/ ${m[1]}.${(m[2] ?? "").padEnd(2, "0")}`;
}

/** "S/ 289.70", o "USD 289.70" si la pasarela cobró en otra moneda. */
export function importe(monto: string, moneda: string): string {
  const enSoles = soles(monto);
  return moneda === "PEN" ? enSoles : enSoles.replace("S/", moneda);
}

export function esCero(monto: string): boolean {
  return /^0+(\.0+)?$/.test(monto.trim());
}

/** "DNI ****8912": nunca el documento completo en un correo. */
export function enmascararDocumento(tipo: string, numero: string): string {
  const ultimos = numero.replace(/\s/g, "").slice(-4);
  return `${tipo} ****${ultimos}`;
}

const fechaLima = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  weekday: "long",
  day: "numeric",
  month: "long",
});

/** "sábado 19 de diciembre", en hora de Lima. */
export function fechaCorta(fecha: Date): string {
  return fechaLima.format(fecha).replace(",", "");
}

/** Solo enlaces http(s): nada de `javascript:` ni datos en un correo. */
export function enlaceSeguro(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("Enlace inválido para el correo");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:")
    throw new Error("Enlace inválido para el correo");
  return u.toString();
}

/** El asunto va en una cabecera: sin saltos de línea. */
export function limpiarAsunto(asunto: string): string {
  return asunto.replace(/[\r\n]+/g, " ").trim();
}
