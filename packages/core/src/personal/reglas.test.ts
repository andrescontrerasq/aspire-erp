// Casos aprobados de docs/modulos/trabajador.md (sección 7, aprobada el 2026-12-17). Ana,
// vendedora de TDA1: lunes a sábado 10:00–19:00 con 60 minutos de refrigerio (8 h); domingo
// descanso. Tolerancia 10 minutos. Lunes 2026-12-14.
import { describe, expect, it } from "vitest";
import {
  calcularDia,
  resumenDelMes,
  tipoDeMarca,
  validarCorreccion,
  validarHorarioDia,
  validarMarca,
  refrigerioPorDefecto,
  type DiaProgramado,
  type MarcaEfectiva,
} from "./reglas";

const LUNES = "2026-12-14";
const hora = (h: string, dia = LUNES) => new Date(`${dia}T${h.length === 5 ? `${h}:00` : h}-05:00`);
const TURNO: DiaProgramado = {
  tipo: "turno",
  entrada: "10:00",
  salida: "19:00",
  refrigerioMinutos: 60,
  localId: "tda1",
};
const marcas = (...pares: ["entrada" | "salida", string][]): MarcaEfectiva[] =>
  pares.map(([tipo, h]) => ({ tipo, hora: hora(h), localId: "tda1" }));
const dia = (ms: MarcaEfectiva[], cambios: Partial<Parameters<typeof calcularDia>[0]> = {}) =>
  calcularDia({
    dia: LUNES,
    programado: TURNO,
    marcas: ms,
    esFeriado: false,
    terminado: true,
    ...cambios,
  });

function codigo(f: () => unknown): string | undefined {
  try {
    f();
  } catch (e) {
    return (e as { codigo?: string }).codigo;
  }
  return undefined;
}

describe("7.1 marcación", () => {
  it("AS-01 y AS-03: sin entrada abierta es entrada; con una abierta, salida", () => {
    expect(tipoDeMarca([])).toBe("entrada");
    expect(tipoDeMarca(marcas(["entrada", "09:55"]))).toBe("salida");
    expect(tipoDeMarca(marcas(["entrada", "09:55"], ["salida", "13:00"]))).toBe("entrada");
  });

  it("AS-02: otra marca a menos de 2 minutos se rechaza", () => {
    const base = { vinculo: "planilla" as const, fechaCese: null, ultimaMarca: hora("09:55") };
    expect(codigo(() => validarMarca({ ...base, ahora: hora("09:56") }))).toBe("MARCA_REPETIDA");
    expect(codigo(() => validarMarca({ ...base, ahora: hora("09:57") }))).toBeUndefined();
  });

  it("AS-07: cesada el 13 no marca el 14; el mismo día del cese sí", () => {
    const base = { vinculo: "planilla" as const, ultimaMarca: null };
    expect(
      codigo(() => validarMarca({ ...base, fechaCese: "2026-12-13", ahora: hora("09:55") })),
    ).toBe("TRABAJADOR_CESADO");
    expect(
      codigo(() => validarMarca({ ...base, fechaCese: "2026-12-14", ahora: hora("09:55") })),
    ).toBeUndefined();
  });

  it("AS-08: honorarios no marca asistencia", () => {
    expect(
      codigo(() =>
        validarMarca({
          vinculo: "honorarios",
          fechaCese: null,
          ultimaMarca: null,
          ahora: hora("09:55"),
        }),
      ),
    ).toBe("NO_MARCA_ASISTENCIA");
  });

  it("AS-09: marca en otra tienda: se acepta y el día lo dice", () => {
    const r = dia([
      { tipo: "entrada", hora: hora("10:00"), localId: "tda2" },
      { tipo: "salida", hora: hora("19:00"), localId: "tda2" },
    ]);
    expect(r.otraTienda).toBe(true);
    expect(r.minutosTrabajados).toBe(480);
  });
});

