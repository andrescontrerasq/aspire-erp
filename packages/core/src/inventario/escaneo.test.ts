import { describe, expect, it } from "vitest";
import { procesarDeteccion, type UltimaDeteccion } from "./escaneo";

// ADR 0011: la cámara ve el mismo código en muchos cuadros seguidos.
const EAN = "7751234567908";
const OTRO = "2900000000018";

/** Pasa una secuencia de detecciones [código, ms] y devuelve las que sumaron. */
function sumadas(detecciones: [string, number][], pausaMs = 1000): string[] {
  let ultima: UltimaDeteccion | null = null;
  const sumas: string[] = [];
  for (const [codigo, ahora] of detecciones) {
    const r = procesarDeteccion(ultima, codigo, ahora, pausaMs);
    ultima = r.ultima;
    if (r.suma) sumas.push(`${codigo}@${String(ahora)}`);
  }
  return sumas;
}

describe("procesarDeteccion", () => {
  it("el mismo código en cuadros seguidos suma una sola vez, aunque siga en cuadro mucho rato", () => {
    // Un cuadro cada 200 ms durante 3 s, sin apartar la cámara.
    const quieto = Array.from({ length: 16 }, (_, i): [string, number] => [EAN, i * 200]);
    expect(sumadas(quieto)).toEqual([`${EAN}@0`]);
  });

  it("si el código deja de verse la pausa y vuelve, es otra unidad", () => {
    expect(
      sumadas([
        [EAN, 0],
        [EAN, 200],
        // Se aparta la cámara 1 s y se apunta a otra camiseta igual.
        [EAN, 1200],
        [EAN, 1400],
      ]),
    ).toEqual([`${EAN}@0`, `${EAN}@1200`]);
  });

  it("si vuelve antes de la pausa, no suma (un cuadro perdido no es otra unidad)", () => {
    expect(
      sumadas([
        [EAN, 0],
        [EAN, 900],
      ]),
    ).toEqual([`${EAN}@0`]);
  });

  it("un código distinto suma de inmediato", () => {
    expect(
      sumadas([
        [EAN, 0],
        [OTRO, 100],
        [EAN, 200],
      ]),
    ).toEqual([`${EAN}@0`, `${OTRO}@100`, `${EAN}@200`]);
  });

  it("ignora códigos vacíos y espacios", () => {
    expect(
      sumadas([
        ["  ", 0],
        [` ${EAN} `, 100],
        [EAN, 300],
      ]),
    ).toEqual([` ${EAN} @100`]);
  });
});
