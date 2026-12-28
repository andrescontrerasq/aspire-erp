// Casos aprobados de comisiones (docs/modulos/comisiones.md, sección 11; aprobada 2026-12-18).
// Esquema de ejemplo de CM-P1: base 1 %, 1,5 % desde 100 %, 2 % desde 120 %; liquidación al 50 %.
import { describe, expect, it } from "vitest";
import {
  ESQUEMA_DE_ARRANQUE,
  calcularComision,
  comisiona,
  cumplimientoDeMeta,
  devolucionResta,
  lineaComisionable,
  siguienteTramo,
  validarCambioDeMeta,
  validarCierre,
  validarEsquema,
  type LineaParaComision,
} from "./reglas";

function codigoDe(f: () => unknown): string | undefined {
  try {
    f();
  } catch (e) {
    return (e as { codigo?: string }).codigo;
  }
  return undefined;
}

const linea = (cambios: Partial<LineaParaComision> = {}): LineaParaComision => ({
  tipo: "producto",
  canal: "tienda",
  ventaAnulada: false,
  conVendedora: true,
  bajoCosto: false,
  esBolsa: false,
  enLiquidacion: false,
  base: "100.00",
  ...cambios,
});

const comision = (
  datos: Partial<Parameters<typeof calcularComision>[0]> = {},
): ReturnType<typeof calcularComision> =>
  calcularComision({
    comisionable: "0",
    liquidacion: "0",
    devoluciones: "0",
    devolucionesLiquidacion: "0",
    meta: "10000.00",
    esquema: ESQUEMA_DE_ARRANQUE,
    ...datos,
  });

describe("11.1 Base", () => {
  it("CM-01: una camiseta de S/ 118 con IGV comisiona su base 100.00", () => {
    expect(lineaComisionable(linea())).toEqual({ comisionable: "100.00", liquidacion: "0.00" });
  });
  it("CM-02: con descuento comisiona la base ya descontada", () => {
    expect(lineaComisionable(linea({ base: "90.00" }))?.comisionable).toBe("90.00");
  });
  it("CM-03: el envío (servicio) no comisiona; la prenda sí", () => {
    expect(lineaComisionable(linea({ tipo: "servicio", base: "10.00" }))).toBeNull();
    expect(lineaComisionable(linea({ base: "50.00" }))?.comisionable).toBe("50.00");
  });
  it("CM-04: una venta anulada no comisiona", () => {
    expect(lineaComisionable(linea({ ventaAnulada: true, base: "200.00" }))).toBeNull();
  });
  it("CM-05: la venta web no comisiona", () => {
    expect(lineaComisionable(linea({ canal: "web", conVendedora: false }))).toBeNull();
  });
  it("CM-06: el adelanto no comisiona; la prenda de la venta final sí", () => {
    expect(lineaComisionable(linea({ tipo: "anticipo", base: "40.00" }))).toBeNull();
    expect(lineaComisionable(linea({ base: "60.00" }))?.comisionable).toBe("60.00");
  });
  it("CM-07: una línea bajo costo no comisiona", () => {
    expect(lineaComisionable(linea({ bajoCosto: true, base: "30.00" }))).toBeNull();
  });
  it("CM-08: liquidación de base 100.00 en el tramo de 1 % paga 0.50", () => {
    expect(lineaComisionable(linea({ enLiquidacion: true }))).toEqual({
      comisionable: "100.00",
      liquidacion: "100.00",
    });
    expect(comision({ comisionable: "100.00", liquidacion: "100.00", meta: null }).comision).toBe(
      "0.50",
    );
  });
  it("CM-09: el pedido por mensaje de la vendedora online comisiona", () => {
    expect(lineaComisionable(linea({ canal: "whatsapp", base: "250.00" }))?.comisionable).toBe(
      "250.00",
    );
  });
});