describe("horario", () => {
  it("no cruza la medianoche y el refrigerio por defecto es 45 en turnos de más de 6 h", () => {
    expect(
      codigo(() => validarHorarioDia({ entrada: "19:00", salida: "10:00", refrigerioMinutos: 0 })),
    ).toBe("HORARIO_INVALIDO");
    expect(
      codigo(() =>
        validarHorarioDia({ entrada: "10:00", salida: "15:00", refrigerioMinutos: 300 }),
      ),
    ).toBe("HORARIO_INVALIDO");
    expect(
      codigo(() => validarHorarioDia({ entrada: "10:00", salida: "19:00", refrigerioMinutos: 60 })),
    ).toBeUndefined();
    expect(refrigerioPorDefecto("10:00", "19:00")).toBe(45);
    expect(refrigerioPorDefecto("10:00", "16:00")).toBe(0);
    expect(refrigerioPorDefecto("10:00", "16:01")).toBe(45);
  });
});

describe("7.2 cálculo del día", () => {
  it("AS-11: 9:55 a 19:05 son 8 h 10 min, sin tardanza ni extra", () => {
    expect(dia(marcas(["entrada", "09:55"], ["salida", "19:05"]))).toMatchObject({
      estado: "trabajado",
      minutosProgramados: 480,
      minutosTrabajados: 490,
      tardanzaMinutos: 0,
      salidaAnticipadaMinutos: 0,
      extraMinutos: 0,
    });
  });

  it("AS-12 a AS-14: tolerancia de 10 minutos; pasada, cuenta desde la entrada", () => {
    const tarde = (h: string) => dia(marcas(["entrada", h], ["salida", "19:00"])).tardanzaMinutos;
    expect(tarde("10:10:00")).toBe(0);
    expect(tarde("10:10:30")).toBe(11);
    expect(tarde("10:25")).toBe(25);
  });

  it("AS-15: salida anticipada de 30 minutos", () => {
    expect(dia(marcas(["entrada", "10:00"], ["salida", "18:30"]))).toMatchObject({
      salidaAnticipadaMinutos: 30,
      minutosTrabajados: 450,
    });
  });

  it("AS-16: dos tramos suman 8 h y no se descuenta refrigerio", () => {
    const r = dia(
      marcas(["entrada", "10:00"], ["salida", "13:00"], ["entrada", "14:00"], ["salida", "19:00"]),
    );
    expect(r.minutosTrabajados).toBe(480);
  });

  it("AS-17 y AS-18: extra solo si pasa de 30 minutos", () => {
    expect(dia(marcas(["entrada", "10:00"], ["salida", "19:45"])).extraMinutos).toBe(45);
    const r = dia(marcas(["entrada", "10:00"], ["salida", "19:25"]));
    expect(r.extraMinutos).toBe(0);
    expect(r.minutosTrabajados).toBe(505);
  });

  it("AS-19: sin marcas en un día con horario es falta, cuando el día terminó", () => {
    expect(dia([]).estado).toBe("falta");
    expect(dia([], { terminado: false }).estado).toBe("pendiente");
  });

  it("AS-20 y AS-21: descanso y vacaciones no son falta", () => {
    expect(dia([], { programado: { tipo: "descanso" } }).estado).toBe("descanso");
    expect(dia([], { programado: { tipo: "vacaciones" } }).estado).toBe("vacaciones");
    expect(dia([], { programado: { tipo: "licencia", conGoce: true } }).estado).toBe("licencia");
  });

  it("AS-22: entrada sin salida no suma horas hasta corregir", () => {
    expect(dia(marcas(["entrada", "10:00"]))).toMatchObject({
      estado: "sin_salida",
      minutosTrabajados: 0,
    });
  });

  it("AS-23: turno de 5 horas sin refrigerio", () => {
    const r = dia(marcas(["entrada", "10:00"], ["salida", "15:00"]), {
      programado: { ...TURNO, salida: "15:00", refrigerioMinutos: 0 },
    });
    expect(r).toMatchObject({
      minutosProgramados: 300,
      minutosTrabajados: 300,
      salidaAnticipadaMinutos: 0,
    });
  });

  it("AS-24: 8 h trabajadas en feriado", () => {
    const r = calcularDia({
      dia: "2026-12-25",
      programado: TURNO,
      marcas: [
        { tipo: "entrada", hora: hora("10:00", "2026-12-25"), localId: "tda1" },
        { tipo: "salida", hora: hora("19:00", "2026-12-25"), localId: "tda1" },
      ],
      esFeriado: true,
      terminado: true,
    });
    expect(r.feriadoMinutos).toBe(480);
  });

  it("AS-25: domingo sin horario es día extra: todo lo trabajado es extra", () => {
    const r = dia(marcas(["entrada", "10:00"], ["salida", "14:00"]), {
      programado: { tipo: "descanso" },
    });
    expect(r).toMatchObject({
      estado: "trabajado",
      diaExtra: true,
      minutosTrabajados: 240,
      extraMinutos: 240,
    });
    const sinHorario = dia(marcas(["entrada", "10:00"], ["salida", "17:00"]), { programado: null });
    // 7 h con 45 de refrigerio por defecto.
    expect(sinHorario).toMatchObject({ diaExtra: true, minutosTrabajados: 375, extraMinutos: 375 });
  });
});

