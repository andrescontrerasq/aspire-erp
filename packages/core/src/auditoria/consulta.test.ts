import { describe, expect, it } from "vitest";
import { rangoLima } from "./consulta";

// Lima es UTC−5 todo el año: el día 11 en Lima va de 05:00Z del 11 a 05:00Z del 12.
describe("rangoLima", () => {
  it("convierte fechas de calendario de Lima a instantes UTC, con el fin exclusivo", () => {
    expect(rangoLima("2026-11-11", "2026-11-11")).toEqual({
      desde: new Date("2026-11-11T05:00:00Z"),
      hasta: new Date("2026-11-12T05:00:00Z"),
    });
  });

  it("cruza fin de mes", () => {
    expect(rangoLima("2026-11-30", "2026-11-30").hasta).toEqual(new Date("2026-12-01T05:00:00Z"));
  });

  it("sin fechas, no limita", () => {
    expect(rangoLima(null, null)).toEqual({ desde: null, hasta: null });
  });
});