describe("11.2 Devoluciones", () => {
  it("CM-10: la devolución en diciembre de una venta de noviembre resta en diciembre", () => {
    const r = comision({ comisionable: "0", devoluciones: "100.00", meta: null });
    expect(r.ventaNeta).toBe("-100.00");
    expect(r.comision).toBe("0.00");
  });
  it("CM-11: en el cambio, la original resta a Ana y la nueva suma a Bea", () => {
    expect(comision({ devoluciones: "100.00", meta: null }).ventaNeta).toBe("-100.00");
    expect(comision({ comisionable: "120.00", meta: null }).ventaNeta).toBe("120.00");
  });
  it("CM-12: devolución parcial de 1 de 2 unidades resta su parte", () => {
    expect(comision({ comisionable: "200.00", devoluciones: "100.00", meta: null }).ventaNeta).toBe(
      "100.00",
    );
  });
  it("CM-13: mes negativo da comisión cero y no se arrastra", () => {
    const r = comision({ comisionable: "50.00", devoluciones: "300.00", meta: null });
    expect(r).toMatchObject({ ventaNeta: "-250.00", comision: "0.00" });
  });
  it("CM-14: una devolución después del cese ya no resta", () => {
    expect(devolucionResta({ diaDevolucion: "2027-01-20", fechaCese: "2027-01-15" })).toBe(false);
    expect(devolucionResta({ diaDevolucion: "2027-01-15", fechaCese: "2027-01-15" })).toBe(true);
    expect(devolucionResta({ diaDevolucion: "2027-01-20", fechaCese: null })).toBe(true);
  });
});

describe("11.3 Tramos y redondeo", () => {
  it("CM-15: 99,99 % de la meta queda en la tasa base", () => {
    expect(comision({ comisionable: "9999.00" })).toMatchObject({
      cumplimiento: "99.99",
      tasa: "1",
      comision: "99.99",
    });
  });
  it("CM-16: 100 % paga 1,5 % sobre todo el mes", () => {
    expect(comision({ comisionable: "10000.00" })).toMatchObject({
      tasa: "1.5",
      comision: "150.00",
    });
  });
  it("CM-17: 119,99 % paga 1,5 % (179.985 → 179.99)", () => {
    expect(comision({ comisionable: "11999.00" })).toMatchObject({
      cumplimiento: "119.99",
      tasa: "1.5",
      comision: "179.99",
    });
  });
  it("CM-18: 120 % paga 2 %", () => {
    expect(comision({ comisionable: "12000.00" })).toMatchObject({ tasa: "2", comision: "240.00" });
  });
  it("CM-19: sin meta, tasa base", () => {
    expect(comision({ comisionable: "5000.00", meta: null })).toMatchObject({
      cumplimiento: null,
      tasa: "1",
      comision: "50.00",
    });
  });
  it("CM-20: liquidación al 50 % de la tasa del tramo", () => {
    expect(comision({ comisionable: "10500.00", liquidacion: "1000.00" }).comision).toBe("150.00");
  });
  it("CM-21: un solo redondeo al final (49.99995 → 50.00)", () => {
    expect(
      calcularComision({
        comisionable: "3333.33",
        liquidacion: "0",
        devoluciones: "0",
        devolucionesLiquidacion: "0",
        meta: null,
        esquema: { ...ESQUEMA_DE_ARRANQUE, tasaBase: "1.5" },
      }).comision,
    ).toBe("50.00");
  });
  it("el cumplimiento se trunca: 99,995 % no llega al 100 %", () => {
    expect(cumplimientoDeMeta("19999.00", "20000.00")).toBe("99.99");
  });
});

describe("11.4 Metas, cierre y permisos", () => {
  it("CM-22: la encargada cambia la meta de enero el 31 de diciembre", () => {
    expect(() =>
      validarCambioDeMeta({ mes: "2027-01", hoy: "2026-12-31", esAdmin: false, motivo: null }),
    ).not.toThrow();
  });
  it("CM-23: el 2 de enero ya no; el admin sí, con motivo", () => {
    expect(
      codigoDe(() =>
        validarCambioDeMeta({ mes: "2027-01", hoy: "2027-01-02", esAdmin: false, motivo: null }),
      ),
    ).toBe("META_FUERA_DE_PLAZO");
    expect(
      codigoDe(() =>
        validarCambioDeMeta({ mes: "2027-01", hoy: "2027-01-02", esAdmin: true, motivo: " " }),
      ),
    ).toBe("MOTIVO_REQUERIDO");
    expect(() =>
      validarCambioDeMeta({
        mes: "2027-01",
        hoy: "2027-01-02",
        esAdmin: true,
        motivo: "Se abrió un punto nuevo",
      }),
    ).not.toThrow();
  });
  it("CM-24: diciembre se cierra desde el 1 de enero", () => {
    expect(
      codigoDe(() => validarCierre({ mes: "2026-12", hoy: "2026-12-31", cerrado: false })),
    ).toBe("MES_EN_CURSO");
    expect(() =>
      validarCierre({ mes: "2026-12", hoy: "2027-01-01", cerrado: false }),
    ).not.toThrow();
  });
  it("CM-25: un mes cerrado no se cierra otra vez", () => {
    expect(
      codigoDe(() => validarCierre({ mes: "2026-12", hoy: "2027-01-05", cerrado: true })),
    ).toBe("MES_YA_CERRADO");
  });
  // CM-26 (una vendedora no ve la de otra) se prueba con la base en la 10.3c.
});

