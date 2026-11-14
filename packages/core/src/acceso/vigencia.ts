const ZONA_LIMA = "America/Lima";
const FORMATO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

// "en-CA" formatea como YYYY-MM-DD, que se compara bien como texto.
const fechaEnLima = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA_LIMA,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** El día de calendario en Lima, `YYYY-MM-DD`. */
export function diaEnLima(ahora: Date): string {
  return fechaEnLima.format(ahora);
}

function esFechaValida(texto: string): boolean {
  if (!FORMATO_FECHA.test(texto)) return false;
  const fecha = new Date(`${texto}T00:00:00Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().startsWith(texto);
}

/**
 * Un usuario con `vigenteHasta` puede entrar hasta las 23:59 de ese día en Lima.
 * Lanza un error si la fecha no es `YYYY-MM-DD` válida: ante la duda, no se deja entrar.
 */
export function estaVigente(vigenteHasta: string | null, ahora: Date): boolean {
  if (vigenteHasta === null) return true;
  if (!esFechaValida(vigenteHasta)) {
    throw new Error(`Fecha de vigencia inválida: "${vigenteHasta}" (se espera YYYY-MM-DD)`);
  }
  return fechaEnLima.format(ahora) <= vigenteHasta;
}
