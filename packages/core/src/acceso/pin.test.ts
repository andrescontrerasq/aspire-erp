import { describe, expect, it } from "vitest";
import { intentarPin, type EstadoIntentos } from ".";

// docs/modulos/pos.md, sección 7: 5 PIN erróneos seguidos bloquean el PIN de esa persona
// 15 minutos (pendiente del paso 3; las columnas pin_intentos_fallidos y pin_bloqueado_hasta
// ya existen).
const AHORA = new Date("2026-11-20T15:00:00Z");
const minutos = (n: number) => new Date(AHORA.getTime() + n * 60_000);
const LIMPIO: EstadoIntentos = { intentosFallidos: 0, bloqueadoHasta: null };

describe("intentarPin", () => {
  it("correcto: aprueba y reinicia el contador", () => {
    expect(
      intentarPin({
        estado: { intentosFallidos: 3, bloqueadoHasta: null },
        coincide: true,
        ahora: AHORA,
      }),
    ).toEqual({
      resultado: "correcto",
      estado: LIMPIO,
      seBloqueo: false,
    });
  });

  it("erróneo: suma un fallo", () => {
    expect(intentarPin({ estado: LIMPIO, coincide: false, ahora: AHORA })).toEqual({
      resultado: "incorrecto",
      estado: { intentosFallidos: 1, bloqueadoHasta: null },
      seBloqueo: false,
    });
  });

  it("el quinto erróneo seguido bloquea 15 minutos", () => {
    expect(
      intentarPin({
        estado: { intentosFallidos: 4, bloqueadoHasta: null },
        coincide: false,
        ahora: AHORA,
      }),
    ).toEqual({
      resultado: "bloqueado",
      estado: { intentosFallidos: 5, bloqueadoHasta: minutos(15) },
      seBloqueo: true,
    });
  });

  it("bloqueado aunque ahora sea el correcto, y el estado no cambia", () => {
    const bloqueado: EstadoIntentos = { intentosFallidos: 5, bloqueadoHasta: minutos(15) };
    for (const coincide of [true, false]) {
      expect(intentarPin({ estado: bloqueado, coincide, ahora: minutos(14) })).toEqual({
        resultado: "bloqueado",
        estado: bloqueado,
        seBloqueo: false,
      });
    }
  });

  it("a los 15 minutos se desbloquea: el correcto aprueba y el erróneo cuenta desde 1", () => {
    const bloqueado: EstadoIntentos = { intentosFallidos: 5, bloqueadoHasta: minutos(15) };
    expect(intentarPin({ estado: bloqueado, coincide: true, ahora: minutos(15) })).toMatchObject({
      resultado: "correcto",
      estado: LIMPIO,
    });
    expect(intentarPin({ estado: bloqueado, coincide: false, ahora: minutos(15) })).toMatchObject({
      resultado: "incorrecto",
      estado: { intentosFallidos: 1, bloqueadoHasta: null },
    });
  });
});
