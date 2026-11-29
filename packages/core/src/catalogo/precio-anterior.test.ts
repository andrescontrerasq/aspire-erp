import { describe, expect, it } from "vitest";
import {
  calcularPrecioAnterior,
  fijarPublicadoDesde,
  type PrecioHistorico,
} from "./precio-anterior";

// docs/modulos/tienda.md, sección 4.1b (2026-11-29). El historial es el de UN SKU en la lista
// base, escala 1. `precio_anterior` alimenta el precio tachado de la web: solo puede salir un
// precio que de verdad estuvo vigente (regla de precio de referencia de INDECOPI).
const T = (dia: number) => new Date(Date.UTC(2026, 10, dia, 15, 0, 0)); // noviembre 2026

function tramo(precio: string, desde: number, hasta: number | null): PrecioHistorico {
  return { precio, vigenteDesde: T(desde), vigenteHasta: hasta === null ? null : T(hasta) };
}

describe("calcularPrecioAnterior", () => {
  it("99.90 que pasa a 79.90 devuelve '99.90'", () => {
    const historial = [tramo("99.90", 1, 10), tramo("79.90", 10, null)];
    expect(calcularPrecioAnterior(historial, "79.90")).toBe("99.90");
  });

  it("un SKU con un solo precio (nunca cambió) no tiene precio anterior", () => {
    expect(calcularPrecioAnterior([tramo("79.90", 1, null)], "79.90")).toBeNull();
  });

  it("sin historial devuelve null", () => {
    expect(calcularPrecioAnterior([], "79.90")).toBeNull();
  });

  it("si el precio subió (anterior menor que el actual) devuelve null", () => {
    const historial = [tramo("59.90", 1, 10), tramo("79.90", 10, null)];
    expect(calcularPrecioAnterior(historial, "79.90")).toBeNull();
  });

  it("si el anterior es igual al actual devuelve null", () => {
    const historial = [tramo("79.90", 1, 10), tramo("79.90", 10, null)];
    expect(calcularPrecioAnterior(historial, "79.90")).toBeNull();
  });

  it("un céntimo por encima del actual cuenta como rebaja; igual o por debajo, no", () => {
    expect(calcularPrecioAnterior([tramo("80.00", 1, 10), tramo("79.90", 10, null)], "79.90")).toBe(
      "80.00",
    );
    expect(
      calcularPrecioAnterior([tramo("79.90", 1, 10), tramo("79.90", 10, null)], "79.90"),
    ).toBeNull();
  });

  it("toma el inmediatamente anterior, no el máximo histórico", () => {
    const historial = [tramo("129.90", 1, 10), tramo("89.90", 10, 20), tramo("79.90", 20, null)];
    expect(calcularPrecioAnterior(historial, "79.90")).toBe("89.90");
  });

  it("no depende del orden en que llega el historial", () => {
    const historial = [tramo("79.90", 20, null), tramo("129.90", 1, 10), tramo("89.90", 10, 20)];
    expect(calcularPrecioAnterior(historial, "79.90")).toBe("89.90");
  });

  it("si el inmediatamente anterior es menor, no se salta al más antiguo que sí era mayor", () => {
    // 129.90 → 59.90 → 79.90: el 59.90 es el anterior y no es mayor; no se tacha el 129.90.
    const historial = [tramo("129.90", 1, 10), tramo("59.90", 10, 20), tramo("79.90", 20, null)];
    expect(calcularPrecioAnterior(historial, "79.90")).toBeNull();
  });

  it("un precio que nunca estuvo vigente (desde = hasta) no cuenta como anterior", () => {
    const historial = [tramo("99.90", 10, 10), tramo("79.90", 10, null)];
    expect(calcularPrecioAnterior(historial, "79.90")).toBeNull();
  });

  it("un tramo con 'hasta' anterior a 'desde' (dato inválido) no cuenta", () => {
    const historial = [tramo("99.90", 10, 5), tramo("79.90", 10, null)];
    expect(calcularPrecioAnterior(historial, "79.90")).toBeNull();
  });

  it("el tramo vigente (sin 'hasta') del historial nunca se toma como anterior", () => {
    // El historial incluye el vigente; el anterior es siempre un tramo cerrado.
    expect(calcularPrecioAnterior([tramo("99.90", 1, null)], "79.90")).toBeNull();
  });

  it("devuelve el texto con 2 decimales aunque la base lo traiga distinto", () => {
    const historial = [tramo("100", 1, 10), tramo("79.9", 10, null)];
    expect(calcularPrecioAnterior(historial, "79.9")).toBe("100.00");
  });
});

describe("fijarPublicadoDesde (se fija una sola vez)", () => {
  const AHORA = T(29);

  it("la primera publicación fija la fecha", () => {
    expect(fijarPublicadoDesde(null, AHORA)).toEqual(AHORA);
  });

  it("si ya tenía fecha, la conserva al republicar", () => {
    expect(fijarPublicadoDesde(T(5), AHORA)).toEqual(T(5));
  });
});
