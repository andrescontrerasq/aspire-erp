import { describe, expect, it, vi } from "vitest";
import { COLA_VENCER_PUNTOS, COLAS_PUNTOS, manejarVencerPuntos } from "./puntos";

describe("manejarVencerPuntos", () => {
  it("llama a core una vez y devuelve el resumen", async () => {
    const vencer = vi.fn(() => Promise.resolve({ vencidas: 1, puntosVencidos: 800, avisos: 2 }));
    expect(await manejarVencerPuntos({ vencer })).toEqual({
      vencidas: 1,
      puntosVencidos: 800,
      avisos: 2,
    });
    expect(vencer).toHaveBeenCalledTimes(1);
  });

  it("un error de la base se propaga: no se traga", async () => {
    const vencer = () => Promise.reject(new Error("conexión perdida"));
    await expect(manejarVencerPuntos({ vencer })).rejects.toThrow("conexión perdida");
  });
});

describe("la cola", () => {
  it("corre una vez al día a las 2 a. m. de Lima, una a la vez y sin reintentos propios", () => {
    expect(COLAS_PUNTOS.vencer.name).toBe(COLA_VENCER_PUNTOS);
    expect(COLAS_PUNTOS.cron).toBe("0 2 * * *");
    expect(COLAS_PUNTOS.zonaHoraria).toBe("America/Lima");
    expect(COLAS_PUNTOS.vencer.options).toEqual({ policy: "exclusive", retryLimit: 0 });
  });
});
