// Avisos de facturación en el encabezado y la cola pausada (docs/modulos/facturacion.md, sección 8,
// puntos 4 y 5; entrega E2b). Reglas puras.
import { describe, expect, it } from "vitest";
import { inicioPorRevisar, sigueDetenido, textoPorRevisar } from "./avisos";

describe("inicioPorRevisar: los últimos 30 días", () => {
  const ahora = new Date("2026-11-28T15:00:00.000Z");

  it("empieza exactamente 30 días antes", () => {
    expect(inicioPorRevisar(ahora)).toEqual(new Date("2026-10-29T15:00:00.000Z"));
  });

  it("no depende del día de Lima: son 30 × 24 horas", () => {
    const medianoche = new Date("2026-11-28T05:00:00.000Z"); // 00:00 en Lima
    expect(ahora.getTime() - inicioPorRevisar(ahora).getTime()).toBe(30 * 24 * 3600 * 1000);
    expect(medianoche.getTime() - inicioPorRevisar(medianoche).getTime()).toBe(
      30 * 24 * 3600 * 1000,
    );
  });
});

describe("textoPorRevisar", () => {
  it("sin comprobantes por revisar no hay aviso", () => {
    expect(textoPorRevisar(0)).toBeNull();
  });

  it("uno, en singular", () => {
    expect(textoPorRevisar(1)).toBe("1 comprobante por revisar");
  });

  it("varios, en plural", () => {
    expect(textoPorRevisar(2)).toBe("2 comprobantes por revisar");
    expect(textoPorRevisar(37)).toBe("37 comprobantes por revisar");
  });

  it("más de 99 se resume para no romper el encabezado", () => {
    expect(textoPorRevisar(99)).toBe("99 comprobantes por revisar");
    expect(textoPorRevisar(100)).toBe("Más de 99 comprobantes por revisar");
  });
});

describe("sigueDetenido: qué detenciones esperan un reintento manual", () => {
  const intento = new Date("2026-11-28T15:00:00.000Z"); // 10:00 en Lima
  const antes = new Date("2026-11-28T14:00:00.000Z");
  const despues = new Date("2026-11-28T15:30:00.000Z");

  it("sin detención no está detenido", () => {
    expect(sigueDetenido({ motivo: null, intentoEn: intento }, null)).toBe(false);
    expect(sigueDetenido({ motivo: null, intentoEn: intento }, despues)).toBe(false);
  });

  it("detenido por la cuenta y la cola nunca se reanudó: sigue detenido", () => {
    expect(sigueDetenido({ motivo: "pausar_cola", intentoEn: intento }, null)).toBe(true);
  });

  it("detenido por la cuenta y la cola se reanudó después: vuelve solo (Andrés, 2026-11-28)", () => {
    expect(sigueDetenido({ motivo: "pausar_cola", intentoEn: intento }, despues)).toBe(false);
  });

  it("detenido por la cuenta en el mismo instante en que se reanudó: vuelve", () => {
    expect(sigueDetenido({ motivo: "pausar_cola", intentoEn: intento }, intento)).toBe(false);
  });

  it("detenido por la cuenta después de reanudar (la cuenta sigue mal): sigue detenido", () => {
    expect(sigueDetenido({ motivo: "pausar_cola", intentoEn: intento }, antes)).toBe(true);
  });

  it("un defecto del documento no vuelve al reanudar: espera el reintento manual", () => {
    for (const motivo of [
      "corregir",
      "fuera_de_plazo",
      "intentos_agotados",
      "correlativo_usado",
      "baja_rechazada",
    ] as const) {
      expect(sigueDetenido({ motivo, intentoEn: intento }, despues)).toBe(true);
    }
  });
});
