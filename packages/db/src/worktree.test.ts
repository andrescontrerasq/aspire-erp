import { describe, expect, it } from "vitest";
import { ajustarEnvWorktree, leerNumeroWorktree, urlConBase } from "./worktree";

const envBase = [
  "# PostgreSQL local",
  "POSTGRES_PASSWORD=clave_local",
  "DATABASE_URL=postgres://aspire:clave_local@localhost:5432/aspire_dev",
  "BETTER_AUTH_SECRET=secreto",
  "BETTER_AUTH_URL=http://localhost:3000",
  "",
].join("\n");

describe("leerNumeroWorktree", () => {
  it("acepta del 1 al 9", () => {
    expect(leerNumeroWorktree("1")).toBe(1);
    expect(leerNumeroWorktree("9")).toBe(9);
  });

  it("rechaza 0, 10, texto y vacío", () => {
    for (const valor of ["0", "10", "dos", "", undefined, "2.5"]) {
      expect(() => leerNumeroWorktree(valor)).toThrow(/del 1 al 9/);
    }
  });
});

describe("urlConBase", () => {
  it("cambia solo el nombre de la base", () => {
    expect(urlConBase("postgres://aspire:cl%40ve@localhost:5432/aspire_dev", "aspire_wt2")).toBe(
      "postgres://aspire:cl%40ve@localhost:5432/aspire_wt2",
    );
  });
});

describe("ajustarEnvWorktree", () => {
  it("cambia base y URL de auth, agrega PORT y conserva los secretos", () => {
    const resultado = ajustarEnvWorktree(envBase, 3);
    expect(resultado).toContain(
      "DATABASE_URL=postgres://aspire:clave_local@localhost:5432/aspire_wt3",
    );
    expect(resultado).toContain("BETTER_AUTH_URL=http://localhost:3003");
    expect(resultado).toContain("PORT=3003");
    expect(resultado).toContain("POSTGRES_PASSWORD=clave_local");
    expect(resultado).toContain("BETTER_AUTH_SECRET=secreto");
    expect(resultado).not.toContain("aspire_dev");
  });

  it("se puede correr dos veces sin duplicar líneas", () => {
    const dosVeces = ajustarEnvWorktree(ajustarEnvWorktree(envBase, 3), 4);
    expect(dosVeces.match(/^PORT=/gm)).toHaveLength(1);
    expect(dosVeces.match(/^DATABASE_URL=/gm)).toHaveLength(1);
    expect(dosVeces).toContain("PORT=3004");
    expect(dosVeces).toContain("/aspire_wt4");
  });

  it("respeta finales de línea de Windows", () => {
    const resultado = ajustarEnvWorktree(envBase.replace(/\n/g, "\r\n"), 2);
    expect(resultado).toContain("PORT=3002");
    expect(resultado).toContain("BETTER_AUTH_SECRET=secreto");
  });

  it("falla si no hay DATABASE_URL", () => {
    expect(() => ajustarEnvWorktree("BETTER_AUTH_SECRET=x\n", 2)).toThrow(/DATABASE_URL/);
  });
});
