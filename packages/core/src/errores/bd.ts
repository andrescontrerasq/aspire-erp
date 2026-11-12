/** Si el error (o alguna de sus causas) es una violación de la restricción única indicada. */
export function esUnicoDuplicado(error: unknown, restriccion: string): boolean {
  let actual: unknown = error;
  while (actual instanceof Error) {
    const e = actual as Error & { code?: string; constraint_name?: string };
    if (e.code === "23505" && e.constraint_name === restriccion) return true;
    actual = e.cause;
  }
  return false;
}
