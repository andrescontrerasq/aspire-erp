// El permiso es la primera barrera y el trigger la segunda (ADR 0005 y 0017). Las pruebas de tablas
// de core ya no llegan al trigger con aspire_app, así que aquí se prueba con el dueño (el migrador),
// que sí tiene permiso. Se corre con `pnpm test:integracion` (requiere los seeds).
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { leerUrlMigraciones } from "./config";

try {
  process.loadEnvFile("../../.env");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const dueno = postgres(leerUrlMigraciones(), { max: 1 });

afterAll(async () => {
  await dueno.end();
});

describe("triggers de solo inserción, con quien sí tiene permiso", () => {
  it("auditoria.registro rechaza UPDATE y DELETE incluso al dueño", async () => {
    const [fila] = await dueno<{ id: string }[]>`select id from "auditoria"."registro" limit 1`;
    expect(fila, "falta al menos un registro de auditoría: corre los seeds").toBeDefined();
    const id = fila?.id ?? "";
    await expect(
      dueno`update "auditoria"."registro" set accion = accion where id = ${id}`,
    ).rejects.toMatchObject({ code: "42501" });
    await expect(dueno`delete from "auditoria"."registro" where id = ${id}`).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("el kardex rechaza UPDATE y DELETE incluso al dueño", async () => {
    const [fila] = await dueno<{ id: string }[]>`select id from "erp"."movimiento_kardex" limit 1`;
    expect(fila, "falta al menos un movimiento de kardex: corre db:seed:stock").toBeDefined();
    const id = fila?.id ?? "";
    await expect(
      dueno`update "erp"."movimiento_kardex" set cantidad = cantidad where id = ${id}`,
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      dueno`delete from "erp"."movimiento_kardex" where id = ${id}`,
    ).rejects.toMatchObject({ code: "42501" });
  });
});
