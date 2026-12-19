import { describe, expect, it } from "vitest";
import { hojasAsistencia, horaEnLima, horasMinutos } from "./excel";
import { resumenDelMes } from "./reglas";
import type { AsistenciaDeTrabajador } from "./servicio";

describe("Excel de asistencia", () => {
  it("formatea minutos como h:mm", () => {
    expect(horasMinutos(0)).toBe("0:00");
    expect(horasMinutos(65)).toBe("1:05");
    expect(horasMinutos(495)).toBe("8:15");
  });

  it("muestra la hora en Lima", () => {
    expect(horaEnLima(new Date("2026-12-01T13:57:00Z"))).toBe("08:57");
  });

  it("arma el resumen y el detalle con los mismos números", () => {
    const dia = {
      trabajadorId: "t1",
      dia: "2026-12-01",
      estado: "trabajado" as const,
      minutosProgramados: 495,
      minutosTrabajados: 540,
      tardanzaMinutos: 12,
      salidaAnticipadaMinutos: 0,
      extraMinutos: 45,
      feriadoMinutos: 0,
      diaExtra: false,
      otraTienda: false,
      extraAutorizada: true,
      marcas: [
        {
          trabajadorId: "t1",
          tipo: "entrada" as const,
          hora: new Date("2026-12-01T14:12:00Z"),
          localId: "l1",
        },
        {
          trabajadorId: "t1",
          tipo: "salida" as const,
          hora: new Date("2026-12-02T00:00:00Z"),
          localId: "l1",
        },
      ],
    };
    const fila: AsistenciaDeTrabajador = {
      trabajadorId: "t1",
      nombres: "Ana Pérez",
      dias: [dia],
      resumen: resumenDelMes([dia]),
    };
    const [resumen, detalle] = hojasAsistencia([fila], { l1: "TDA1" });
    expect(resumen?.filas[1]).toEqual([
      "Ana Pérez",
      1,
      1,
      0,
      1,
      12,
      0,
      "9:00",
      "0:45",
      "0:00",
      "0:00",
      0,
      0,
      0,
      0,
    ]);
    expect(detalle?.filas[1]?.slice(0, 4)).toEqual([
      "Ana Pérez",
      "2026-12-01",
      "Trabajó",
      "E 09:12 TDA1, S 19:00 TDA1",
    ]);
    expect(detalle?.filas[1]?.[9]).toBe("Sí");
  });
});
