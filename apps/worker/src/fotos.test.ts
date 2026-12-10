import { describe, expect, it, vi } from "vitest";
import { COLAS_FOTOS, COLA_LIMPIAR_FOTOS, manejarLimpiarFotos } from "./fotos";

describe("manejarLimpiarFotos", () => {
  it("llama a core una vez y devuelve lo que limpió", async () => {
    const limpiar = vi.fn(() => Promise.resolve({ archivosBorrados: 2, filas: 3 }));
    expect(await manejarLimpiarFotos({ limpiar })).toEqual({ archivosBorrados: 2, filas: 3 });
    expect(limpiar).toHaveBeenCalledTimes(1);
  });

  it("un error del almacenamiento se propaga: no se traga", async () => {
    const limpiar = () => Promise.reject(new Error("R2 respondió 500 al borrar una foto."));
    await expect(manejarLimpiarFotos({ limpiar })).rejects.toThrow("R2 respondió 500");
  });
});

describe("la cola", () => {
  it("corre una vez al día a las 3 a. m. de Lima, una a la vez y sin reintentos propios", () => {
    expect(COLAS_FOTOS.limpiar.name).toBe(COLA_LIMPIAR_FOTOS);
    expect(COLAS_FOTOS.cron).toBe("0 3 * * *");
    expect(COLAS_FOTOS.zonaHoraria).toBe("America/Lima");
    expect(COLAS_FOTOS.limpiar.options).toEqual({ policy: "exclusive", retryLimit: 0 });
  });
});
