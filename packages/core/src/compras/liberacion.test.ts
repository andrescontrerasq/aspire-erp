import { describe, expect, it } from "vitest";
import {
  nivelesRequeridos,
  validarLiberacion,
  validarRechazo,
  type CompraPorLiberar,
  type QuienLibera,
} from ".";
import type { Rol } from "../acceso";

// docs/modulos/compras.md, sección 5 («Liberación por monto»).
const POLITICA = { limiteNivel1: "1000.00", limiteNivel2: "5000.00" };

const persona = (id: string, rol: Rol): QuienLibera => ({ id, rol });
const COMPRAS = persona("u-compras", "compras");
const HERMANO = persona("u-hermano", "operaciones");
const OTRO_OPERACIONES = persona("u-operaciones-2", "operaciones");
const ANDRES = persona("u-andres", "admin");
const GERENTE = persona("u-gerente", "gerente");
const ENCARGADA = persona("u-encargada", "encargada");

function compra(
  creador: QuienLibera,
  niveles: 1 | 2 | 3,
  liberaron: QuienLibera[] = [],
  estado: CompraPorLiberar["estado"] = "por_liberar",
): CompraPorLiberar {
  return {
    estado,
    creadoPor: creador.id,
    creadoPorRol: creador.rol,
    nivelesRequeridos: niveles,
    liberaciones: liberaron.map((p, i) => ({ nivel: i + 1, usuarioId: p.id })),
  };
}

const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });

describe("nivelesRequeridos (según el total con IGV)", () => {
  it.each([
    ["0.01", 1],
    ["1000.00", 1],
    ["1000.01", 2],
    ["5000.00", 2],
    ["5000.01", 3],
    ["250000.00", 3],
  ])("una compra de S/ %s necesita %i liberación(es)", (total, niveles) => {
    expect(nivelesRequeridos(total, POLITICA)).toBe(niveles);
  });

  it("usa los límites de la política vigente, no valores fijos", () => {
    const otra = { limiteNivel1: "2000.00", limiteNivel2: "10000.00" };
    expect(nivelesRequeridos("1500.00", otra)).toBe(1);
    expect(nivelesRequeridos("10000.01", otra)).toBe(3);
  });

  it.each(["0.00", "-10.00"])("rechaza un total de S/ %s", (total) => {
    expect(() => nivelesRequeridos(total, POLITICA)).toThrow(codigo("TOTAL_INVALIDO"));
  });

  it.each([
    { limiteNivel1: "5000.00", limiteNivel2: "5000.00" },
    { limiteNivel1: "5000.00", limiteNivel2: "1000.00" },
    { limiteNivel1: "0.00", limiteNivel2: "1000.00" },
  ])("rechaza una política con límites mal ordenados (%o)", (politica) => {
    expect(() => nivelesRequeridos("100.00", politica)).toThrow(codigo("POLITICA_INVALIDA"));
  });
});

