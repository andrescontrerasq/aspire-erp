import { describe, expect, it } from "vitest";
import {
  fechaEsperadaInforme,
  reconciliacionAtrasada,
  tokenAtrasado,
  totalDiferencias,
  validarInformeReconciliacion,
} from "./reglas-reconciliacion";

// Lima es UTC−5 todo el año: las 06:00 de Lima son las 11:00 UTC.
const lima = (fechaHora: string) => new Date(`${fechaHora}-05:00`);

function codigo(f: () => void): string | undefined {
  try {
    f();
    return undefined;
  } catch (e) {
    return (e as { codigo?: string }).codigo;
  }
}

describe("fecha esperada del informe (sección 8.1)", () => {
  it("antes de las 06:00 de Lima se espera el del día anterior", () => {
    expect(fechaEsperadaInforme(lima("2026-12-10T05:59:59"))).toBe("2026-12-09");
  });
  it("desde las 06:00 de Lima, el del mismo día", () => {
    expect(fechaEsperadaInforme(lima("2026-12-10T06:00:00"))).toBe("2026-12-10");
    expect(fechaEsperadaInforme(lima("2026-12-10T23:59:00"))).toBe("2026-12-10");
  });
  it("cruza el cambio de mes y de año", () => {
    expect(fechaEsperadaInforme(lima("2027-01-01T02:00:00"))).toBe("2026-12-31");
  });
});

describe("¿la reconciliación no corrió? (caso 3 y 4)", () => {
  it("último del 9: a las 05:59 del 10 no avisa; a las 06:00 sí", () => {
    expect(reconciliacionAtrasada("2026-12-09", lima("2026-12-10T05:59:00"))).toBe(false);
    expect(reconciliacionAtrasada("2026-12-09", lima("2026-12-10T06:00:00"))).toBe(true);
  });
  it("con el informe del día, no avisa", () => {
    expect(reconciliacionAtrasada("2026-12-10", lima("2026-12-10T12:00:00"))).toBe(false);
  });
  it("sin ningún informe no avisa a ninguna hora", () => {
    expect(reconciliacionAtrasada(null, lima("2026-12-10T12:00:00"))).toBe(false);
    expect(reconciliacionAtrasada(null, lima("2026-12-10T03:00:00"))).toBe(false);
  });
});

describe("«no corrió» por token (caso 8, 2026-12-11)", () => {
  const ahora = lima("2026-12-10T12:00:00");
  it("con informes, sigue la fecha esperada", () => {
    const creadoEn = lima("2026-11-01T10:00:00");
    expect(tokenAtrasado({ ultimaFecha: "2026-12-09", creadoEn }, ahora)).toBe(true);
    expect(tokenAtrasado({ ultimaFecha: "2026-12-10", creadoEn }, ahora)).toBe(false);
  });
  it("sin informes, avisa solo si el token se creó hace más de un día", () => {
    expect(tokenAtrasado({ ultimaFecha: null, creadoEn: lima("2026-12-09T12:00:01") }, ahora)).toBe(
      false,
    );
    expect(tokenAtrasado({ ultimaFecha: null, creadoEn: lima("2026-12-09T12:00:00") }, ahora)).toBe(
      true,
    );
  });
});

describe("validación del informe (caso 6)", () => {
  const ahora = lima("2026-12-10T03:05:00");
  it("acepta el informe de hoy y uno atrasado", () => {
    expect(
      codigo(() =>
        validarInformeReconciliacion(
          { fecha: "2026-12-10", corrioEn: lima("2026-12-10T03:00:00") },
          ahora,
        ),
      ),
    ).toBeUndefined();
    expect(
      codigo(() =>
        validarInformeReconciliacion(
          { fecha: "2026-12-01", corrioEn: lima("2026-12-01T03:00:00") },
          ahora,
        ),
      ),
    ).toBeUndefined();
  });
  it("rechaza la fecha de mañana en Lima (aunque en UTC ya sea mañana)", () => {
    // 23:00 de Lima del 9 = 04:00 UTC del 10: «hoy» es el 9.
    const noche = lima("2026-12-09T23:00:00");
    expect(
      codigo(() => validarInformeReconciliacion({ fecha: "2026-12-10", corrioEn: noche }, noche)),
    ).toBe("RECONCILIACION_INVALIDA");
  });
  it("tolera 5 minutos de reloj adelantado, no más", () => {
    const en = (min: number) => new Date(ahora.getTime() + min * 60_000);
    expect(
      codigo(() => validarInformeReconciliacion({ fecha: "2026-12-10", corrioEn: en(5) }, ahora)),
    ).toBeUndefined();
    expect(
      codigo(() => validarInformeReconciliacion({ fecha: "2026-12-10", corrioEn: en(6) }, ahora)),
    ).toBe("RECONCILIACION_INVALIDA");
  });
});

it("total de diferencias", () => {
  expect(totalDiferencias({ producto: 1, precio: 2, disponibilidad: 0, tarifa_envio: 0 })).toBe(3);
});
