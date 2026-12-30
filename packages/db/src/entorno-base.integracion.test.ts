// La marca de producción leída de PostgreSQL (ADR 0023). La base de las pruebas no se marca: el
// parámetro se manda en la conexión, que es como lo ve quien se conecta a una base marcada. La marca
// puesta con `db:roles` la prueba infra/probar-despliegue.sh.
import { describe, expect, it } from "vitest";
import { leerUrlBaseDatos } from "./config";
import { exigirBaseDePruebas, exigirUrlDePruebas } from "./entorno-base";

describe("exigirUrlDePruebas", () => {
  it("se niega si la base está marcada, sin mostrar la URL", async () => {
    const url = new URL(leerUrlBaseDatos());
    url.searchParams.set("aspire.entorno", "production");
    const error = await exigirUrlDePruebas(url.toString(), "Las pruebas").catch((e: unknown) => e);
    expect(String(error)).toContain("Las pruebas: no se usa en producción");
    expect(String(error)).not.toContain(url.password);
  });

  it("acepta la base de desarrollo, sin marca", async () => {
    await expect(exigirUrlDePruebas(leerUrlBaseDatos(), "x")).resolves.toBeUndefined();
    await expect(exigirBaseDePruebas("x")).resolves.toBeUndefined();
  });
});
