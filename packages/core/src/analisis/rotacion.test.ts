// Casos aprobados de docs/modulos/analisis.md, sección 11.2 (2026-12-12).
import { describe, expect, it } from "vitest";
import { stockParado, type SkuEnAlmacen } from "./reportes";
import {
  clasificarAbc,
  costoDeLoVendido,
  finesDeDiaLima,
  indicadoresRotacion,
  inventarioPromedio,
  stockParadoComparado,
  valorAlInstante,
  type MovimientoSaldo,
} from "./rotacion";

const lima = (fechaHora: string) => new Date(`${fechaHora}-05:00`);

describe("inventario a costo de un día (11.1)", () => {
  it("noviembre tiene 30 fines de día, el primero es el 2 de noviembre 00:00 de Lima", () => {
    const fines = finesDeDiaLima(lima("2026-11-01T00:00:00"), lima("2026-12-01T00:00:00"));
    expect(fines).toHaveLength(30);
    expect(fines[0]).toEqual(lima("2026-11-02T00:00:00"));
    expect(fines[29]).toEqual(lima("2026-12-01T00:00:00"));
  });

  it("RT-08: el valor del 15 toma el saldo del 14, no el del 16", () => {
    const movs: MovimientoSaldo[] = [
      { fecha: lima("2026-11-14T10:00:00"), saldoCantidad: 4, saldoCostoPromedio: "25.000000" },
      { fecha: lima("2026-11-16T10:00:00"), saldoCantidad: 1, saldoCostoPromedio: "25.000000" },
    ];
    expect(valorAlInstante(movs, lima("2026-11-16T00:00:00"))).toBe("100.00");
    expect(valorAlInstante(movs, lima("2026-11-14T00:00:00"))).toBe("0.00");
    expect(valorAlInstante(movs, lima("2026-11-17T00:00:00"))).toBe("25.00");
  });

  it("dos movimientos el mismo día: vale el último", () => {
    const movs: MovimientoSaldo[] = [
      { fecha: lima("2026-11-14T10:00:00"), saldoCantidad: 4, saldoCostoPromedio: "25.000000" },
      { fecha: lima("2026-11-14T18:00:00"), saldoCantidad: 2, saldoCostoPromedio: "30.000000" },
    ];
    expect(valorAlInstante(movs, lima("2026-11-15T00:00:00"))).toBe("60.00");
  });

  it("RT-01: 10 días con 1,000 y 20 con 400 dan un promedio de 600.00", () => {
    const valores = [...Array<string>(10).fill("1000.00"), ...Array<string>(20).fill("400.00")];
    expect(inventarioPromedio(valores)).toBe("600.00");
  });

  it("sin días, el promedio es 0.00", () => {
    expect(inventarioPromedio([])).toBe("0.00");
  });
});

describe("costo de lo vendido (11.1)", () => {
  it("RT-05: vende 3 a 100 y devuelve 1: 200.00", () => {
    expect(
      costoDeLoVendido([
        { cantidad: 3, costoUnitario: "100.000000" },
        { cantidad: -1, costoUnitario: "100.000000" },
      ]),
    ).toBe("200.00");
  });
});

describe("rotación, cobertura y GMROI", () => {
  it("RT-01 y RT-02: rotación 1.50 y cobertura 13 días", () => {
    const r = indicadoresRotacion({
      inventarioPromedio: "600.00",
      costoVendido: "900.00",
      ventaNeta: "1500.00",
      valorCierre: "400.00",
      dias: 30,
    });
    expect(r.rotacion).toBe("1.50");
    expect(r.coberturaDias).toBe(13);
  });

  it("GM-01: margen 600.00 y GMROI 1.00", () => {
    const r = indicadoresRotacion({
      inventarioPromedio: "600.00",
      costoVendido: "900.00",
      ventaNeta: "1500.00",
      valorCierre: "400.00",
      dias: 30,
    });
    expect(r.margen).toBe("600.00");
    expect(r.gmroi).toBe("1.00");
  });

  it("RT-03 y GM-02: sin stock en el periodo, rotación y GMROI «—» (nulos)", () => {
    const r = indicadoresRotacion({
      inventarioPromedio: "0.00",
      costoVendido: "50.00",
      ventaNeta: "80.00",
      valorCierre: "0.00",
      dias: 30,
    });
    expect(r.rotacion).toBeNull();
    expect(r.gmroi).toBeNull();
  });

  it("RT-04: con stock y sin ventas, rotación 0.00 y cobertura «sin ventas»", () => {
    const r = indicadoresRotacion({
      inventarioPromedio: "500.00",
      costoVendido: "0.00",
      ventaNeta: "0.00",
      valorCierre: "500.00",
      dias: 30,
    });
    expect(r.rotacion).toBe("0.00");
    expect(r.coberturaDias).toBe("sin_ventas");
    expect(r.gmroi).toBe("0.00");
  });

  it("sin stock al cierre y con ventas: cobertura 0 días", () => {
    const r = indicadoresRotacion({
      inventarioPromedio: "300.00",
      costoVendido: "900.00",
      ventaNeta: "1500.00",
      valorCierre: "0.00",
      dias: 30,
    });
    expect(r.coberturaDias).toBe(0);
  });
});

