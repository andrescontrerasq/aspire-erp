import { describe, expect, it } from "vitest";
import {
  avisoLimiteRer,
  comprasDelAnio,
  comprobanteCuenta,
  encadenarMeses,
  impuestosDelMes,
  type CompraDelMes,
  type DocumentoVentaDelMes,
} from "./reglas";

// docs/modulos/contabilidad.md §12.3, casos RE-01 a RE-13 (aprobados por Andrés el 2026-12-30).

const MES = "2027-01";

function venta(base: string, igv: string, extra: Partial<DocumentoVentaDelMes> = {}) {
  return {
    tipo: "comprobante",
    fechaEmision: "2027-01-15",
    base,
    igv,
    anulado: false,
    ...extra,
  } as const;
}
function nota(base: string, igv: string, extra: Partial<DocumentoVentaDelMes> = {}) {
  return {
    tipo: "nota_credito",
    fechaEmision: "2027-01-20",
    base,
    igv,
    anulado: false,
    ...extra,
  } as const;
}
function compra(igv: string, extra: Partial<CompraDelMes> = {}): CompraDelMes {
  return {
    tipo: "factura",
    fechaEmision: "2027-01-10",
    base: "100.00",
    igv,
    percepcion: null,
    tipoCambio: null,
    anulada: false,
    ...extra,
  };
}

describe("impuestosDelMes", () => {
  it("RE-01: IGV a pagar y cuota del RER", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [venta("10000.00", "1800.00")],
      compras: [compra("1080.00")],
      saldoAFavorAnterior: "0.00",
    });
    expect(r).toMatchObject({
      baseVentas: "10000.00",
      igvVentas: "1800.00",
      igvCompras: "1080.00",
      igvAPagar: "720.00",
      saldoAFavorSiguiente: "0.00",
      cuotaRer: "150",
    });
  });

  it("RE-02: la nota de crédito del mes resta y la cuota se redondea al sol", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [venta("10000.00", "1800.00"), nota("500.00", "90.00")],
      compras: [],
      saldoAFavorAnterior: "0.00",
    });
    expect(r.baseVentas).toBe("9500.00");
    expect(r.igvVentas).toBe("1710.00");
    expect(r.cuotaRer).toBe("143");
  });

  it("RE-03: si el crédito supera al débito se paga 0 y queda saldo a favor", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [venta("5000.00", "900.00")],
      compras: [compra("1300.00")],
      saldoAFavorAnterior: "0.00",
    });
    expect(r.igvAPagar).toBe("0.00");
    expect(r.saldoAFavorSiguiente).toBe("400.00");
  });

  it("RE-04: el saldo a favor del mes anterior se descuenta", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [venta("5555.56", "1000.00")],
      compras: [compra("200.00")],
      saldoAFavorAnterior: "400.00",
    });
    expect(r.igvAPagar).toBe("400.00");
    expect(r.saldoAFavorSiguiente).toBe("0.00");
  });

  it("RE-05: la percepción del mes se descuenta", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [venta("10000.00", "1800.00")],
      compras: [compra("1080.00", { percepcion: "23.60" })],
      saldoAFavorAnterior: "0.00",
    });
    expect(r.igvAPagar).toBe("696.40");
  });

  it("RE-06: un comprobante anulado no cuenta", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [venta("1000.00", "180.00"), venta("100.00", "18.00", { anulado: true })],
      compras: [],
      saldoAFavorAnterior: "0.00",
    });
    expect(r.baseVentas).toBe("1000.00");
    expect(r.igvVentas).toBe("180.00");
  });

  it("RE-07: la nota de crédito resta en el mes en que se emite", () => {
    const notaDeEnero = nota("100.00", "18.00", { fechaEmision: "2027-01-05" });
    const diciembre = impuestosDelMes({
      mes: "2026-12",
      ventas: [venta("1000.00", "180.00", { fechaEmision: "2026-12-28" }), notaDeEnero],
      compras: [],
      saldoAFavorAnterior: "0.00",
    });
    const enero = impuestosDelMes({
      mes: MES,
      ventas: [notaDeEnero],
      compras: [],
      saldoAFavorAnterior: "0.00",
    });
    expect(diciembre.baseVentas).toBe("1000.00");
    expect(enero.baseVentas).toBe("-100.00");
  });

  it("RE-08: el anticipo cuenta al emitirse y la regularización no lo cuenta dos veces", () => {
    const marzo = impuestosDelMes({
      mes: "2027-03",
      ventas: [venta("50.85", "9.15", { fechaEmision: "2027-03-10" })],
      compras: [],
      saldoAFavorAnterior: "0.00",
    });
    const abril = impuestosDelMes({
      mes: "2027-04",
      ventas: [
        venta("101.69", "18.31", {
          fechaEmision: "2027-04-02",
          baseAnticipoRegularizado: "50.85",
          igvAnticipoRegularizado: "9.15",
        }),
      ],
      compras: [],
      saldoAFavorAnterior: "0.00",
    });
    expect(marzo.baseVentas).toBe("50.85");
    expect(abril.baseVentas).toBe("50.84");
    expect(abril.igvVentas).toBe("9.16");
  });

  it("RE-13: una factura de proveedor anulada no da crédito", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [venta("1000.00", "180.00")],
      compras: [compra("50.00"), compra("100.00", { anulada: true })],
      saldoAFavorAnterior: "0.00",
    });
    expect(r.igvCompras).toBe("50.00");
  });

  it("solo toma los documentos del mes pedido", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [
        venta("1000.00", "180.00"),
        venta("200.00", "36.00", { fechaEmision: "2027-02-01" }),
      ],
      compras: [compra("10.00", { fechaEmision: "2026-12-31" })],
      saldoAFavorAnterior: "0.00",
    });
    expect(r.baseVentas).toBe("1000.00");
    expect(r.igvCompras).toBe("0.00");
  });
});

