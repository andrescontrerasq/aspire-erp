// Casos aprobados de docs/modulos/personalizacion.md, sección 8 (2026-12-17).
// PZ-07 (escala por volumen), PZ-08 (arqueo), PZ-21 a PZ-24 (kardex y concurrencia) y PZ-28
// (anulación) son de la base: se prueban en la integración de la 10.1c.
import { describe, expect, it } from "vitest";
import { aprobacionDescuento, calcularLineaVenta } from "../ventas";
import {
  adelantoMinimo,
  costoSublimadoSinIgv,
  estaAtrasado,
  fechaPrometidaPorDefecto,
  margenPedido,
  montosAnticipo,
  montosComprobanteFinal,
  pideAvisoPorRecoger,
  repartirCostoServicios,
  saldoPedido,
  validarAdelanto,
  validarCorregirCosto,
  validarLineasPersonalizacion,
  validarMediosAdelanto,
  validarPagosSaldo,
  validarTipoComprobanteFinal,
  validarTransicion,
} from "./reglas";

const CAMISETA = { cantidad: 1, precioUnitario: "59.90", afectacionIgv: "10" as const };
const NOMBRE_NUMERO = { cantidad: 1, precioUnitario: "20.00", afectacionIgv: "10" as const };

function codigo(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return (e as { codigo?: string }).codigo;
  }
  return undefined;
}

describe("8.1 Adelanto y montos", () => {
  it("PZ-01: total 79.90 pide un adelanto mínimo de 40.00", () => {
    expect(adelantoMinimo("79.90")).toBe("40.00");
  });

  it("PZ-02: 39.90 es menos que el mínimo", () => {
    expect(codigo(() => validarAdelanto({ total: "79.90", adelanto: "39.90" }))).toBe(
      "ADELANTO_MENOR_AL_MINIMO",
    );
  });

  it("PZ-03: el anticipo de 40.00 lleva base 33.90 e IGV 6.10", () => {
    validarAdelanto({ total: "79.90", adelanto: "40.00" });
    expect(montosAnticipo("40.00")).toEqual({
      total: "40.00",
      baseImponible: "33.90",
      igv: "6.10",
    });
  });

  it("PZ-04: el adelanto no pasa del total", () => {
    expect(codigo(() => validarAdelanto({ total: "79.90", adelanto: "80.00" }))).toBe(
      "ADELANTO_MAYOR_AL_TOTAL",
    );
  });

  it("PZ-05: el 100 % es válido y deja saldo 0.00", () => {
    validarAdelanto({ total: "79.90", adelanto: "79.90" });
    expect(saldoPedido("79.90", "79.90")).toBe("0.00");
  });

  it("PZ-06: con total 120.00 el mínimo es 60.00 exacto", () => {
    expect(adelantoMinimo("120.00")).toBe("60.00");
  });

  it("el adelanto es mayor que cero y múltiplo de S/ 0.10", () => {
    expect(codigo(() => validarAdelanto({ total: "79.90", adelanto: "40.05" }))).toBe(
      "ADELANTO_INVALIDO",
    );
    expect(codigo(() => validarAdelanto({ total: "79.90", adelanto: "0" }))).toBe(
      "ADELANTO_INVALIDO",
    );
  });

  it("PZ-09: el adelanto no se paga con saldo de nota de crédito", () => {
    expect(
      codigo(() =>
        validarMediosAdelanto([{ medio: "nota_credito", monto: "40.00", numeroOperacion: null }]),
      ),
    ).toBe("MEDIO_NO_PERMITIDO_EN_ADELANTO");
    validarMediosAdelanto([
      { medio: "efectivo", monto: "50.00", numeroOperacion: null },
      { medio: "yape", monto: "10.00", numeroOperacion: "123" },
    ]);
  });

  it("PZ-10: 5 % de la vendedora no pide aprobación; 6 % pide a la encargada", () => {
    const politica = { topeVendedora: "5", topeEncargada: "15" };
    const cinco = calcularLineaVenta({
      ...CAMISETA,
      descuento: { tipo: "porcentaje", valor: "5" },
    });
    const seis = calcularLineaVenta({ ...CAMISETA, descuento: { tipo: "porcentaje", valor: "6" } });
    expect(aprobacionDescuento({ ...cinco, politica, hayOtraEncargada: true })).toBe("ninguna");
    expect(aprobacionDescuento({ ...seis, politica, hayOtraEncargada: true })).toBe("encargada");
  });
});

