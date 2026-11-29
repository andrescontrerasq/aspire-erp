import { describe, expect, it } from "vitest";
import { LimiteDeSolicitudes } from "./limite";

describe("LimiteDeSolicitudes", () => {
  it("permite hasta el máximo y rechaza la siguiente, con cuánto esperar", () => {
    const l = new LimiteDeSolicitudes(60_000);
    for (let i = 0; i < 3; i++) expect(l.intentar("a", 3, 1000).permitido).toBe(true);
    const r = l.intentar("a", 3, 11_000);
    expect(r.permitido).toBe(false);
    expect(r.reintentarEnSegundos).toBe(50);
  });

  it("cada clave tiene su propia cuenta", () => {
    const l = new LimiteDeSolicitudes();
    expect(l.intentar("a", 1, 0).permitido).toBe(true);
    expect(l.intentar("b", 1, 0).permitido).toBe(true);
    expect(l.intentar("a", 1, 0).permitido).toBe(false);
  });

  it("al terminar la ventana (60 s exactos) vuelve a permitir", () => {
    const l = new LimiteDeSolicitudes(60_000);
    l.intentar("a", 1, 0);
    expect(l.intentar("a", 1, 59_999).permitido).toBe(false);
    expect(l.intentar("a", 1, 60_000).permitido).toBe(true);
  });
});