describe("validarLiberacion · quién da cada nivel", () => {
  it("1 liberación: la da operaciones y la compra queda liberada", () => {
    expect(validarLiberacion(compra(COMPRAS, 1), HERMANO)).toEqual({ nivel: 1, completa: true });
  });

  it("2 liberaciones: operaciones y luego alguien de gerencia (admin o gerente)", () => {
    expect(validarLiberacion(compra(COMPRAS, 2), HERMANO)).toEqual({ nivel: 1, completa: false });
    expect(validarLiberacion(compra(COMPRAS, 2, [HERMANO]), ANDRES)).toEqual({
      nivel: 2,
      completa: true,
    });
    expect(validarLiberacion(compra(COMPRAS, 2, [HERMANO]), GERENTE)).toEqual({
      nivel: 2,
      completa: true,
    });
  });

  it("3 liberaciones: operaciones y dos personas distintas de gerencia, en cualquier orden entre ellas", () => {
    expect(validarLiberacion(compra(COMPRAS, 3, [HERMANO]), ANDRES)).toEqual({
      nivel: 2,
      completa: false,
    });
    expect(validarLiberacion(compra(COMPRAS, 3, [HERMANO, ANDRES]), GERENTE)).toEqual({
      nivel: 3,
      completa: true,
    });
    expect(validarLiberacion(compra(COMPRAS, 3, [HERMANO, GERENTE]), ANDRES)).toEqual({
      nivel: 3,
      completa: true,
    });
  });

  it("operaciones no da la 2.ª ni la 3.ª, aunque sea otra persona", () => {
    expect(() => validarLiberacion(compra(COMPRAS, 2, [HERMANO]), OTRO_OPERACIONES)).toThrow(
      codigo("NIVEL_ES_DE_GERENCIA"),
    );
    expect(() =>
      validarLiberacion(compra(COMPRAS, 3, [HERMANO, ANDRES]), OTRO_OPERACIONES),
    ).toThrow(codigo("NIVEL_ES_DE_GERENCIA"));
  });

  it("gerencia no se adelanta: la 1.ª es de operaciones", () => {
    expect(() => validarLiberacion(compra(COMPRAS, 2), ANDRES)).toThrow(
      codigo("NIVEL_ES_DE_OPERACIONES"),
    );
    expect(() => validarLiberacion(compra(ANDRES, 1), GERENTE)).toThrow(
      codigo("NIVEL_ES_DE_OPERACIONES"),
    );
  });

  it("si la compra la creó operaciones, gerencia da también la 1.ª", () => {
    expect(validarLiberacion(compra(HERMANO, 1), ANDRES)).toEqual({ nivel: 1, completa: true });
    expect(validarLiberacion(compra(HERMANO, 2), GERENTE)).toEqual({ nivel: 1, completa: false });
    expect(validarLiberacion(compra(HERMANO, 2, [GERENTE]), ANDRES)).toEqual({
      nivel: 2,
      completa: true,
    });
    // Otra persona de operaciones también puede dar la 1.ª.
    expect(validarLiberacion(compra(HERMANO, 1), OTRO_OPERACIONES)).toEqual({
      nivel: 1,
      completa: true,
    });
  });

  it("compra creada por Andrés (admin): operaciones y luego el gerente", () => {
    expect(validarLiberacion(compra(ANDRES, 2), HERMANO)).toEqual({ nivel: 1, completa: false });
    expect(validarLiberacion(compra(ANDRES, 2, [HERMANO]), GERENTE)).toEqual({
      nivel: 2,
      completa: true,
    });
  });
});

describe("validarLiberacion · rechazos", () => {
  it("nadie libera la compra que creó, tenga el rol que tenga", () => {
    expect(() => validarLiberacion(compra(HERMANO, 1), HERMANO)).toThrow(
      codigo("LIBERA_SU_PROPIA_COMPRA"),
    );
    expect(() => validarLiberacion(compra(ANDRES, 2, [HERMANO]), ANDRES)).toThrow(
      codigo("LIBERA_SU_PROPIA_COMPRA"),
    );
  });

  it("nadie libera dos veces la misma compra", () => {
    expect(() => validarLiberacion(compra(HERMANO, 3, [ANDRES]), ANDRES)).toThrow(
      codigo("YA_LIBERO"),
    );
  });

  it.each([COMPRAS, ENCARGADA, persona("u-contador", "contador")])(
    "el rol $rol no libera compras",
    (quien) => {
      expect(() => validarLiberacion(compra(HERMANO, 1), quien)).toThrow(codigo("ROL_NO_LIBERA"));
    },
  );

  it.each(["borrador", "emitida", "rechazada", "anulada", "liberada"] as const)(
    "una compra en estado «%s» no se libera",
    (estado) => {
      expect(() => validarLiberacion(compra(COMPRAS, 1, [], estado), HERMANO)).toThrow(
        codigo("NO_ESTA_POR_LIBERAR"),
      );
    },
  );

  it("los niveles son los que la compra guardó al enviarse a liberación", () => {
    // Aunque hoy la política pidiera 1, esta compra entró pidiendo 2.
    expect(validarLiberacion(compra(COMPRAS, 2), HERMANO).completa).toBe(false);
  });
});

describe("validarRechazo", () => {
  it("rechaza quien podría dar la liberación que toca, con motivo", () => {
    expect(() =>
      validarRechazo(compra(COMPRAS, 2, [HERMANO]), GERENTE, "Precio muy alto"),
    ).not.toThrow();
  });

  it("exige un motivo", () => {
    expect(() => validarRechazo(compra(COMPRAS, 1), HERMANO, "  ")).toThrow(
      codigo("MOTIVO_OBLIGATORIO"),
    );
  });

  it("no rechaza quien no podría liberar ese nivel", () => {
    expect(() => validarRechazo(compra(COMPRAS, 1), COMPRAS, "No va")).toThrow(
      codigo("ROL_NO_LIBERA"),
    );
    expect(() => validarRechazo(compra(HERMANO, 1), HERMANO, "No va")).toThrow(
      codigo("LIBERA_SU_PROPIA_COMPRA"),
    );
    expect(() => validarRechazo(compra(COMPRAS, 2), ANDRES, "No va")).toThrow(
      codigo("NIVEL_ES_DE_OPERACIONES"),
    );
  });
});