describe("8.2 Comprobante final", () => {
  const lineas = [
    calcularLineaVenta({ ...CAMISETA, descuento: null }),
    calcularLineaVenta({ ...NOMBRE_NUMERO, descuento: null }),
  ];

  it("PZ-11: descuenta la base y el IGV del anticipo", () => {
    expect(lineas.map((l) => [l.total, l.baseImponible, l.igv])).toEqual([
      ["59.90", "50.76", "9.14"],
      ["20.00", "16.95", "3.05"],
    ]);
    expect(montosComprobanteFinal(lineas, montosAnticipo("40.00"))).toEqual({
      totalLineas: "79.90",
      baseImponible: "33.81",
      igv: "6.09",
      total: "39.90",
    });
  });

  it("PZ-12: los pagos del saldo deben completarlo", () => {
    expect(
      codigo(() =>
        validarPagosSaldo("39.90", [{ medio: "yape", monto: "39.80", numeroOperacion: "9" }]),
      ),
    ).toBe("PAGO_INSUFICIENTE");
    expect(
      validarPagosSaldo("39.90", [{ medio: "efectivo", monto: "50.00", numeroOperacion: null }])
        .vuelto,
    ).toBe("10.10");
  });

  it("PZ-13: con adelanto del 100 % el comprobante final sale en 0.00 y sin pagos", () => {
    expect(montosComprobanteFinal(lineas, montosAnticipo("79.90"))).toEqual({
      totalLineas: "79.90",
      baseImponible: "0.00",
      igv: "0.00",
      total: "0.00",
    });
    expect(validarPagosSaldo("0.00", [])).toEqual({ pagos: [], vuelto: "0.00" });
    expect(
      codigo(() =>
        validarPagosSaldo("0.00", [{ medio: "efectivo", monto: "1.00", numeroOperacion: null }]),
      ),
    ).toBe("PAGO_EXCEDE");
  });

  it("el anticipo no puede pasar el total de las líneas", () => {
    expect(codigo(() => montosComprobanteFinal(lineas, montosAnticipo("80.00")))).toBe(
      "ADELANTO_MAYOR_AL_TOTAL",
    );
  });

  it("PZ-14: el comprobante final es del mismo tipo que el anticipo", () => {
    expect(codigo(() => validarTipoComprobanteFinal("03", "01"))).toBe(
      "TIPO_COMPROBANTE_DISTINTO_AL_ANTICIPO",
    );
    validarTipoComprobanteFinal("03", "03");
  });

  it("PZ-15: no se entrega un pedido que no está listo", () => {
    expect(codigo(() => validarTransicion("en_taller", "entregar"))).toBe("PEDIDO_NO_LISTO");
    expect(validarTransicion("listo", "entregar")).toBe("entregado");
  });
});

describe("8.3 Costo del sublimado y margen", () => {
  it("PZ-16: con factura, el costo es sin IGV", () => {
    expect(costoSublimadoSinIgv({ monto: "9.44", conFactura: true })).toBe("8.00");
  });

  it("PZ-17: sin factura, el costo es el monto completo", () => {
    expect(costoSublimadoSinIgv({ monto: "8.00", conFactura: false })).toBe("8.00");
  });

  it("PZ-18: margen = venta sin IGV − prenda − sublimado", () => {
    expect(
      margenPedido({ ventaSinIgv: "67.71", costoPrendas: "25.00", costoSublimado: "8.00" }),
    ).toBe("34.71");
  });

  it("PZ-19: el costo se reparte por céntimos entre los servicios", () => {
    expect(repartirCostoServicios([{ total: "20.00" }, { total: "10.00" }], "10.00")).toEqual([
      "6.67",
      "3.33",
    ]);
    expect(repartirCostoServicios([{ total: "20.00" }], "9.99")).toEqual(["9.99"]);
    expect(repartirCostoServicios([{ total: "10.00" }, { total: "10.00" }], "0.00")).toEqual([
      "0.00",
      "0.00",
    ]);
  });

  it("PZ-20: el costo se corrige hasta antes de entregar", () => {
    validarCorregirCosto("listo");
    validarCorregirCosto("en_taller");
    expect(codigo(() => validarCorregirCosto("entregado"))).toBe("PEDIDO_CERRADO");
    expect(codigo(() => validarCorregirCosto("registrado"))).toBe("PEDIDO_NO_EN_TALLER");
  });

  it("el costo del sublimado no es negativo", () => {
    expect(codigo(() => costoSublimadoSinIgv({ monto: "-1.00", conFactura: false }))).toBe(
      "COSTO_INVALIDO",
    );
  });
});

