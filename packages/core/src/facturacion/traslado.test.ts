import { describe, expect, it } from "vitest";
import { normalizarPlaca, validarTraslado, type DatosTraslado } from ".";

// docs/modulos/facturacion.md, sección 7. La forma de traslado se elige en cada transferencia:
// privada (conductor y vehículo) o pública (transportista con RUC). El peso es mayor que cero y
// el traslado no puede ser de una fecha pasada.

const HOY = "2026-11-26";
const PRIVADA: DatosTraslado = {
  modalidad: "privada",
  pesoBrutoKg: "12.5",
  fechaTraslado: HOY,
  conductor: { dni: "45678912", nombre: "Luis Quispe", licencia: "Q45678912" },
  placa: "ABC123",
};
const PUBLICA: DatosTraslado = {
  modalidad: "publica",
  pesoBrutoKg: "30",
  fechaTraslado: "2026-11-27",
  transportista: { ruc: "20601234565", razonSocial: "Courier Lima S.A.C." },
};

describe("normalizarPlaca", () => {
  it("sin guion ni espacios y en mayúsculas", () => {
    expect(normalizarPlaca("abc-123")).toBe("ABC123");
    expect(normalizarPlaca(" a1b 234 ")).toBe("A1B234");
  });
});

describe("validarTraslado · privada", () => {
  it("con conductor y placa válidos", () => {
    expect(() => validarTraslado(PRIVADA, HOY)).not.toThrow();
    expect(() => validarTraslado({ ...PRIVADA, placa: "a1b-234" }, HOY)).not.toThrow();
  });

  it("sin conductor", () => {
    expect(() => validarTraslado({ ...PRIVADA, conductor: null }, HOY)).toThrow(
      expect.objectContaining({ codigo: "CONDUCTOR_REQUERIDO" }),
    );
  });

  it("DNI del conductor de 8 dígitos", () => {
    expect(() =>
      validarTraslado({ ...PRIVADA, conductor: { ...PRIVADA.conductor!, dni: "4567891" } }, HOY),
    ).toThrow(expect.objectContaining({ codigo: "DNI_CONDUCTOR_INVALIDO" }));
  });

  it("licencia y nombre no vacíos", () => {
    expect(() =>
      validarTraslado({ ...PRIVADA, conductor: { ...PRIVADA.conductor!, licencia: " " } }, HOY),
    ).toThrow(expect.objectContaining({ codigo: "LICENCIA_REQUERIDA" }));
    expect(() =>
      validarTraslado({ ...PRIVADA, conductor: { ...PRIVADA.conductor!, nombre: "" } }, HOY),
    ).toThrow(expect.objectContaining({ codigo: "CONDUCTOR_REQUERIDO" }));
  });

  it("placa de 6 letras o números (sin contar el guion)", () => {
    for (const placa of [null, "AB123", "ABCD1234", "AB-12?"]) {
      expect(() => validarTraslado({ ...PRIVADA, placa }, HOY)).toThrow(
        expect.objectContaining({ codigo: "PLACA_INVALIDA" }),
      );
    }
  });
});

describe("validarTraslado · pública", () => {
  it("con transportista de RUC válido", () => {
    expect(() => validarTraslado(PUBLICA, HOY)).not.toThrow();
  });

  it("sin transportista o con RUC errado", () => {
    expect(() => validarTraslado({ ...PUBLICA, transportista: null }, HOY)).toThrow(
      expect.objectContaining({ codigo: "TRANSPORTISTA_REQUERIDO" }),
    );
    expect(() =>
      validarTraslado(
        { ...PUBLICA, transportista: { ruc: "20601234566", razonSocial: "Courier Lima S.A.C." } },
        HOY,
      ),
    ).toThrow(expect.objectContaining({ codigo: "RUC_TRANSPORTISTA_INVALIDO" }));
  });
});

describe("validarTraslado · peso y fecha", () => {
  it("peso mayor que cero, hasta 3 decimales", () => {
    for (const pesoBrutoKg of ["0", "-1", "abc", "1.2345"]) {
      expect(() => validarTraslado({ ...PRIVADA, pesoBrutoKg }, HOY)).toThrow(
        expect.objectContaining({ codigo: "PESO_INVALIDO" }),
      );
    }
    expect(() => validarTraslado({ ...PRIVADA, pesoBrutoKg: "0.250" }, HOY)).not.toThrow();
  });

  it("hoy o después, nunca antes", () => {
    expect(() => validarTraslado({ ...PRIVADA, fechaTraslado: "2026-11-25" }, HOY)).toThrow(
      expect.objectContaining({ codigo: "FECHA_TRASLADO_PASADA" }),
    );
  });
});
