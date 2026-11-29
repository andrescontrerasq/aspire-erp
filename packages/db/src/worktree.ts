// Reglas puras para preparar un worktree de desarrollo en paralelo (ADR 0012): cada worktree usa
// su propia base en el mismo PostgreSQL local y su propio puerto del ERP.

/** Número de worktree permitido: 1 a 9 (puertos 3001 a 3009; el checkout principal usa 3000). */
export function leerNumeroWorktree(texto: string | undefined): number {
  const numero = Number(texto);
  if (!Number.isInteger(numero) || numero < 1 || numero > 9) {
    throw new Error("Indica el número del worktree, del 1 al 9: pnpm worktree:preparar 2");
  }
  return numero;
}

export function nombreBaseWorktree(numero: number): string {
  return `aspire_wt${numero}`;
}

export function puertoWorktree(numero: number): number {
  return 3000 + numero;
}

/** Cambia el nombre de la base en una URL postgres:// y conserva usuario, clave, host y puerto. */
export function urlConBase(url: string, base: string): string {
  const resultado = new URL(url);
  resultado.pathname = `/${base}`;
  return resultado.toString();
}

/** URLs del .env que apuntan a la base del proyecto: en un worktree cambian de base (ADR 0017). */
const URLS_DE_BASE = [
  "DATABASE_URL",
  "MIGRATION_DATABASE_URL",
  "ADMIN_DATABASE_URL",
  "API_DATABASE_URL",
] as const;

/**
 * Devuelve el texto del .env del worktree con las URL de base, BETTER_AUTH_URL y PORT del worktree.
 * Conserva las demás líneas (secretos incluidos) sin tocarlas. DATABASE_URL es obligatoria; las
 * URL del migrador y del administrador se cambian si existen.
 */
export function ajustarEnvWorktree(texto: string, numero: number): string {
  const lineas = texto.split(/\r?\n/);
  const valorDe = (clave: string): string | undefined => {
    const linea = lineas.find((l) => l.startsWith(`${clave}=`));
    return linea?.slice(clave.length + 1).trim();
  };
  if (valorDe("DATABASE_URL") === undefined) {
    throw new Error("El .env del worktree no tiene DATABASE_URL.");
  }
  const puerto = puertoWorktree(numero);
  const nuevas: Record<string, string> = {
    BETTER_AUTH_URL: `http://localhost:${puerto}`,
    PORT: String(puerto),
  };
  for (const clave of URLS_DE_BASE) {
    const actual = valorDe(clave);
    if (actual !== undefined) nuevas[clave] = urlConBase(actual, nombreBaseWorktree(numero));
  }

  const vistas = new Set<string>();
  const resultado = lineas.map((linea) => {
    const clave = /^([A-Z_]+)=/.exec(linea)?.[1];
    if (clave && clave in nuevas) {
      vistas.add(clave);
      return `${clave}=${nuevas[clave]}`;
    }
    return linea;
  });
  const faltantes = Object.keys(nuevas).filter((clave) => !vistas.has(clave));
  if (faltantes.length > 0) {
    while (resultado.length > 0 && resultado[resultado.length - 1] === "") resultado.pop();
    resultado.push("", "# Worktree (pnpm worktree:preparar)");
    for (const clave of faltantes) resultado.push(`${clave}=${nuevas[clave]}`);
  }
  return `${resultado.join("\n").replace(/\n+$/, "")}\n`;
}
