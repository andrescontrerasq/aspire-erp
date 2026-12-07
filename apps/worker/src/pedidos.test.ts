import { describe, expect, it, vi } from "vitest";
import {
  COLAS_PEDIDOS,
  COLA_VENCER_RESERVAS,
  CRON_VENCER_RESERVAS,
  manejarVencerReservas,
} from "./pedidos";

describe("manejarVencerReservas", () => {
  it("llama a core una vez y devuelve cuántos pedidos pasaron a vencidos", async () => {
    const vencer = vi.fn(() => Promise.resolve({ pedidos: 3 }));
    expect(await manejarVencerReservas({ vencer })).toBe(3);
    expect(vencer).toHaveBeenCalledTimes(1);
  });

  it("sin nada que vencer devuelve cero", async () => {
    expect(await manejarVencerReservas({ vencer: () => Promise.resolve({ pedidos: 0 }) })).toBe(0);
  });

  it("un error de la base se propaga: no se traga", async () => {
    const vencer = () => Promise.reject(new Error("la base no responde"));
    await expect(manejarVencerReservas({ vencer })).rejects.toThrow("la base no responde");
  });
});

describe("la cola", () => {
  it("corre cada minuto, una a la vez y sin reintentos propios", () => {
    expect(COLAS_PEDIDOS.vencer.name).toBe(COLA_VENCER_RESERVAS);
    expect(CRON_VENCER_RESERVAS).toBe("* * * * *");
    expect(COLAS_PEDIDOS.cron).toBe(CRON_VENCER_RESERVAS);
    expect(COLAS_PEDIDOS.vencer.options).toEqual({ policy: "exclusive", retryLimit: 0 });
  });
});
