// Casos aprobados de docs/modulos/inicio.md, sección 3 (IN-01 a IN-09, 2026-12-11).
import { describe, expect, it } from "vitest";
import {
  rangoHoy,
  rangoMes,
  rangoMesAnterior,
  rangoSemanaPasada,
  resumenVentas,
  variacionPorcentual,
} from "./indicadores";

const lima = (fechaHora: string) => new Date(`${fechaHora}-05:00`);
// Jueves 2026-12-10 a las 15:00 de Lima.
const AHORA = lima("2026-12-10T15:00:00");
const HOY = rangoHoy(AHORA);

const venta = (total: string, emitidaEn: Date, anulada = false) => ({ total, emitidaEn, anulada });
const nota = (total: string, emitidaEn: Date) => ({ total, emitidaEn });

describe("rangos en hora de Lima", () => {
  it("hoy va de las 00:00 de Lima hasta ahora", () => {
    expect(HOY).toEqual({ desde: lima("2026-12-10T00:00:00"), hasta: AHORA });
  });
  it("la semana pasada es el mismo día hasta la misma hora", () => {
    expect(rangoSemanaPasada(AHORA)).toEqual({
      desde: lima("2026-12-03T00:00:00"),
      hasta: lima("2026-12-03T15:00:00"),
    });
  });
});

describe("resumen de ventas", () => {
  it("IN-01 venta, devolución de una venta de ayer, neta, tickets y promedio", () => {
    const r = resumenVentas(
      [venta("100.00", lima("2026-12-10T09:00:00")), venta("59.90", lima("2026-12-10T11:00:00"))],
      [nota("30.00", lima("2026-12-10T12:00:00"))],
      HOY,
    );
    expect(r).toEqual({
      venta: "159.90",
      devoluciones: "30.00",
      neta: "129.90",
      tickets: 2,
      ticketPromedio: "79.95",
    });
  });

  it("IN-02 una venta anulada no suma ni es devolución", () => {
    const r = resumenVentas(
      [
        venta("80.00", lima("2026-12-10T09:00:00"), true),
        venta("20.00", lima("2026-12-10T10:00:00")),
      ],
      [],
      HOY,
    );
    expect(r).toMatchObject({ venta: "20.00", devoluciones: "0.00", neta: "20.00", tickets: 1 });
  });

  it("IN-03 el límite del día es medianoche de Lima (05:00 UTC)", () => {
    const r = resumenVentas(
      [
        venta("10.00", new Date("2026-12-10T04:59:59Z")),
        venta("20.00", new Date("2026-12-10T05:00:00Z")),
      ],
      [],
      HOY,
    );
    expect(r).toMatchObject({ venta: "20.00", tickets: 1 });
  });

  it("IN-04 se compara con el jueves pasado hasta la misma hora: +25 %", () => {
    const semana = rangoSemanaPasada(AHORA);
    const pasadas = [
      venta("400.00", lima("2026-12-03T10:00:00")),
      venta("300.00", lima("2026-12-03T16:00:00")),
    ];
    const anterior = resumenVentas(pasadas, [], semana);
    expect(anterior.venta).toBe("400.00");
    expect(variacionPorcentual("500.00", anterior.venta)).toBe("25.0");
    expect(variacionPorcentual("300.00", "400.00")).toBe("-25.0");
  });

  it("IN-05 sin ventas la semana pasada no hay comparación", () => {
    expect(variacionPorcentual("500.00", "0.00")).toBeNull();
  });

  it("IN-06 sin ventas hoy: cero y sin promedio", () => {
    expect(resumenVentas([], [], HOY)).toEqual({
      venta: "0.00",
      devoluciones: "0.00",
      neta: "0.00",
      tickets: 0,
      ticketPromedio: null,
    });
  });

  it("IN-08 cuenta la fecha de la venta, no la del pedido", () => {
    // La venta por chat se emite al confirmar el pago: su `emitidaEn` es hoy.
    const r = resumenVentas([venta("69.90", lima("2026-12-10T08:00:00"))], [], HOY);
    expect(r.venta).toBe("69.90");
  });

  it("IN-09 el promedio se redondea a 2 decimales, medio hacia arriba", () => {
    const r = resumenVentas(
      [
        venta("10.00", lima("2026-12-10T08:00:00")),
        venta("10.00", lima("2026-12-10T08:10:00")),
        venta("10.01", lima("2026-12-10T08:20:00")),
      ],
      [],
      HOY,
    );
    expect(r.ticketPromedio).toBe("10.00"); // 30.01 / 3 = 10.0033…
    const r2 = resumenVentas(
      [venta("0.05", lima("2026-12-10T08:00:00")), venta("0.00", lima("2026-12-10T08:10:00"))],
      [],
      HOY,
    );
    expect(r2.ticketPromedio).toBe("0.03"); // 0.025 → 0.03
  });
});

describe("IN-07 venta del mes contra el mismo tramo del mes anterior", () => {
  it("el 31 de marzo se compara con todo febrero", () => {
    const ahora = lima("2027-03-31T15:00:00");
    expect(rangoMes(ahora)).toEqual({ desde: lima("2027-03-01T00:00:00"), hasta: ahora });
    expect(rangoMesAnterior(ahora)).toEqual({
      desde: lima("2027-02-01T00:00:00"),
      hasta: lima("2027-03-01T00:00:00"),
    });
  });
  it("el 10 de diciembre a las 15:00 se compara con el 1 al 10 de noviembre a las 15:00", () => {
    expect(rangoMesAnterior(AHORA)).toEqual({
      desde: lima("2026-11-01T00:00:00"),
      hasta: lima("2026-11-10T15:00:00"),
    });
  });
  it("en enero, el mes anterior es diciembre del año pasado", () => {
    expect(rangoMesAnterior(lima("2027-01-05T09:30:00"))).toEqual({
      desde: lima("2026-12-01T00:00:00"),
      hasta: lima("2026-12-05T09:30:00"),
    });
  });
});