describe("Quién comisiona y el esquema (secciones 4 y 6)", () => {
  it("planilla y temporal con la casilla; prácticas, honorarios o sin usuario no", () => {
    expect(comisiona({ vinculo: "planilla", comisiona: true, usuarioId: "u" })).toBe(true);
    expect(comisiona({ vinculo: "temporal", comisiona: true, usuarioId: "u" })).toBe(true);
    expect(comisiona({ vinculo: "planilla", comisiona: false, usuarioId: "u" })).toBe(false);
    expect(comisiona({ vinculo: "practicas", comisiona: true, usuarioId: "u" })).toBe(false);
    expect(comisiona({ vinculo: "honorarios", comisiona: true, usuarioId: "u" })).toBe(false);
    expect(comisiona({ vinculo: "planilla", comisiona: true, usuarioId: null })).toBe(false);
  });
  it("el esquema de arranque es válido", () => {
    expect(() => validarEsquema(ESQUEMA_DE_ARRANQUE)).not.toThrow();
  });
  it("rechaza tramos desordenados, más de 3, tasas fuera de rango o vigencia que no es día 1", () => {
    const e = ESQUEMA_DE_ARRANQUE;
    expect(codigoDe(() => validarEsquema({ ...e, tramos: [...e.tramos].reverse() }))).toBe(
      "ESQUEMA_INVALIDO",
    );
    expect(
      codigoDe(() =>
        validarEsquema({
          ...e,
          tramos: [
            { desdeCumplimiento: "100", tasa: "1.5" },
            { desdeCumplimiento: "110", tasa: "1.7" },
            { desdeCumplimiento: "120", tasa: "2" },
            { desdeCumplimiento: "130", tasa: "2.5" },
          ],
        }),
      ),
    ).toBe("ESQUEMA_INVALIDO");
    expect(codigoDe(() => validarEsquema({ ...e, tasaBase: "-1" }))).toBe("ESQUEMA_INVALIDO");
    expect(codigoDe(() => validarEsquema({ ...e, factorLiquidacion: "1.5" }))).toBe(
      "ESQUEMA_INVALIDO",
    );
    expect(codigoDe(() => validarEsquema({ ...e, vigenteDesde: "2027-01-02" }))).toBe(
      "ESQUEMA_INVALIDO",
    );
  });
});

describe("Mi comisión: cuánto falta para el siguiente tramo (sección 8)", () => {
  const e = ESQUEMA_DE_ARRANQUE;
  it("sin meta no hay tramo que perseguir", () => {
    expect(siguienteTramo(e, "5000.00", null)).toBeNull();
  });
  it("con 8 000 de 10 000 faltan 2 000 para el 1,5 %", () => {
    expect(siguienteTramo(e, "8000.00", "10000.00")).toEqual({
      desdeCumplimiento: "100",
      tasa: "1.5",
      falta: "2000.00",
    });
  });
  it("en la meta exacta el siguiente es el 2 % y falta el 20 %", () => {
    expect(siguienteTramo(e, "10000.00", "10000.00")).toEqual({
      desdeCumplimiento: "120",
      tasa: "2",
      falta: "2000.00",
    });
  });
  it("el monto que falta se redondea hacia arriba al céntimo", () => {
    // 120 % de 333,33 = 399,996: con 399,99 el cumplimiento truncado es 119,99 %.
    expect(siguienteTramo(e, "350.00", "333.33")?.falta).toBe("50.00");
    expect(cumplimientoDeMeta("399.99", "333.33")).toBe("119.99");
    expect(cumplimientoDeMeta("400.00", "333.33")).toBe("120.00");
  });
  it("con el último tramo alcanzado no hay siguiente", () => {
    expect(siguienteTramo(e, "12000.00", "10000.00")).toBeNull();
  });
  it("con venta neta negativa (devoluciones) también hay que recuperarla", () => {
    expect(siguienteTramo(e, "-50.00", "1000.00")?.falta).toBe("1050.00");
  });
});
