import { describe, expect, it } from "vitest";
import {
  lecturaPersonalizacion,
  mesesDelPeriodo,
  type EventoParaLectura,
  type PedidoParaLectura,
  type PeriodoLectura,
} from "./lectura";

// Mediodía en Lima (UTC−5) del día dado.
const dia = (d: string, hora = "12:00") => new Date(`${d}T${hora}:00-05:00`);

const PERIODO: PeriodoLectura = {
  desde: "2026-10-01",
  hasta: "2026-12-17",
  inicio: dia("2026-10-01", "00:00"),
  fin: dia("2026-12-18", "00:00"),
};
const AHORA = dia("2026-12-17", "18:00");

function pedido(cambios: Partial<PedidoParaLectura> & { id: string }): PedidoParaLectura {
  return {
    numero: `PZ-${cambios.id}`,
    local: "TDA1",
    estado: "registrado",
    creadoEn: dia("2026-11-03"),
    fechaPrometida: "2026-11-10",
    total: "79.90",
    adelanto: "40.00",
    taller: null,
    listoEn: null,
    entregadoEn: null,
    cerradoEn: null,
    costoSublimado: null,
    ventaFinal: null,
    adelantoSinIgv: "33.90",
    costoPrendasAbandonadas: "0.00",
    ...cambios,
  };
}

describe("mesesDelPeriodo", () => {
  it("cubre de un mes a otro, cruzando el año", () => {
    expect(mesesDelPeriodo("2026-11-15", "2027-02-01")).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
    expect(mesesDelPeriodo("2026-12-01", "2026-12-17")).toEqual(["2026-12"]);
  });
});

describe("lecturaPersonalizacion: por mes", () => {
  it("el entregado cuenta su margen en el mes de la entrega (PZ-18) y el registro en el suyo", () => {
    const r = lecturaPersonalizacion(
      [
        pedido({
          id: "1",
          estado: "entregado",
          creadoEn: dia("2026-11-28"),
          entregadoEn: dia("2026-12-05"),
          ventaFinal: { base: "67.71", costoPrendas: "25.00", costoSublimado: "8.00" },
        }),
      ],
      [],
      PERIODO,
      AHORA,
    );
    expect(r.meses.map((m) => m.mes)).toEqual(["2026-10", "2026-11", "2026-12"]);
    const [, nov, dic] = r.meses;
    expect(nov).toMatchObject({
      registrados: 1,
      entregados: 0,
      ventaNeta: "0.00",
      margenPct: null,
    });
    expect(dic).toMatchObject({
      registrados: 0,
      entregados: 1,
      ventaNeta: "67.71",
      costoPrendas: "25.00",
      costoSublimado: "8.00",
      margen: "34.71",
      margenPct: "51.3",
    });
    expect(r.total).toMatchObject({ registrados: 1, entregados: 1, margen: "34.71" });
  });

  it("el mes es el de Lima: una entrega el 30/11 a las 22:00 en Lima es de noviembre", () => {
    const r = lecturaPersonalizacion(
      [
        pedido({
          id: "1",
          estado: "entregado",
          entregadoEn: dia("2026-11-30", "22:00"),
          ventaFinal: { base: "10.00", costoPrendas: "0.00", costoSublimado: "2.00" },
        }),
      ],
      [],
      PERIODO,
      AHORA,
    );
    expect(r.meses[1]).toMatchObject({ mes: "2026-11", entregados: 1, margen: "8.00" });
  });

  it("fuera del periodo no cuenta; cancelados y abandonados con su dinero", () => {
    const r = lecturaPersonalizacion(
      [
        pedido({ id: "viejo", creadoEn: dia("2026-09-20") }),
        pedido({ id: "c", estado: "cancelado", cerradoEn: dia("2026-11-04") }),
        pedido({
          id: "a",
          estado: "abandonado",
          creadoEn: dia("2026-08-01"),
          cerradoEn: dia("2026-12-01"),
          adelantoSinIgv: "33.90",
          costoPrendasAbandonadas: "25.00",
        }),
      ],
      [],
      PERIODO,
      AHORA,
    );
    expect(r.total).toMatchObject({
      registrados: 1, // solo «c»: «viejo» y «a» se registraron antes del periodo
      cancelados: 1,
      abandonados: 1,
      adelantoRetenido: "33.90",
      prendasPerdidas: "25.00",
      ventaNeta: "0.00",
    });
    expect(r.meses[2]).toMatchObject({ abandonados: 1, adelantoRetenido: "33.90" });
  });
});

