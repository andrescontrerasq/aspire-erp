import { describe, expect, it } from "vitest";
import { diasDeVigencia, vigenciaCupon } from "./lecturas";
import { limitesVigencia } from "./uso";

describe("diasDeVigencia (lo que muestra el formulario al editar)", () => {
  it("devuelve los días de Lima, ambos inclusive, aunque el fin se guarde exclusivo", () => {
    const guardado = limitesVigencia("2027-01-01", "2027-01-31");
    expect(guardado.vigenteHasta?.toISOString()).toBe("2027-02-01T05:00:00.000Z");
    expect(diasDeVigencia(guardado)).toEqual({ desde: "2027-01-01", hasta: "2027-01-31" });
  });

  it("sin límites devuelve nulos", () => {
    expect(diasDeVigencia({ vigenteDesde: null, vigenteHasta: null })).toEqual({
      desde: null,
      hasta: null,
    });
  });
});

describe("vigenciaCupon (el filtro de la lista)", () => {
  const enero = limitesVigencia("2027-01-01", "2027-01-31");

  it("antes del inicio: por empezar", () => {
    expect(vigenciaCupon(enero, new Date("2027-01-01T04:59:59Z"))).toBe("por_empezar");
  });

  it("del primer al último día: vigente", () => {
    expect(vigenciaCupon(enero, new Date("2027-01-01T05:00:00Z"))).toBe("vigente");
    expect(vigenciaCupon(enero, new Date("2027-02-01T04:59:59Z"))).toBe("vigente");
  });

  it("desde el día siguiente al último: vencido", () => {
    expect(vigenciaCupon(enero, new Date("2027-02-01T05:00:00Z"))).toBe("vencido");
  });

  it("sin límites siempre está vigente", () => {
    expect(vigenciaCupon({ vigenteDesde: null, vigenteHasta: null }, new Date())).toBe("vigente");
  });
});
