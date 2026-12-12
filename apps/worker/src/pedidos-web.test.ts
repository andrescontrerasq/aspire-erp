import { describe, expect, it, vi } from "vitest";
import {
  COLAS_PEDIDOS_WEB,
  COLA_LIMPIAR_CLAVES,
  COLA_PEDIDOS_WEB,
  manejarPedidosWeb,
} from "./pedidos-web";

describe("manejarPedidosWeb", () => {
  it("vence primero y después pone al día los niveles; devuelve cuántos de cada uno", async () => {
    const orden: string[] = [];
    const vencer = vi.fn(() => {
      orden.push("vencer");
      return Promise.resolve({ pedidos: 2 });
    });
    const actualizarNiveles = vi.fn(() => {
      orden.push("niveles");
      return Promise.resolve({ pedidos: 5 });
    });
    expect(await manejarPedidosWeb({ vencer, actualizarNiveles })).toEqual({
      vencidos: 2,
      niveles: 5,
    });
    expect(orden).toEqual(["vencer", "niveles"]);
  });

  it("si vencer falla, los niveles igual corren y el error se propaga al final", async () => {
    const actualizarNiveles = vi.fn(() => Promise.resolve({ pedidos: 1 }));
    await expect(
      manejarPedidosWeb({
        vencer: () => Promise.reject(new Error("la base no responde")),
        actualizarNiveles,
      }),
    ).rejects.toThrow("la base no responde");
    expect(actualizarNiveles).toHaveBeenCalledTimes(1);
  });

  it("un error de los niveles se propaga: no se traga", async () => {
    await expect(
      manejarPedidosWeb({
        vencer: () => Promise.resolve({ pedidos: 0 }),
        actualizarNiveles: () => Promise.reject(new Error("sin conexión")),
      }),
    ).rejects.toThrow("sin conexión");
  });
});

describe("las colas", () => {
  it("el minuto y la limpieza diaria de claves corren una a la vez y sin reintentos propios", () => {
    expect(COLAS_PEDIDOS_WEB.minuto.name).toBe(COLA_PEDIDOS_WEB);
    expect(COLAS_PEDIDOS_WEB.cronMinuto).toBe("* * * * *");
    expect(COLAS_PEDIDOS_WEB.limpiarClaves.name).toBe(COLA_LIMPIAR_CLAVES);
    expect(COLAS_PEDIDOS_WEB.cronLimpiarClaves).toBe("0 4 * * *");
    expect(COLAS_PEDIDOS_WEB.zonaHoraria).toBe("America/Lima");
    for (const cola of [COLAS_PEDIDOS_WEB.minuto, COLAS_PEDIDOS_WEB.limpiarClaves]) {
      expect(cola.options).toEqual({ policy: "exclusive", retryLimit: 0 });
    }
  });
});
