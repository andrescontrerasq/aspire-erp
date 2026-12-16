import { describe, expect, it, vi } from "vitest";
import { COLA_CRM_RECORDATORIOS, COLAS_CRM, manejarRecordatorios } from "./crm";

describe("manejarRecordatorios", () => {
  it("llama a core una vez y devuelve el resumen", async () => {
    const correr = vi.fn(() => Promise.resolve({ recordatorios: 2, tareas: 15 }));
    expect(await manejarRecordatorios({ correr })).toEqual({ recordatorios: 2, tareas: 15 });
    expect(correr).toHaveBeenCalledTimes(1);
  });

  it("un error de la base se propaga: no se traga", async () => {
    const correr = () => Promise.reject(new Error("conexión perdida"));
    await expect(manejarRecordatorios({ correr })).rejects.toThrow("conexión perdida");
  });
});

describe("la cola", () => {
  it("corre una vez al día después de las 6 a. m. de Lima, una a la vez y sin reintentos propios", () => {
    expect(COLAS_CRM.recordatorios.name).toBe(COLA_CRM_RECORDATORIOS);
    expect(COLAS_CRM.cron).toBe("30 6 * * *");
    expect(COLAS_CRM.zonaHoraria).toBe("America/Lima");
    expect(COLAS_CRM.recordatorios.options).toEqual({ policy: "exclusive", retryLimit: 0 });
  });
});
