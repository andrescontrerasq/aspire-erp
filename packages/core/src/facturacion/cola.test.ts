import { describe, expect, it } from "vitest";
import { accionDelWorker } from "./cola";

describe("accionDelWorker", () => {
  it("termina cuando no queda nada por hacer", () => {
    expect(accionDelWorker({ tipo: "nada" })).toEqual({ tipo: "terminar" });
  });

  it("vuelve a encolar con la espera del reintento, en segundos", () => {
    expect(accionDelWorker({ tipo: "reintentar", esperaMs: 30_000 })).toEqual({
      tipo: "encolar",
      esperaSegundos: 30,
    });
  });

  it("redondea la espera hacia arriba para no adelantarse", () => {
    expect(accionDelWorker({ tipo: "consultar", esperaMs: 1_001 })).toEqual({
      tipo: "encolar",
      esperaSegundos: 2,
    });
  });

  it("consulta la baja con su espera", () => {
    expect(accionDelWorker({ tipo: "consultar_baja", esperaMs: 60_000 })).toEqual({
      tipo: "encolar",
      esperaSegundos: 60,
    });
  });

  it("da de baja enseguida después de emitir", () => {
    expect(accionDelWorker({ tipo: "dar_de_baja" })).toEqual({
      tipo: "encolar",
      esperaSegundos: 0,
    });
  });

  it("si la caja no envió porque la cola está pausada, termina (revisión 2026-12-23)", () => {
    expect(accionDelWorker({ tipo: "cola_pausada" })).toEqual({ tipo: "terminar" });
  });

  it("si otro proceso lo tiene, lo intenta de nuevo en 10 s", () => {
    expect(accionDelWorker({ tipo: "ocupado" })).toEqual({ tipo: "encolar", esperaSegundos: 10 });
  });

  it.each([
    "corregir",
    "fuera_de_plazo",
    "intentos_agotados",
    "correlativo_usado",
    "baja_rechazada",
  ] as const)("detenido por %s: alerta y no vuelve a encolar", (motivo) => {
    expect(accionDelWorker({ tipo: "detenido", motivo })).toEqual({ tipo: "alertar", motivo });
  });

  it("un fallo de cuenta o configuración pausa la cola", () => {
    expect(accionDelWorker({ tipo: "detenido", motivo: "pausar_cola" })).toEqual({
      tipo: "pausar",
      motivo: "pausar_cola",
    });
  });
});
