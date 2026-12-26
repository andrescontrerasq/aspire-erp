import { describe, expect, it } from "vitest";
import {
  montoParaLiberar,
  planDeLiberacion,
  validarLiberacionImportacion,
  type ImportacionPorLiberar,
} from ".";
import type { Rol } from "../acceso";
import type { QuienLibera } from "../compras";

// docs/modulos/importaciones.md, sección 4 e IM-P6 (alternativa elegida por Andrés el 2026-12-19):
// el monto es el FOB en soles; hasta S/ 5,000 la tabla de compras; arriba, dos personas de
// gerencia distintas en cualquier orden (IM-46, 2026-12-19); si lo creó el admin, basta una.
// Nadie libera lo suyo.
const POLITICA = { limiteNivel1: "1000.00", limiteNivel2: "5000.00" };

const persona = (id: string, rol: Rol): QuienLibera => ({ id, rol });
const COMPRAS = persona("u-compras", "compras");
const OPERACIONES = persona("u-hermano", "operaciones");
const OTRO_OPERACIONES = persona("u-operaciones-2", "operaciones");
const ANDRES = persona("u-andres", "admin");
const GERENTE = persona("u-gerente", "gerente");
const OTRO_GERENTE = persona("u-gerente-2", "gerente");
const ENCARGADA = persona("u-encargada", "encargada");

function expediente(
  creador: QuienLibera,
  fobSoles: string,
  liberaron: QuienLibera[] = [],
  estado: ImportacionPorLiberar["estado"] = "por_liberar",
): ImportacionPorLiberar {
  const plan = planDeLiberacion(fobSoles, POLITICA, creador.rol);
  return {
    estado,
    creadoPor: creador.id,
    creadoPorRol: creador.rol,
    tramo: plan.tramo,
    nivelesRequeridos: plan.niveles,
    liberaciones: liberaron.map((p, i) => ({ nivel: i + 1, usuarioId: p.id, rol: p.rol })),
  };
}

const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });

describe("montoParaLiberar (FOB en soles al TC del día del envío)", () => {
  it("IM-37: FOB USD 2,000.00 con TC 3.760 → S/ 7,520.00", () => {
    const lineas = [
      { cantidad: 200, fobUnitario: "4.00" },
      { cantidad: 100, fobUnitario: "9.00" },
      { cantidad: 300, fobUnitario: "1.00" },
    ];
    expect(montoParaLiberar(lineas, "USD", "3.760")).toBe("7520.00");
  });

  it("en soles es la suma de las líneas", () => {
    expect(montoParaLiberar([{ cantidad: 3, fobUnitario: "10.005" }], "PEN", null)).toBe("30.02");
  });
});

describe("planDeLiberacion", () => {
  it.each([
    ["1000.00", "compras", { tramo: "compras", niveles: 1 }],
    ["1000.01", "compras", { tramo: "compras", niveles: 2 }],
    ["5000.00", "operaciones", { tramo: "compras", niveles: 2 }],
    ["5000.01", "compras", { tramo: "gerencia", niveles: 2 }],
    ["7520.00", "operaciones", { tramo: "gerencia", niveles: 2 }],
    ["7520.00", "admin", { tramo: "gerencia", niveles: 1 }],
  ] as const)("S/ %s creado por %s → %o", (monto, rol, esperado) => {
    expect(planDeLiberacion(monto, POLITICA, rol)).toEqual(esperado);
  });
});

describe("hasta S/ 5,000: la tabla de compras", () => {
  it("1 liberación de operaciones si lo creó compras", () => {
    expect(validarLiberacionImportacion(expediente(COMPRAS, "800.00"), OPERACIONES)).toEqual({
      nivel: 1,
      completa: true,
    });
  });

  it("2 liberaciones: operaciones primero y luego gerencia", () => {
    const exp = expediente(COMPRAS, "3000.00");
    expect(() => validarLiberacionImportacion(exp, GERENTE)).toThrow(
      codigo("NIVEL_ES_DE_OPERACIONES"),
    );
    expect(
      validarLiberacionImportacion(expediente(COMPRAS, "3000.00", [OPERACIONES]), GERENTE),
    ).toEqual({ nivel: 2, completa: true });
  });

  it("nadie libera lo suyo", () => {
    expect(() =>
      validarLiberacionImportacion(expediente(OPERACIONES, "800.00"), OPERACIONES),
    ).toThrow(codigo("LIBERA_SU_PROPIA_COMPRA"));
    expect(
      validarLiberacionImportacion(expediente(OPERACIONES, "800.00"), OTRO_OPERACIONES),
    ).toEqual({ nivel: 1, completa: true });
  });
});

