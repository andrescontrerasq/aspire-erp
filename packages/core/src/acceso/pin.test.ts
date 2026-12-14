import { describe, expect, it } from "vitest";
import { intentarPin, intentarPinEnCaja, type EstadoIntentos } from ".";

// docs/modulos/pos.md, sección 7: 5 PIN erróneos seguidos bloquean el PIN de esa persona
// 15 minutos; desde el 2026-12-13, en esa caja (tabla pin_intento).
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

// Bloqueo del PIN por caja (pos.md, sección 7, casos PC-1 a PC-6; aprobado el 2026-12-13). El
// servicio lee y guarda el estado de la fila (aprobador, caja); esta regla dice qué se guarda y
// cuándo hay que avisar.
describe("intentarPinEnCaja", () => {
  const comun = { solicitanteId: "ana", localId: "tda2", ahora: AHORA };

  it("PC-1: los errados 1 a 4 suman y no bloquean ni avisan", () => {
    let estado = LIMPIO;
    for (let i = 1; i <= 4; i++) {
      const r = intentarPinEnCaja({ ...comun, estado, coincide: false });
      expect(r).toEqual({
        resultado: "incorrecto",
        estado: { intentosFallidos: i, bloqueadoHasta: null },
        guardar: true,
        bloqueo: null,
      });
      estado = r.estado;
    }
  });

  it("PC-2: el 5.º errado bloquea 15 minutos y devuelve el bloqueo a avisar", () => {
    expect(
      intentarPinEnCaja({
        ...comun,
        estado: { intentosFallidos: 4, bloqueadoHasta: null },
        coincide: false,
      }),
    ).toEqual({
      resultado: "bloqueado",
      estado: { intentosFallidos: 5, bloqueadoHasta: minutos(15) },
      guardar: true,
      bloqueo: { bloqueadoEn: AHORA, solicitadoPor: "ana", localId: "tda2" },
    });
  });

  it("PC-2: fuera de caja el bloqueo va sin tienda", () => {
    const r = intentarPinEnCaja({
      ...comun,
      localId: null,
      estado: { intentosFallidos: 4, bloqueadoHasta: null },
      coincide: false,
    });
    expect(r.bloqueo).toEqual({ bloqueadoEn: AHORA, solicitadoPor: "ana", localId: null });
  });

  it("PC-4: bloqueado, ni el correcto ni un errado cambian algo ni crean otro aviso", () => {
    const bloqueado: EstadoIntentos = { intentosFallidos: 5, bloqueadoHasta: minutos(15) };
    for (const coincide of [true, false]) {
      expect(
        intentarPinEnCaja({ ...comun, estado: bloqueado, coincide, ahora: minutos(10) }),
      ).toEqual({ resultado: "bloqueado", estado: bloqueado, guardar: false, bloqueo: null });
    }
  });

  it("PC-5: el correcto reinicia el contador (de esa fila)", () => {
    expect(
      intentarPinEnCaja({
        ...comun,
        estado: { intentosFallidos: 4, bloqueadoHasta: null },
        coincide: true,
      }),
    ).toEqual({ resultado: "correcto", estado: LIMPIO, guardar: true, bloqueo: null });
  });

  it("PC-6: pasados los 15 minutos, el correcto aprueba y un errado cuenta desde 1", () => {
    const bloqueado: EstadoIntentos = { intentosFallidos: 5, bloqueadoHasta: minutos(15) };
    expect(
      intentarPinEnCaja({ ...comun, estado: bloqueado, coincide: true, ahora: minutos(15) }),
    ).toMatchObject({ resultado: "correcto", estado: LIMPIO, bloqueo: null });
    expect(
      intentarPinEnCaja({ ...comun, estado: bloqueado, coincide: false, ahora: minutos(15) }),
    ).toMatchObject({
      resultado: "incorrecto",
      estado: { intentosFallidos: 1, bloqueadoHasta: null },
      bloqueo: null,
    });
  });
});
