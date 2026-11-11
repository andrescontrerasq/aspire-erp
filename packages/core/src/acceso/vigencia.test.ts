import { describe, expect, it } from "vitest";
import { estaVigente } from ".";

// vigenteHasta es una fecha de calendario de Lima (America/Lima, UTC−5 todo el año):
// el usuario puede entrar hasta las 23:59 de ese día, hora de Lima.
describe("estaVigente", () => {
  it("sin fecha de fin, siempre está vigente", () => {
    expect(estaVigente(null, new Date("2030-01-01T12:00:00Z"))).toBe(true);
  });

  it("vence ayer → no está vigente", () => {
    expect(estaVigente("2026-11-10", new Date("2026-11-11T15:00:00Z"))).toBe(false);
  });

  it("vence hoy → sigue vigente todo el día", () => {
    expect(estaVigente("2026-11-11", new Date("2026-11-11T15:00:00Z"))).toBe(true);
  });

  it("vence mañana → está vigente", () => {
    expect(estaVigente("2026-11-12", new Date("2026-11-11T15:00:00Z"))).toBe(true);
  });

  it("a las 23:30 de Lima del último día sigue vigente, aunque en UTC ya sea el día siguiente", () => {
    // 2026-11-12T04:30Z = 2026-11-11 23:30 en Lima
    expect(estaVigente("2026-11-11", new Date("2026-11-12T04:30:00Z"))).toBe(true);
  });

  it("a las 00:00 de Lima del día siguiente ya no está vigente", () => {
    // 2026-11-12T05:00Z = 2026-11-12 00:00 en Lima
    expect(estaVigente("2026-11-11", new Date("2026-11-12T05:00:00Z"))).toBe(false);
  });

  it("rechaza una fecha mal escrita en lugar de dejar entrar", () => {
    expect(() => estaVigente("11/11/2026", new Date("2026-11-11T15:00:00Z"))).toThrow();
  });
});
