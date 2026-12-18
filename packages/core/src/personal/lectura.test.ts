import { describe, expect, it } from "vitest";
import { lecturaPersonal, tramosDeMarcas, type MarcaParaLecturaPersonal } from "./lectura";

/** Lima (UTC−5). 2026-12-14 es lunes. */
const h = (dia: string, hora: string) => new Date(`${dia}T${hora}:00-05:00`);
const marca = (
  trabajadorId: string,
  tipo: "entrada" | "salida",
  hora: Date,
  localId = "TDA1",
): MarcaParaLecturaPersonal => ({ trabajadorId, tipo, hora, localId });

describe("Análisis → Personal", () => {
  it("venta por hora-persona: S/ 300 con dos personas toda la franja da S/ 150", () => {
    const r = lecturaPersonal({
      ventas: [
        { localId: "TDA1", fecha: h("2026-12-14", "10:30"), vendedoraId: "u1", base: "300.00" },
      ],
      marcas: [
        marca("t1", "entrada", h("2026-12-14", "10:00")),
        marca("t1", "salida", h("2026-12-14", "11:00")),
        marca("t2", "entrada", h("2026-12-14", "09:55")),
        marca("t2", "salida", h("2026-12-14", "11:00")),
      ],
      trabajadores: [
        { id: "t1", nombres: "Ana", usuarioId: "u1" },
        { id: "t2", nombres: "Bea", usuarioId: null },
      ],
    });
    expect(r.franjas.find((f) => f.hora === 10)).toEqual({
      localId: "TDA1",
      diaSemana: 1,
      hora: 10,
      venta: "300.00",
      horasPersona: "2.00",
      ventaPorHoraPersona: "150.00",
    });
    // Bea entró 9:55: 5 minutos en la franja de las 9, sin venta.
    expect(r.franjas.find((f) => f.hora === 9)).toMatchObject({
      venta: "0.00",
      horasPersona: "0.08",
      ventaPorHoraPersona: "0.00",
    });
    expect(r.personas).toEqual([
      {
        trabajadorId: "t1",
        nombres: "Ana",
        minutosPresente: 60,
        ventaAtendida: "300.00",
        ventaPorHora: "300.00",
      },
      {
        trabajadorId: "t2",
        nombres: "Bea",
        minutosPresente: 65,
        ventaAtendida: "0.00",
        ventaPorHora: "0.00",
      },
    ]);
    expect(r.ventaTotal).toBe("300.00");
    expect(r.ventaSinPresencia).toBe("0.00");
  });

  it("un tramo se reparte en las horas que toca", () => {
    const r = lecturaPersonal({
      ventas: [],
      marcas: [
        marca("t1", "entrada", h("2026-12-14", "10:30")),
        marca("t1", "salida", h("2026-12-14", "12:15")),
      ],
      trabajadores: [{ id: "t1", nombres: "Ana", usuarioId: null }],
    });
    expect(r.franjas.map((f) => [f.hora, f.horasPersona])).toEqual([
      [10, "0.50"],
      [11, "1.00"],
      [12, "0.25"],
    ]);
  });

  it("sin salida no cuenta presencia; la venta sin nadie marcado se informa aparte", () => {
    const r = lecturaPersonal({
      ventas: [
        { localId: "TDA1", fecha: h("2026-12-15", "16:10"), vendedoraId: null, base: "59.90" },
      ],
      marcas: [marca("t1", "entrada", h("2026-12-15", "15:00"))],
      trabajadores: [{ id: "t1", nombres: "Ana", usuarioId: "u1" }],
    });
    expect(r.franjas).toEqual([
      {
        localId: "TDA1",
        diaSemana: 2,
        hora: 16,
        venta: "59.90",
        horasPersona: "0.00",
        ventaPorHoraPersona: null,
      },
    ]);
    expect(r.ventaSinPresencia).toBe("59.90");
    expect(r.personas).toEqual([]);
  });

  it("una salida sin entrada abierta no arma tramo y cada día se empareja aparte", () => {
    expect(
      tramosDeMarcas([
        marca("t1", "salida", h("2026-12-14", "08:00")),
        marca("t1", "entrada", h("2026-12-14", "22:00")),
        marca("t1", "salida", h("2026-12-15", "06:00")),
      ]),
    ).toEqual([]);
  });
});