describe("avisoLimiteRer", () => {
  it("RE-09: al llegar al 70 % avisa", () => {
    expect(avisoLimiteRer("367500.00")).toBe("70");
  });
  it("RE-10: un céntimo antes del 70 % no avisa", () => {
    expect(avisoLimiteRer("367499.99")).toBeNull();
  });
  it("RE-11: al llegar al 90 % avisa", () => {
    expect(avisoLimiteRer("472500.00")).toBe("90");
  });
  it("RE-12: por encima del tope dice que se superó", () => {
    expect(avisoLimiteRer("525000.01")).toBe("superado");
    expect(avisoLimiteRer("525000.00")).toBe("90");
  });
});

describe("agregadas al programar la 9.2b (reglas 9 a 12)", () => {
  it("RE-14: un comprobante rechazado no cuenta; uno observado sí", () => {
    expect(comprobanteCuenta({ estadoSunat: "rechazado", porDarDeBaja: false })).toBe(false);
    expect(comprobanteCuenta({ estadoSunat: "observado", porDarDeBaja: false })).toBe(true);
    expect(comprobanteCuenta({ estadoSunat: "pendiente", porDarDeBaja: false })).toBe(true);
    expect(comprobanteCuenta({ estadoSunat: "de_baja", porDarDeBaja: false })).toBe(false);
    expect(comprobanteCuenta({ estadoSunat: "aceptado", porDarDeBaja: true })).toBe(false);
  });

  it("RE-15: una boleta de proveedor no da crédito fiscal", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [],
      compras: [compra("18.00", { tipo: "boleta" })],
      saldoAFavorAnterior: "0.00",
    });
    expect(r.igvCompras).toBe("0.00");
  });

  it("RE-16: la DUA da crédito por IGV más IPM y su percepción se descuenta", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [],
      compras: [compra("180.00", { tipo: "dua", percepcion: "35.00" })],
      saldoAFavorAnterior: "0.00",
    });
    expect(r.igvCompras).toBe("180.00");
    expect(r.percepciones).toBe("35.00");
  });

  it("RE-17: el IGV de un gasto en dólares se pasa a soles", () => {
    const r = impuestosDelMes({
      mes: MES,
      ventas: [],
      compras: [compra("18.00", { tipo: "gasto_importacion", tipoCambio: "3.756" })],
      saldoAFavorAnterior: "0.00",
    });
    expect(r.igvCompras).toBe("67.61");
  });

  it("RE-18: el saldo a favor se arrastra desde diciembre de 2026", () => {
    const meses = encadenarMeses({
      hasta: "2027-01",
      ventas: [
        venta("555.56", "100.00", { fechaEmision: "2026-12-10" }),
        venta("1666.67", "300.00", { fechaEmision: "2027-01-10" }),
      ],
      compras: [compra("200.00", { fechaEmision: "2026-12-05" })],
    });
    expect(meses.map((m) => m.mes)).toEqual(["2026-12", "2027-01"]);
    expect(meses[0]?.saldoAFavorSiguiente).toBe("100.00");
    expect(meses[1]?.igvAPagar).toBe("200.00");
  });

  it("compras del año: facturas, boletas y gastos de importación, sin la DUA ni anuladas", () => {
    const total = comprasDelAnio(
      [
        compra("18.00", { base: "100.00" }),
        compra("0.00", { tipo: "boleta", base: "50.00" }),
        compra("18.00", { tipo: "gasto_importacion", base: "10.00", tipoCambio: "3.5" }),
        compra("180.00", { tipo: "dua", base: "0.00" }),
        compra("18.00", { base: "999.00", anulada: true }),
        compra("18.00", { base: "70.00", fechaEmision: "2026-12-31" }),
      ],
      "2027",
    );
    expect(total).toBe("185.00");
  });
});