describe("7.3 correcciones", () => {
  const base = {
    actorUsuarioId: "encargada",
    trabajadorUsuarioId: "ana",
    dia: "2026-12-14",
    esAdmin: false,
    motivo: "Olvidó marcar",
  };

  it("AS-26: la encargada corrige con motivo", () => {
    expect(
      codigo(() => validarCorreccion({ ...base, ahora: hora("09:00", "2026-12-15") })),
    ).toBeUndefined();
    expect(
      codigo(() =>
        validarCorreccion({ ...base, motivo: "  ", ahora: hora("09:00", "2026-12-15") }),
      ),
    ).toBe("MOTIVO_OBLIGATORIO");
  });

  it("AS-27: nadie corrige su propia asistencia", () => {
    expect(
      codigo(() =>
        validarCorreccion({
          ...base,
          trabajadorUsuarioId: "encargada",
          ahora: hora("09:00", "2026-12-15"),
        }),
      ),
    ).toBe("NO_SE_CORRIGE_LA_PROPIA");
  });

  it("AS-29: diciembre se corrige hasta el 5 de enero; después solo el admin", () => {
    expect(
      codigo(() => validarCorreccion({ ...base, ahora: hora("23:00", "2027-01-05") })),
    ).toBeUndefined();
    expect(codigo(() => validarCorreccion({ ...base, ahora: hora("09:00", "2027-01-06") }))).toBe(
      "MES_CERRADO",
    );
    expect(
      codigo(() =>
        validarCorreccion({ ...base, esAdmin: true, ahora: hora("09:00", "2027-01-06") }),
      ),
    ).toBeUndefined();
  });
});

describe("resumen del mes", () => {
  it("suma días, faltas, tardanzas, horas, extra autorizada y feriados", () => {
    const d1 = dia(marcas(["entrada", "10:25"], ["salida", "19:45"]));
    const r = resumenDelMes([
      { ...d1, extraAutorizada: true },
      { ...dia([]), extraAutorizada: null },
      { ...dia([], { programado: { tipo: "vacaciones" } }), extraAutorizada: null },
      {
        ...dia(marcas(["entrada", "10:00"], ["salida", "19:00"]), { esFeriado: true }),
        extraAutorizada: null,
      },
      { ...dia(marcas(["entrada", "10:00"])), extraAutorizada: null },
    ]);
    expect(r).toEqual({
      diasProgramados: 4,
      diasTrabajados: 2,
      faltas: 1,
      tardanzas: 1,
      tardanzaMinutos: 25,
      salidaAnticipadaMinutos: 0,
      minutosTrabajados: 500 + 480,
      extraAutorizadaMinutos: 0,
      extraPorAutorizarMinutos: 0,
      feriadoMinutos: 480,
      vacaciones: 1,
      licencias: 0,
      sinSalida: 1,
      diasExtra: 0,
    });
  });
});