describe("lecturaPersonalizacion: talleres", () => {
  it("días por vuelta, rehechos y lo que está en el taller ahora", () => {
    const pedidos = [
      pedido({
        id: "1",
        estado: "listo",
        taller: "Sublimados Lima",
        listoEn: dia("2026-12-12"),
        costoSublimado: "8.00",
      }),
      pedido({ id: "2", estado: "en_taller", taller: "Sublimados Lima" }),
      pedido({ id: "3", estado: "en_taller", taller: "Taller Norte" }),
    ];
    const eventos: EventoParaLectura[] = [
      { pedidoId: "1", accion: "enviar", fecha: dia("2026-12-01"), motivo: null },
      { pedidoId: "1", accion: "recibir", fecha: dia("2026-12-05"), motivo: null },
      { pedidoId: "1", accion: "rehacer", fecha: dia("2026-12-06"), motivo: "Nombre mal escrito" },
      { pedidoId: "1", accion: "recibir", fecha: dia("2026-12-12"), motivo: null },
      { pedidoId: "2", accion: "enviar", fecha: dia("2026-12-10"), motivo: null },
      // Envío anterior al periodo: la vuelta sigue abierta y cuenta en «ahora».
      { pedidoId: "3", accion: "enviar", fecha: dia("2026-09-30"), motivo: null },
    ];
    const r = lecturaPersonalizacion(pedidos, eventos, PERIODO, AHORA);
    expect(r.talleres).toEqual([
      {
        taller: "Sublimados Lima",
        vueltas: 2,
        diasPromedio: "5.0", // 4 y 6 días
        diasMaximo: 6,
        rehechos: 1,
        enTallerAhora: 1,
        diasMasLargoAhora: 7,
        costoSublimado: "8.00",
      },
      {
        taller: "Taller Norte",
        vueltas: 0,
        diasPromedio: null,
        diasMaximo: null,
        rehechos: 0,
        enTallerAhora: 1,
        diasMasLargoAhora: 78,
        costoSublimado: "0.00",
      },
    ]);
    expect(r.rehechos).toEqual([
      {
        pedidoId: "1",
        numero: "PZ-1",
        local: "TDA1",
        taller: "Sublimados Lima",
        fecha: dia("2026-12-06"),
        motivo: "Nombre mal escrito",
      },
    ]);
  });
});

describe("lecturaPersonalizacion: atrasados y por recoger (foto de hoy)", () => {
  it("atrasado con sus días y su dinero; por recoger desde 30 días; no recogido desde 60", () => {
    const r = lecturaPersonalizacion(
      [
        // PZ-33: en taller con fecha prometida ayer.
        pedido({ id: "1", estado: "en_taller", fechaPrometida: "2026-12-16", taller: "T" }),
        // Prometido para hoy: aún no está atrasado.
        pedido({ id: "2", estado: "registrado", fechaPrometida: "2026-12-17" }),
        pedido({
          id: "3",
          estado: "listo",
          listoEn: dia("2026-11-17"),
          total: "120.00",
          adelanto: "60.00",
        }),
        pedido({ id: "4", estado: "listo", listoEn: dia("2026-11-18") }),
        pedido({ id: "5", estado: "listo", listoEn: dia("2026-10-18") }),
        // Ya entregado: no cuenta aunque su fecha haya pasado.
        pedido({ id: "6", estado: "entregado", fechaPrometida: "2026-11-01" }),
      ],
      [],
      PERIODO,
      AHORA,
    );
    expect(r.atrasados.map((a) => [a.numero, a.dias, a.saldo])).toEqual([["PZ-1", 1, "39.90"]]);
    expect(r.porRecoger.map((p) => [p.numero, p.dias, p.puedeAbandonar])).toEqual([
      ["PZ-5", 60, true],
      ["PZ-3", 30, false],
    ]);
    expect(r.pendiente).toEqual({
      atrasados: { adelanto: "40.00", saldo: "39.90" },
      porRecoger: { adelanto: "100.00", saldo: "99.90" },
    });
  });
});
