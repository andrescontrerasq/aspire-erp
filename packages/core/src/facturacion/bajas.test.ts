import { describe, expect, it } from "vitest";
import { planDeBajas, type ComprobantePorBaja } from ".";

// docs/modulos/facturacion.md, sección 6. Comprobantes de ventas anuladas (`por_dar_de_baja`):
// - Boleta aceptada → resumen diario de su fecha de emisión. Factura aceptada → comunicación de
//   baja de su fecha. Observado cuenta como aceptado.
// - Pendiente o enviado: se espera la respuesta. Rechazado o ya de baja: no hay nada que informar.
// - Fuera del plazo de baja, o de un mes anterior al de hoy: nota de crédito.
// El plazo (7 días aquí) es un dato: el vigente se confirma con el contador (pregunta 2).

const HOY = "2026-11-26";
const OPCIONES = { hoy: HOY, diasPlazoBaja: 7 };

function boleta(id: string, fechaEmision: string, cambios: Partial<ComprobantePorBaja> = {}) {
  return {
    id,
    tipo: "03",
    serie: "B001",
    fechaEmision,
    estadoSunat: "aceptado",
    porDarDeBaja: true,
    ...cambios,
  } satisfies ComprobantePorBaja;
}

function factura(id: string, fechaEmision: string, cambios: Partial<ComprobantePorBaja> = {}) {
  return boleta(id, fechaEmision, { tipo: "01", serie: "F001", ...cambios });
}

const VACIO = {
  resumenDiario: [],
  comunicacionBaja: [],
  conNotaCredito: [],
  esperando: [],
  noRequiere: [],
};

describe("planDeBajas · dentro del plazo", () => {
  it("las boletas van al resumen de su fecha y las facturas a la comunicación de su fecha", () => {
    expect(
      planDeBajas([boleta("b1", "2026-11-25"), factura("f1", "2026-11-24")], OPCIONES),
    ).toEqual({
      ...VACIO,
      resumenDiario: [{ fechaEmision: "2026-11-25", ids: ["b1"] }],
      comunicacionBaja: [{ fechaEmision: "2026-11-24", ids: ["f1"] }],
    });
  });

  it("un lote por fecha, de la más antigua a la más nueva", () => {
    const plan = planDeBajas(
      [boleta("b3", "2026-11-25"), boleta("b1", "2026-11-23"), boleta("b2", "2026-11-25")],
      OPCIONES,
    );
    expect(plan.resumenDiario).toEqual([
      { fechaEmision: "2026-11-23", ids: ["b1"] },
      { fechaEmision: "2026-11-25", ids: ["b3", "b2"] },
    ]);
  });

  it("observado se da de baja igual que aceptado", () => {
    expect(
      planDeBajas([factura("f1", "2026-11-25", { estadoSunat: "observado" })], OPCIONES)
        .comunicacionBaja,
    ).toEqual([{ fechaEmision: "2026-11-25", ids: ["f1"] }]);
  });

  it("el último día del plazo todavía se da de baja; el siguiente ya no", () => {
    // 2026-11-19 → 7 días antes de hoy; 2026-11-18 → 8 días.
    const plan = planDeBajas([factura("f7", "2026-11-19"), factura("f8", "2026-11-18")], OPCIONES);
    expect(plan.comunicacionBaja).toEqual([{ fechaEmision: "2026-11-19", ids: ["f7"] }]);
    expect(plan.conNotaCredito).toEqual(["f8"]);
  });
});

describe("planDeBajas · nota de crédito", () => {
  it("fuera del plazo", () => {
    expect(planDeBajas([boleta("b1", "2026-11-10")], OPCIONES).conNotaCredito).toEqual(["b1"]);
  });

  it("de un mes anterior, aunque esté dentro del plazo (el mes ya se declaró)", () => {
    expect(
      planDeBajas([boleta("b1", "2026-10-31")], { hoy: "2026-11-01", diasPlazoBaja: 7 }),
    ).toEqual({ ...VACIO, conNotaCredito: ["b1"] });
  });
});

describe("planDeBajas · nada que hacer todavía", () => {
  it("pendiente o enviado: se espera la respuesta de SUNAT", () => {
    const plan = planDeBajas(
      [
        boleta("b1", "2026-11-25", { estadoSunat: "pendiente" }),
        factura("f1", "2026-11-25", { estadoSunat: "enviado" }),
      ],
      OPCIONES,
    );
    expect(plan).toEqual({ ...VACIO, esperando: ["b1", "f1"] });
  });

  it("rechazado o ya de baja: no requiere nada", () => {
    const plan = planDeBajas(
      [
        boleta("b1", "2026-11-25", { estadoSunat: "rechazado" }),
        factura("f1", "2026-11-25", { estadoSunat: "de_baja" }),
      ],
      OPCIONES,
    );
    expect(plan).toEqual({ ...VACIO, noRequiere: ["b1", "f1"] });
  });

  it("los que no están por dar de baja no se tocan", () => {
    expect(planDeBajas([boleta("b1", "2026-11-25", { porDarDeBaja: false })], OPCIONES)).toEqual(
      VACIO,
    );
  });
});
