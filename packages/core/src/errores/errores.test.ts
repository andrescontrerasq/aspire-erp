import { describe, expect, it } from "vitest";
import { ErrorDeNegocio, esErrorDeNegocio } from ".";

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
