import { describe, expect, it } from "vitest";
import {
  anchoFila,
  capacidadNombre,
  distribuirEnFilas,
  esquemaFormatoEtiqueta,
  type FormatoEtiqueta,
} from ".";

// docs/modulos/catalogo.md, sección 8 y decisión 12: rollos de varias columnas.

/** El rollo de Aspire: 3 + 50 + 4 + 50 + 3 = 110 mm, etiquetas de 50 × 38. */
const ASPIRE: FormatoEtiqueta = {
  anchoMm: 50,
  altoMm: 38,
  columnas: 2,
  margenMm: 3,
  separacionMm: 4,
};

/** Lo que había antes de esta decisión: una etiqueta por fila, sin márgenes. */
const UNA_COLUMNA: FormatoEtiqueta = {
  anchoMm: 50,
  altoMm: 25,
  columnas: 1,
  margenMm: 0,
  separacionMm: 0,
};

function error(formato: Partial<FormatoEtiqueta>): string | undefined {
  const r = esquemaFormatoEtiqueta.safeParse({ ...ASPIRE, ...formato });
  return r.success ? undefined : r.error.issues[0]?.message;
}

describe("anchoFila", () => {
  it("el rollo de Aspire mide 110 mm", () => {
    expect(anchoFila(ASPIRE)).toBe(110);
  });

  it("una columna sin margen mide lo que la etiqueta", () => {
    expect(anchoFila(UNA_COLUMNA)).toBe(50);
  });

  it("suma márgenes y separaciones con decimales sin ruido", () => {
    // 2 × 2.5 + 3 × 30 + 2 × 1.5 = 98
    expect(
      anchoFila({ ...ASPIRE, anchoMm: 30, columnas: 3, margenMm: 2.5, separacionMm: 1.5 }),
    ).toBe(98);
    // 2 × 0.1 + 2 × 20 + 0.2 = 40.4 (sin redondear, en float da 40.400000000000006)
    expect(
      anchoFila({ ...ASPIRE, anchoMm: 20, columnas: 2, margenMm: 0.1, separacionMm: 0.2 }),
    ).toBe(40.4);
  });
});

describe("esquemaFormatoEtiqueta", () => {
  it("acepta el rollo de Aspire y el de una columna", () => {
    expect(error({})).toBeUndefined();
    expect(esquemaFormatoEtiqueta.safeParse(UNA_COLUMNA).success).toBe(true);
  });

  it("sigue validando el tamaño de cada etiqueta", () => {
    expect(error({ anchoMm: 19 })).toBe("El ancho de la etiqueta va de 20 a 110 mm.");
  });

  it.each([0, 5, 1.5])("rechaza %s columnas", (columnas) => {
    expect(error({ columnas })).toBe("Las columnas van de 1 a 4.");
  });

  it.each([
    [{ margenMm: -1 }, "El margen izquierdo va de 0 a 20 mm."],
    [{ margenMm: 21 }, "El margen izquierdo va de 0 a 20 mm."],
    [{ margenMm: 2.55 }, "El margen izquierdo va en mm con hasta un decimal."],
    [{ separacionMm: -0.5 }, "La separación entre columnas va de 0 a 20 mm."],
    [{ separacionMm: 21 }, "La separación entre columnas va de 0 a 20 mm."],
    [{ separacionMm: 3.25 }, "La separación entre columnas va en mm con hasta un decimal."],
  ])("rechaza %o", (cambio, mensaje) => {
    expect(error(cambio)).toBe(mensaje);
  });

  it("acepta una fila de 118 mm justos y rechaza una de 120", () => {
    // 2 × 3 + 2 × 54 + 4 = 118
    expect(error({ anchoMm: 54 })).toBeUndefined();
    // 2 × 3 + 2 × 55 + 4 = 120
    expect(error({ anchoMm: 55 })).toBe(
      "La fila mide 120 mm y la impresora acepta hasta 118 mm: revisa el ancho, las columnas, el margen y la separación.",
    );
  });
});

describe("distribuirEnFilas", () => {
  it("dos columnas: 5 etiquetas ocupan 3 filas y la última queda con un hueco", () => {
    expect(distribuirEnFilas(["a", "b", "c", "d", "e"], 2)).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["e", null],
    ]);
  });

  it("un número par llena todas las filas", () => {
    expect(distribuirEnFilas(["a", "b", "c", "d"], 2)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("una columna: una etiqueta por fila", () => {
    expect(distribuirEnFilas(["a", "b"], 1)).toEqual([["a"], ["b"]]);
  });

  it("tres columnas con 4 etiquetas", () => {
    expect(distribuirEnFilas([1, 2, 3, 4], 3)).toEqual([
      [1, 2, 3],
      [4, null, null],
    ]);
  });

  it("sin etiquetas no hay filas", () => {
    expect(distribuirEnFilas([], 2)).toEqual([]);
  });
});

describe("nombre corto en el rollo de Aspire", () => {
  it("50 × 38 mm: 22 caracteres por línea y 2 líneas", () => {
    expect(capacidadNombre(ASPIRE)).toEqual({ caracteres: 22, lineas: 2 });
  });
});