describe("ABC (11.1)", () => {
  const item = (clave: string, ventaNeta: string, codigo = clave) => ({ clave, codigo, ventaNeta });

  it("ABC-01: 5,000 / 2,500 / 1,500 / 700 / 300 → A, A, A, B, C", () => {
    const r = clasificarAbc([
      item("S4", "700.00"),
      item("S1", "5000.00"),
      item("S5", "300.00"),
      item("S2", "2500.00"),
      item("S3", "1500.00"),
    ]);
    expect(r.map((x) => [x.clave, x.clase, x.acumuladoAntes])).toEqual([
      ["S1", "A", "0.0"],
      ["S2", "A", "50.0"],
      ["S3", "A", "75.0"],
      ["S4", "B", "90.0"],
      ["S5", "C", "97.0"],
    ]);
  });

  it("ABC-02: con 80 % justo antes es B, con 95 % justo antes es C", () => {
    const r = clasificarAbc([item("S1", "8000.00"), item("S2", "1500.00"), item("S3", "500.00")]);
    expect(r.map((x) => x.clase)).toEqual(["A", "B", "C"]);
  });

  it("ABC-03: empate de venta: ordena por código y no cambia entre corridas", () => {
    const datos = [
      item("x", "500.00", "SKU-B"),
      item("y", "500.00", "SKU-A"),
      item("z", "1000.00"),
    ];
    const r1 = clasificarAbc(datos).map((x) => x.clave);
    const r2 = clasificarAbc([...datos].reverse()).map((x) => x.clave);
    expect(r1).toEqual(["z", "y", "x"]);
    expect(r2).toEqual(r1);
  });

  it("ABC-04: venta 0 o negativa va a «Sin ventas», no a C, y no cuenta en el total", () => {
    const r = clasificarAbc([
      item("S1", "900.00"),
      item("S2", "0.00"),
      item("S3", "-50.00"),
      item("S4", "100.00"),
    ]);
    expect(r.map((x) => [x.clave, x.clase])).toEqual([
      ["S1", "A"],
      ["S4", "B"],
      ["S2", "sin_ventas"],
      ["S3", "sin_ventas"],
    ]);
    expect(r.find((x) => x.clave === "S4")?.acumuladoAntes).toBe("90.0");
  });

  it("ABC-05: la agrupación por producto la hace quien suma; un producto se clasifica una vez", () => {
    const r = clasificarAbc([item("P1", "1000.00")]);
    expect(r).toEqual([
      {
        clave: "P1",
        codigo: "P1",
        ventaNeta: "1000.00",
        clase: "A",
        acumuladoAntes: "0.0",
        participacion: "100.0",
      },
    ]);
  });
});

describe("stock parado comparado (11.1)", () => {
  it("SP-20: 12,000 hoy frente a 10,000 → +2,000.00 (+20.0 %)", () => {
    expect(stockParadoComparado("12000.00", "10000.00")).toEqual({
      diferencia: "2000.00",
      porcentaje: "20.0",
    });
  });

  it("sin parado antes, el porcentaje es nulo", () => {
    expect(stockParadoComparado("500.00", "0.00")).toEqual({
      diferencia: "500.00",
      porcentaje: null,
    });
  });

  it("SP-21: un SKU parado hoy que hace 30 días aún no cumplía los 90 días no cuenta antes", () => {
    const hoy = lima("2026-12-10T15:00:00");
    const hace30 = new Date(hoy.getTime() - 30 * 24 * 3600 * 1000);
    const item: SkuEnAlmacen = {
      skuId: "A",
      almacenId: "TDA1",
      existencia: 2,
      costoPromedio: "50.000000",
      primerIngreso: new Date(hoy.getTime() - 100 * 24 * 3600 * 1000),
      ultimaVenta: null,
    };
    expect(stockParado([item], hoy, 90).totalParado).toBe("100.00");
    expect(stockParado([item], hace30, 90).totalParado).toBe("0.00");
  });
});
