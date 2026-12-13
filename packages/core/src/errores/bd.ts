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

/**
 * Si el error (o alguna de sus causas) es la violación de un CHECK o de un trigger que la reporta
 * con ese nombre de restricción (`ERRCODE = 'check_violation'`).
 */
export function esRestriccionViolada(error: unknown, restriccion: string): boolean {
  let actual: unknown = error;
  while (actual instanceof Error) {
    const e = actual as Error & { code?: string; constraint_name?: string };
    if (e.code === "23514" && e.constraint_name === restriccion) return true;
    actual = e.cause;
  }
  return false;
}
