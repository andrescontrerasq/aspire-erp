import { describe, expect, it } from "vitest";
import { repartirEfectivoAlCerrar, retiroDelCierre, validarApertura } from ".";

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

// Reporte de cierre (pos.md, puntos 45 a 49): el retiro a bóveda se vuelve a calcular con lo
// guardado. Un turno cerrado siempre tiene su fila de efectivo en el arqueo (`cerrarTurno` guarda
// una por medio); si falta, es un dato roto y no se inventa un retiro de S/ 0 − fondo.
describe("retiroDelCierre", () => {
  it("con S/ 640.00 de efectivo contado y S/ 100.00 que quedan: S/ 540.00 a bóveda", () => {
    const arqueo = [
      { medio: "yape" as const, contado: "120.00" },
      { medio: "efectivo" as const, contado: "640.00" },
    ];
    expect(retiroDelCierre(arqueo, "100.00")).toBe("540.00");
  });

  it("con S/ 80.00 contados que quedan todos (falta fondo): no hay retiro", () => {
    expect(retiroDelCierre([{ medio: "efectivo", contado: "80.00" }], "80.00")).toBe("0.00");
  });

  it("sin la fila de efectivo en el arqueo: error, no un retiro inventado", () => {
    expect(() => retiroDelCierre([{ medio: "yape", contado: "120.00" }], "100.00")).toThrow(
      expect.objectContaining({ codigo: "INVARIANTE_ROTA" }),
    );
  });
});