describe("8.4 Líneas del pedido", () => {
  it("PZ-25: prenda de la clienta con su servicio", () => {
    validarLineasPersonalizacion([
      {
        tipo: "prenda_cliente",
        descripcion: "Camiseta del club",
        cantidad: 1,
        detalle: "10 RIVERA",
      },
      { tipo: "servicio", tarifaId: "t1", cantidad: 1, detalle: null },
    ]);
    expect(adelantoMinimo("20.00")).toBe("10.00");
  });

  it("un pedido sin servicio no es personalización", () => {
    expect(
      codigo(() =>
        validarLineasPersonalizacion([
          { tipo: "prenda_stock", skuId: "s1", cantidad: 1, detalle: null },
        ]),
      ),
    ).toBe("SIN_SERVICIO");
  });

  it("cada tipo de línea trae su dato y el detalle no pasa de 2 000 caracteres", () => {
    expect(
      codigo(() =>
        validarLineasPersonalizacion([
          { tipo: "prenda_cliente", descripcion: "  ", cantidad: 1, detalle: null },
          { tipo: "servicio", tarifaId: "t1", cantidad: 1, detalle: null },
        ]),
      ),
    ).toBe("FALTA_DESCRIPCION_PRENDA");
    expect(
      codigo(() =>
        validarLineasPersonalizacion([
          { tipo: "servicio", tarifaId: "t1", cantidad: 1, detalle: "x".repeat(2001) },
        ]),
      ),
    ).toBe("DETALLE_MUY_LARGO");
    expect(
      codigo(() =>
        validarLineasPersonalizacion([
          { tipo: "servicio", tarifaId: "t1", cantidad: 0, detalle: null },
        ]),
      ),
    ).toBe("CANTIDAD_INVALIDA");
  });
});

describe("8.5 Estados, cancelación y abandono", () => {
  const AHORA = new Date("2026-12-17T15:00:00Z");

  it("el camino normal", () => {
    expect(validarTransicion("registrado", "enviar")).toBe("en_taller");
    expect(validarTransicion("en_taller", "recibir", { costoRegistrado: true })).toBe("listo");
    expect(validarTransicion("listo", "entregar")).toBe("entregado");
  });

  it("PZ-26: se cancela en registrado", () => {
    expect(validarTransicion("registrado", "cancelar")).toBe("cancelado");
  });

  it("PZ-27: no se cancela en el taller ni después", () => {
    expect(codigo(() => validarTransicion("en_taller", "cancelar"))).toBe(
      "NO_SE_CANCELA_EN_TALLER",
    );
    expect(codigo(() => validarTransicion("listo", "cancelar"))).toBe("NO_SE_CANCELA_EN_TALLER");
    expect(codigo(() => validarTransicion("entregado", "cancelar"))).toBe("PEDIDO_CERRADO");
  });

  it("PZ-29: sin costo no pasa a listo", () => {
    expect(
      codigo(() => validarTransicion("en_taller", "recibir", { costoRegistrado: false })),
    ).toBe("FALTA_COSTO_SUBLIMADO");
  });

  it("PZ-30: rehacer vuelve al taller", () => {
    expect(validarTransicion("listo", "rehacer")).toBe("en_taller");
  });

  it("PZ-31: se abandona a los 60 días de listo", () => {
    expect(
      validarTransicion("listo", "abandonar", {
        listoEn: new Date("2026-10-18T15:00:00Z"),
        ahora: AHORA,
      }),
    ).toBe("abandonado");
  });

  it("PZ-32: a los 59 días aún no", () => {
    expect(
      codigo(() =>
        validarTransicion("listo", "abandonar", {
          listoEn: new Date("2026-10-19T15:00:00Z"),
          ahora: AHORA,
        }),
      ),
    ).toBe("AUN_NO_SE_ABANDONA");
  });

  it("PZ-P7: aviso de «por recoger» desde los 30 días", () => {
    expect(pideAvisoPorRecoger(new Date("2026-11-17T15:00:00Z"), AHORA)).toBe(true);
    expect(pideAvisoPorRecoger(new Date("2026-11-18T15:00:00Z"), AHORA)).toBe(false);
  });

  it("PZ-33: en el taller con fecha prometida ayer está atrasado", () => {
    expect(estaAtrasado("en_taller", "2026-12-16", AHORA)).toBe(true);
    expect(estaAtrasado("en_taller", "2026-12-17", AHORA)).toBe(false);
    expect(estaAtrasado("listo", "2026-12-01", AHORA)).toBe(false);
  });

  it("PZ-P12: la fecha prometida por defecto es hoy + 7 días (en Lima)", () => {
    // 2026-12-18 03:00 UTC aún es 17 en Lima.
    expect(fechaPrometidaPorDefecto(new Date("2026-12-18T03:00:00Z"))).toBe("2026-12-24");
  });

  it("los estados terminales no cambian", () => {
    expect(codigo(() => validarTransicion("entregado", "enviar"))).toBe("PEDIDO_CERRADO");
    expect(codigo(() => validarTransicion("abandonado", "entregar"))).toBe("PEDIDO_CERRADO");
    expect(codigo(() => validarTransicion("registrado", "recibir"))).toBe("TRANSICION_INVALIDA");
  });
});
