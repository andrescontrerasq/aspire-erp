/** "25.000000" → "25.00" para el campo; mantiene los decimales que importan. */
export function paraCampo(costo: string | null): string {
  if (!costo) return "";
  return costo.replace(/(\.\d{2}\d*?)0+$/, "$1");
}