describe("más de S/ 5,000: admin y gerente en cualquier orden", () => {
  it("IM-37: creado por compras: operaciones no libera en este tramo", () => {
    const exp = expediente(COMPRAS, "7520.00");
    expect(exp.nivelesRequeridos).toBe(2);
    expect(() => validarLiberacionImportacion(exp, OPERACIONES)).toThrow(
      codigo("TRAMO_DE_GERENCIA"),
    );
    expect(validarLiberacionImportacion(exp, ANDRES)).toEqual({ nivel: 1, completa: false });
    expect(validarLiberacionImportacion(expediente(COMPRAS, "7520.00", [ANDRES]), GERENTE)).toEqual(
      { nivel: 2, completa: true },
    );
  });

  it("IM-43: creado por operaciones: primero el gerente y luego el admin; el mismo gerente no", () => {
    expect(validarLiberacionImportacion(expediente(OPERACIONES, "7520.00"), GERENTE)).toEqual({
      nivel: 1,
      completa: false,
    });
    const conGerente = expediente(OPERACIONES, "7520.00", [GERENTE]);
    expect(() => validarLiberacionImportacion(conGerente, GERENTE)).toThrow(codigo("YA_LIBERO"));
    expect(validarLiberacionImportacion(conGerente, ANDRES)).toEqual({ nivel: 2, completa: true });
  });

  it("IM-46: creado por compras: dos personas de gerencia distintas, aunque sean dos gerentes", () => {
    const exp = expediente(COMPRAS, "7520.00");
    expect(validarLiberacionImportacion(exp, GERENTE)).toEqual({ nivel: 1, completa: false });
    const conGerente = expediente(COMPRAS, "7520.00", [GERENTE]);
    expect(() => validarLiberacionImportacion(conGerente, GERENTE)).toThrow(codigo("YA_LIBERO"));
    expect(validarLiberacionImportacion(conGerente, OTRO_GERENTE)).toEqual({
      nivel: 2,
      completa: true,
    });
  });

  it("IM-46: quien creó el expediente no cuenta, aunque sea de gerencia", () => {
    const exp = expediente(GERENTE, "7520.00");
    expect(exp.nivelesRequeridos).toBe(2);
    expect(() => validarLiberacionImportacion(exp, GERENTE)).toThrow(
      codigo("LIBERA_SU_PROPIA_COMPRA"),
    );
    expect(validarLiberacionImportacion(exp, ANDRES)).toEqual({ nivel: 1, completa: false });
  });

  it("IM-44: creado por el admin: 1 liberación, solo el gerente; el admin no libera lo suyo", () => {
    const exp = expediente(ANDRES, "7520.00");
    expect(exp.nivelesRequeridos).toBe(1);
    expect(() => validarLiberacionImportacion(exp, ANDRES)).toThrow(
      codigo("LIBERA_SU_PROPIA_COMPRA"),
    );
    expect(() => validarLiberacionImportacion(exp, OPERACIONES)).toThrow(
      codigo("TRAMO_DE_GERENCIA"),
    );
    expect(validarLiberacionImportacion(exp, GERENTE)).toEqual({ nivel: 1, completa: true });
  });

  it("si lo creó el admin, basta otra persona de gerencia que no lo creó", () => {
    const exp = expediente(ANDRES, "7520.00");
    expect(validarLiberacionImportacion(exp, persona("u-admin-2", "admin"))).toEqual({
      nivel: 1,
      completa: true,
    });
  });

  it("un rol que no libera compras tampoco libera importaciones", () => {
    expect(() => validarLiberacionImportacion(expediente(COMPRAS, "7520.00"), ENCARGADA)).toThrow(
      codigo("ROL_NO_LIBERA"),
    );
  });

  it("completa la liberación, no admite otra", () => {
    const completo = expediente(COMPRAS, "7520.00", [ANDRES, GERENTE]);
    expect(() => validarLiberacionImportacion(completo, OTRO_GERENTE)).toThrow(
      codigo("NO_ESTA_POR_LIBERAR"),
    );
    expect(() =>
      validarLiberacionImportacion(expediente(COMPRAS, "7520.00", [], "emitida"), ANDRES),
    ).toThrow(codigo("NO_ESTA_POR_LIBERAR"));
  });
});
