import { describe, expect, it } from "vitest";
import { siguienteIntento } from "./reintentos";

const ahora = new Date("2026-12-14T15:00:00Z");

describe("siguienteIntento", () => {
  it.each([
    [1, 1],
    [2, 5],
    [3, 15],
    [4, 60],
  ])("tras el intento %i espera %i minutos", (intentos, minutos) => {
    expect(siguienteIntento(intentos, ahora)).toEqual({
      estado: "pendiente",
      proximoIntentoEn: new Date(ahora.getTime() + minutos * 60_000),
    });
  });
  it("tras el quinto intento queda fallido", () => {
    expect(siguienteIntento(5, ahora)).toEqual({ estado: "fallido" });
    expect(siguienteIntento(9, ahora)).toEqual({ estado: "fallido" });
  });
  it("un conteo inválido queda fallido", () => {
    expect(siguienteIntento(0, ahora)).toEqual({ estado: "fallido" });
    expect(siguienteIntento(1.5, ahora)).toEqual({ estado: "fallido" });
  });
});
