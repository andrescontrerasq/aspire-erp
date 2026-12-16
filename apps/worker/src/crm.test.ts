import { describe, expect, it, vi } from "vitest";
import { COLA_CRM_RECORDATORIOS, COLAS_CRM, manejarCrmDiario } from "./crm";

describe("manejarCrmDiario", () => {
  it("corre los recordatorios y cierra las campañas, una vez cada uno", async () => {
    const correr = vi.fn(() => Promise.resolve({ recordatorios: 2, tareas: 15 }));
    const cerrar = vi.fn(() => Promise.resolve({ cerradas: 1 }));
    expect(await manejarCrmDiario({ correr, cerrar })).toEqual({
      recordatorios: 2,
      tareas: 15,
      campanasCerradas: 1,
    });
    expect(correr).toHaveBeenCalledTimes(1);
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it("si fallan los recordatorios, igual cierra las campañas y el error se propaga", async () => {
    const correr = () => Promise.reject(new Error("conexión perdida"));
    const cerrar = vi.fn(() => Promise.resolve({ cerradas: 0 }));
    await expect(manejarCrmDiario({ correr, cerrar })).rejects.toThrow("conexión perdida");
    expect(cerrar).toHaveBeenCalledTimes(1);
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
