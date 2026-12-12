import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COLAS_PAGOS_WEB,
  COLA_CORREOS,
  COLA_DESTINATARIOS,
  COLA_DEVOLUCIONES_WEB,
  INTERVALO_AVISOS_MS,
  manejarAvisos,
  repetirCada,
} from "./pagos-web";

afterEach(() => {
  vi.useRealTimers();
});

describe("manejarAvisos", () => {
  it("sin avisos no registra nada", async () => {
    const registro = vi.fn();
    const n = await manejarAvisos({
      procesar: () => Promise.resolve({ procesados: 0, resultados: {} }),
      registro,
    });
    expect(n).toBe(0);
    expect(registro).not.toHaveBeenCalled();
  });

  it("registra cuántos de cada resultado y alerta los que mira el admin, sin datos personales", async () => {
    const lineas: string[] = [];
    await manejarAvisos({
      procesar: () =>
        Promise.resolve({ procesados: 4, resultados: { pagado: 2, a_revisar: 1, doble: 1 } }),
      registro: (l) => lineas.push(l),
    });
    expect(lineas).toEqual([
      "[pagos-web] 4 aviso(s) procesado(s): a_revisar=1, doble=1, pagado=2.",
      "[alerta] 2 pago(s) web para revisar en el ERP.",
    ]);
  });

  it("un error de core se propaga: no se traga", async () => {
    await expect(
      manejarAvisos({
        procesar: () => Promise.reject(new Error("sin conexión")),
        registro: vi.fn(),
      }),
    ).rejects.toThrow("sin conexión");
  });
});

describe("repetirCada", () => {
  it("no solapa pasos y sigue después de un error", async () => {
    vi.useFakeTimers();
    let activos = 0;
    let maximo = 0;
    let llamadas = 0;
    const errores: unknown[] = [];
    const paso = async () => {
      llamadas++;
      activos++;
      maximo = Math.max(maximo, activos);
      await new Promise((r) => setTimeout(r, 12_000));
      activos--;
      if (llamadas === 1) throw new Error("falló");
    };
    const r = repetirCada(paso, INTERVALO_AVISOS_MS, (e) => errores.push(e));
    await vi.advanceTimersByTimeAsync(40_000);
    const detenido = r.detener();
    await vi.advanceTimersByTimeAsync(15_000);
    await detenido;
    const despues = llamadas;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(llamadas).toBe(despues);
    expect(maximo).toBe(1);
    expect(llamadas).toBeGreaterThanOrEqual(2);
    expect(errores).toHaveLength(1);
  });
});

describe("las colas", () => {
  it("devoluciones y correos cada minuto, destinatarios cada día; una a la vez y sin reintentos", () => {
    expect(COLAS_PAGOS_WEB.devoluciones.name).toBe(COLA_DEVOLUCIONES_WEB);
    expect(COLAS_PAGOS_WEB.correos.name).toBe(COLA_CORREOS);
    expect(COLAS_PAGOS_WEB.destinatarios.name).toBe(COLA_DESTINATARIOS);
    expect(COLAS_PAGOS_WEB.cronMinuto).toBe("* * * * *");
    expect(COLAS_PAGOS_WEB.cronDestinatarios).toBe("30 4 * * *");
    expect(COLAS_PAGOS_WEB.zonaHoraria).toBe("America/Lima");
    for (const cola of [
      COLAS_PAGOS_WEB.devoluciones,
      COLAS_PAGOS_WEB.correos,
      COLAS_PAGOS_WEB.destinatarios,
    ]) {
      expect(cola.options).toEqual({ policy: "exclusive", retryLimit: 0 });
    }
  });
});
