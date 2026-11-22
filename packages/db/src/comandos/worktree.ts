// Prepara (o borra) la base de un worktree de desarrollo en paralelo (ADR 0012).
//   pnpm worktree:preparar <n>   → crea aspire_wt<n> y deja el .env del worktree en esa base y el puerto 300<n>
//   pnpm worktree:borrar-base <n> → borra aspire_wt<n> (solo esa base; se usa al terminar el worktree)
// Solo corre dentro de un worktree de git, nunca en el checkout principal. No imprime el .env.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import {
  ajustarEnvWorktree,
  leerNumeroWorktree,
  nombreBaseWorktree,
  puertoWorktree,
  urlConBase,
} from "../worktree";

const rutaEnv = path.resolve(import.meta.dirname, "../../../../.env");

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function exigirWorktree(): void {
  const dirGit = path.resolve(git("rev-parse", "--path-format=absolute", "--git-dir"));
  const dirComun = path.resolve(git("rev-parse", "--path-format=absolute", "--git-common-dir"));
  if (dirGit === dirComun) {
    throw new Error(
      "Esto es el checkout principal, no un worktree: aquí se usa la base aspire_dev y el puerto 3000.",
    );
  }
}

function leerUrlDelEnv(texto: string): string {
  const linea = texto.split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
  if (!linea) throw new Error("El .env del worktree no tiene DATABASE_URL (¿se copió el .env?).");
  return linea.slice("DATABASE_URL=".length).trim();
}

async function main(): Promise<void> {
  const [accion, textoNumero] = process.argv.slice(2);
  const numero = leerNumeroWorktree(textoNumero);
  const base = nombreBaseWorktree(numero);
  exigirWorktree();

  let textoEnv: string;
  try {
    textoEnv = readFileSync(rutaEnv, "utf8");
  } catch {
    throw new Error("Falta el .env en la raíz del worktree: revisa .worktreeinclude.");
  }
  // Se conecta a la base de mantenimiento para crear o borrar la del worktree.
  const sql = postgres(urlConBase(leerUrlDelEnv(textoEnv), "postgres"), { max: 1 });
  try {
    if (accion === "preparar") {
      const existe = await sql`select 1 from pg_database where datname = ${base}`;
      if (existe.length === 0) await sql`create database ${sql(base)}`;
      writeFileSync(rutaEnv, ajustarEnvWorktree(textoEnv, numero));
      console.log(
        `Listo: base ${base}${existe.length > 0 ? " (ya existía)" : ""} y puerto ${puertoWorktree(numero)}.`,
      );
      console.log(
        "Siguiente: pnpm db:migrate && pnpm db:seed:demo && pnpm db:seed:usuarios (y db:seed:stock si hace falta).",
      );
    } else if (accion === "borrar") {
      await sql`drop database if exists ${sql(base)} with (force)`;
      console.log(`Base ${base} borrada.`);
    } else {
      throw new Error("Acción desconocida: usa preparar o borrar.");
    }
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
