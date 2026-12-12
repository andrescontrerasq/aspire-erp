import { describe, expect, it } from "vitest";
import { COLAS_RECOJOS_WEB, manejarRecojosWeb } from "./recojos-web";

describe("tarea de los recojos web (P12)", () => {
  it("cancela primero y recuerda después, y suma lo hecho", async () => {
    const orden: string[] = [];
    const r = await manejarRecojosWeb({
      cancelar: () => {
        orden.push("cancelar");
        return Promise.resolve({ cancelados: 2, errores: 1 });
      },
      recordar: () => {
        orden.push("recordar");
        return Promise.resolve({ recordados: 3 });
      },
    });
    expect(orden).toEqual(["cancelar", "recordar"]);
    expect(r).toEqual({ cancelados: 2, errores: 1, recordados: 3 });
  });

  it("si cancelar falla, el recordatorio corre igual y el error se lanza al final", async () => {
    let recordo = false;
    await expect(
      manejarRecojosWeb({
        cancelar: () => Promise.reject(new Error("base caída")),
        recordar: () => {
          recordo = true;
          return Promise.resolve({ recordados: 0 });
        },
      }),
    ).rejects.toThrow("base caída");
    expect(recordo).toBe(true);
  });

  it("corre cada minuto, una a la vez y sin reintentos de pg-boss", () => {
    expect(COLAS_RECOJOS_WEB.cronMinuto).toBe("* * * * *");
    expect(COLAS_RECOJOS_WEB.minuto.options).toEqual({ policy: "exclusive", retryLimit: 0 });
  });
});
