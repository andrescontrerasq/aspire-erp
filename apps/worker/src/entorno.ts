/** Lee un interruptor. Un valor que no es `si`, `no` ni vacío no arranca: no se adivina. */
export function leerSiNo(
  entorno: Readonly<Record<string, string | undefined>>,
  variable: string,
): boolean {
  const valor = entorno[variable]?.trim() ?? "";
  if (valor === "si") return true;
  if (valor === "" || valor === "no") return false;
  throw new Error(`${variable} debe ser «si» o «no».`);
}
