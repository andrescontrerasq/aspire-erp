import { describe, expect, it } from "vitest";
import { repartirEfectivoAlCerrar, validarApertura } from ".";

// docs/modulos/pos.md, secciones 4 y 10, y la revisión (punto 20): S/ 100.00 fijo por caja.

describe("validarApertura", () => {
  it("con S/ 100.00 contados: sin observación ni diferencia", () => {
    expect(validarApertura({ fondoFijo: "100.00", contado: "100.00", observacion: null })).toEqual({
      diferencia: "0.00",
    });
  });

  it("con S/ 90.00 contados: pide observación", () => {
    for (const observacion of [null, "", "   "]) {
      expect(() => validarApertura({ fondoFijo: "100.00", contado: "90.00", observacion })).toThrow(
        expect.objectContaining({ codigo: "OBSERVACION_REQUERIDA" }),
      );
    }
  });

  it("con S/ 90.00 y observación: registra la diferencia", () => {
    expect(
      validarApertura({
        fondoFijo: "100.00",
        contado: "90.00",
        observacion: "El turno anterior dejó 90",
      }),
    ).toEqual({ diferencia: "-10.00" });
  });

  it("un monto contado negativo no es válido", () => {
    expect(() =>
      validarApertura({ fondoFijo: "100.00", contado: "-1.00", observacion: "x" }),
    ).toThrow(expect.objectContaining({ codigo: "MONTO_INVALIDO" }));
  });
});

describe("repartirEfectivoAlCerrar", () => {
  it("con S/ 640.00 contados: quedan S/ 100.00 y van S/ 540.00 a bóveda", () => {
    expect(repartirEfectivoAlCerrar({ fondoFijo: "100.00", contadoEfectivo: "640.00" })).toEqual({
      fondoQueda: "100.00",
      retiroBoveda: "540.00",
      faltaFondo: false,
    });
  });

  it("con S/ 100.00 justos: no hay retiro", () => {
    expect(repartirEfectivoAlCerrar({ fondoFijo: "100.00", contadoEfectivo: "100.00" })).toEqual({
      fondoQueda: "100.00",
      retiroBoveda: "0.00",
      faltaFondo: false,
    });
  });

  it("con S/ 80.00 contados: queda todo y se anota que falta fondo", () => {
    expect(repartirEfectivoAlCerrar({ fondoFijo: "100.00", contadoEfectivo: "80.00" })).toEqual({
      fondoQueda: "80.00",
      retiroBoveda: "0.00",
      faltaFondo: true,
    });
  });
});
