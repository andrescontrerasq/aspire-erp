import { describe, expect, it } from "vitest";
import { ErrorDeNegocio, esErrorDeNegocio, exigir } from ".";

describe("ErrorDeNegocio", () => {
  it("conserva código, mensaje y causa", () => {
    const causa = new Error("origen");
    const error = new ErrorDeNegocio("STOCK_INSUFICIENTE", "No hay stock suficiente", {
      cause: causa,
    });

    expect(error.codigo).toBe("STOCK_INSUFICIENTE");
    expect(error.message).toBe("No hay stock suficiente");
    expect(error.cause).toBe(causa);
    expect(error).toBeInstanceOf(Error);
  });

  it("se distingue de un error común", () => {
    expect(esErrorDeNegocio(new ErrorDeNegocio("X", "x"))).toBe(true);
    expect(esErrorDeNegocio(new Error("x"))).toBe(false);
    expect(esErrorDeNegocio("x")).toBe(false);
  });
});

describe("exigir", () => {
  it("devuelve el valor tal cual, también si es '0', '' o 0", () => {
    expect(exigir("0.000000", "falta")).toBe("0.000000");
    expect(exigir("", "falta")).toBe("");
    expect(exigir(0, "falta")).toBe(0);
  });

  it("lanza INVARIANTE_ROTA con el mensaje si falta el valor", () => {
    expect(() => exigir(undefined, "Falta el costo de la salida.")).toThrow(
      expect.objectContaining({
        codigo: "INVARIANTE_ROTA",
        message: "Falta el costo de la salida.",
      }) as Error,
    );
    expect(() => exigir(null, "falta")).toThrow(ErrorDeNegocio);
  });
});
