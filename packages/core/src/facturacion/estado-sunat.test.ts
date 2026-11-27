import { describe, expect, it } from "vitest";
import { siguienteEstadoSunat, type EstadoSunat } from ".";

// docs/modulos/facturacion.md, sección 4: el estado solo avanza.
// pendiente → enviado → aceptado | observado | rechazado; aceptado u observado → de_baja.
// Si el proveedor valida en el acto (OSE), se puede pasar de pendiente directo a la respuesta.

describe("siguienteEstadoSunat · lo que vale", () => {
  it("de pendiente a enviado o directo a la respuesta", () => {
    for (const nuevo of ["enviado", "aceptado", "observado", "rechazado"] as const) {
      expect(siguienteEstadoSunat("pendiente", nuevo)).toBe(nuevo);
    }
  });

  it("de enviado a la respuesta", () => {
    for (const nuevo of ["aceptado", "observado", "rechazado"] as const) {
      expect(siguienteEstadoSunat("enviado", nuevo)).toBe(nuevo);
    }
  });

  it("aceptado u observado pasan a de baja cuando se acepta la baja", () => {
    expect(siguienteEstadoSunat("aceptado", "de_baja")).toBe("de_baja");
    expect(siguienteEstadoSunat("observado", "de_baja")).toBe("de_baja");
  });

  it("repetir el mismo estado no es error: una consulta puede devolver lo que ya se sabía", () => {
    const todos: EstadoSunat[] = [
      "pendiente",
      "enviado",
      "aceptado",
      "observado",
      "rechazado",
      "de_baja",
    ];
    for (const estado of todos) {
      expect(siguienteEstadoSunat(estado, estado)).toBe(estado);
    }
  });
});

describe("siguienteEstadoSunat · lo que no vale", () => {
  it("no se vuelve atrás", () => {
    expect(() => siguienteEstadoSunat("enviado", "pendiente")).toThrow(
      expect.objectContaining({ codigo: "TRANSICION_SUNAT_INVALIDA" }),
    );
    expect(() => siguienteEstadoSunat("aceptado", "enviado")).toThrow(
      expect.objectContaining({ codigo: "TRANSICION_SUNAT_INVALIDA" }),
    );
  });

  it("una respuesta de SUNAT no cambia por otra", () => {
    expect(() => siguienteEstadoSunat("aceptado", "rechazado")).toThrow(
      expect.objectContaining({ codigo: "TRANSICION_SUNAT_INVALIDA" }),
    );
    expect(() => siguienteEstadoSunat("rechazado", "aceptado")).toThrow(
      expect.objectContaining({ codigo: "TRANSICION_SUNAT_INVALIDA" }),
    );
    expect(() => siguienteEstadoSunat("observado", "aceptado")).toThrow(
      expect.objectContaining({ codigo: "TRANSICION_SUNAT_INVALIDA" }),
    );
  });

  it("no se da de baja lo que SUNAT no aceptó", () => {
    for (const actual of ["pendiente", "enviado", "rechazado"] as const) {
      expect(() => siguienteEstadoSunat(actual, "de_baja")).toThrow(
        expect.objectContaining({ codigo: "TRANSICION_SUNAT_INVALIDA" }),
      );
    }
  });

  it("rechazado y de baja son finales", () => {
    for (const nuevo of ["pendiente", "enviado", "aceptado", "observado"] as const) {
      expect(() => siguienteEstadoSunat("rechazado", nuevo)).toThrow(
        expect.objectContaining({ codigo: "TRANSICION_SUNAT_INVALIDA" }),
      );
      expect(() => siguienteEstadoSunat("de_baja", nuevo)).toThrow(
        expect.objectContaining({ codigo: "TRANSICION_SUNAT_INVALIDA" }),
      );
    }
  });
});
