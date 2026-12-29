import { describe, expect, it, vi } from "vitest";
import { COLAS_BORRADO_DATOS, leerBorradoAutomatico, manejarBorradoDatos } from "./borrado-datos";

const deps = (activo: boolean, pedidos = 2, casos = 1) => ({
  activo,
  pedidos: vi.fn(() => Promise.resolve({ pedidos })),
  casos: vi.fn(() => Promise.resolve({ casos })),
  registro: vi.fn(),
});

describe("el interruptor", () => {
  it("solo «si» lo enciende; vacío o «no» lo deja apagado; otro valor no arranca", () => {
    expect(leerBorradoAutomatico({ BORRADO_DATOS_AUTOMATICO: "si" })).toBe(true);
    expect(leerBorradoAutomatico({})).toBe(false);
    expect(leerBorradoAutomatico({ BORRADO_DATOS_AUTOMATICO: "" })).toBe(false);
    expect(leerBorradoAutomatico({ BORRADO_DATOS_AUTOMATICO: "no" })).toBe(false);
    expect(() => leerBorradoAutomatico({ BORRADO_DATOS_AUTOMATICO: "true" })).toThrow();
  });
});

describe("manejarBorradoDatos", () => {
  it("apagado, solo cuenta y dice cuántos son", async () => {
    const d = deps(false);
    await manejarBorradoDatos(d);
    expect(d.pedidos).toHaveBeenCalledWith({ soloContar: true });
    expect(d.casos).toHaveBeenCalledWith({ soloContar: true });
    expect(d.registro).toHaveBeenCalledWith(expect.stringMatching(/apagado: 2 .* 1 caso/));
  });

  it("encendido, borra; sin nada que borrar no escribe", async () => {
    const d = deps(true, 0, 0);
    await manejarBorradoDatos(d);
    expect(d.pedidos).toHaveBeenCalledWith({ soloContar: false });
    expect(d.registro).not.toHaveBeenCalled();
  });

  it("si los pedidos fallan, los casos igual corren y el error sube", async () => {
    const d = { ...deps(true), pedidos: () => Promise.reject(new Error("base caída")) };
    await expect(manejarBorradoDatos(d)).rejects.toThrow("base caída");
    expect(d.casos).toHaveBeenCalledTimes(1);
    expect(d.registro).toHaveBeenCalledWith(expect.stringContaining("0 pedido(s) web y 1 caso"));
  });
});

it("la cola corre una vez al día a las 5 a. m. de Lima", () => {
  expect(COLAS_BORRADO_DATOS.cron).toBe("0 5 * * *");
  expect(COLAS_BORRADO_DATOS.zonaHoraria).toBe("America/Lima");
  expect(COLAS_BORRADO_DATOS.borrar.options).toEqual({ policy: "exclusive", retryLimit: 0 });
});
