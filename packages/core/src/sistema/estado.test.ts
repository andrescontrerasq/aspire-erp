import { describe, expect, it } from "vitest";
import { evaluarEstadoSistema } from "./estado";

const fecha = new Date("2026-11-11T15:00:00Z");
const ahora = () => fecha;

describe("evaluarEstadoSistema", () => {
  it("reporta la base de datos como ok cuando responde", async () => {
    const estado = await evaluarEstadoSistema({ pingBaseDatos: () => Promise.resolve(), ahora });
    expect(estado).toEqual({ baseDatos: "ok", revisadoEn: fecha });
  });

  it("reporta la base de datos como caída y guarda el motivo", async () => {
    const estado = await evaluarEstadoSistema({
      pingBaseDatos: () => Promise.reject(new Error("connect ECONNREFUSED")),
      ahora,
    });
    expect(estado).toEqual({
      baseDatos: "caido",
      motivo: "connect ECONNREFUSED",
      revisadoEn: fecha,
    });
  });

  it("incluye la causa real cuando el error viene envuelto", async () => {
    const causa = new Error('password authentication failed for user "aspire"');
    const estado = await evaluarEstadoSistema({
      pingBaseDatos: () => Promise.reject(new Error("Failed query: select 1", { cause: causa })),
      ahora,
    });
    expect(estado.motivo).toBe(
      'Failed query: select 1 ← causa: password authentication failed for user "aspire"',
    );
  });
});
