import { describe, expect, it } from "vitest";
import type { CuponParaCalculo, LineaParaCupon } from "../cupones";
import type { ZonaEnvio } from "../envios";
import { ErrorDeNegocio } from "../errores";
import { elegirOrigenDelPedido, type AlmacenParaPedido } from "./origen";
import {
  calcularPedidoWeb,
  compararConEsperado,
  debeGuardarRespuesta,
  decidirCancelacion,
  decidirIdempotencia,
  DURACION_RESERVA_WEB_MS,
  hashDeCuerpo,
  MAX_UNIDADES_POR_SKU_WEB,
  validarDocumentoPedidoWeb,
  validarLineasPedidoWeb,
  venceEnPedidoWeb,
  type LineaPedidoWeb,
} from "./pedido-web";

// Casos de docs/modulos/pedido-web.md, sección 4 (aprobada por Andrés el 2026-12-12).

const linea = (
  skuId: string,
  precio: string,
  costo: string,
  cantidad = 1,
  extra: Partial<LineaParaCupon> = {},
): LineaPedidoWeb => ({
  skuId,
  cantidad,
  precioUnitario: precio,
  afectacionIgv: "10",
  categorias: ["cat-calzado"],
  marcaId: "marca-1",
  enLiquidacion: false,
  esBolsa: false,
  descuentoManual: null,
  costoPromedio: costo,
  ...extra,
});
const A = (n = 1) => linea("A", "199.90", "110.00", n);
const B = (n = 1) => linea("B", "89.90", "40.00", n);
const C = (n = 1) => linea("C", "19.90", "18.50", n);

const ahora = new Date("2026-12-12T15:00:00Z");
const zonas: ZonaEnvio[] = [
  {
    id: "z-centro",
    nombre: "Lima centro",
    tipo: "lima_callao",
    activa: true,
    destinos: ["150122"],
    tarifas: [
      {
        tarifa: "10.00",
        envioGratisDesde: "199.00",
        diasMin: 1,
        diasMax: 2,
        vigenteDesde: new Date("2026-01-01T05:00:00Z"),
        vigenteHasta: null,
      },
    ],
  },
];
const miraflores = { entrega: "despacho" as const, ubigeo: "150122" };
const recojo = { entrega: "recojo" as const };

const cupon = (c: Partial<CuponParaCalculo>): CuponParaCalculo => ({
  tipo: "porcentaje",
  valor: "10.00",
  alcance: "pedido",
  categoriaId: null,
  marcaId: null,
  compraMinima: null,
  topeDescuento: null,
  aprobadoBajoCosto: false,
  ...c,
});
const VERANO10 = cupon({});
const ENVIOGRATIS = cupon({ tipo: "envio_gratis", valor: null });

describe("calcularPedidoWeb: montos (4.1)", () => {
  it("PW-01: A + B a Miraflores sin cupón: envío gratis por monto, total 289.80", () => {
    const r = calcularPedidoWeb({
      lineas: [A(), B()],
      cupon: null,
      entrega: miraflores,
      zonas,
      ahora,
    });
    expect(r.lineas.map((l) => [l.skuId, l.precioUnitario, l.total, l.descuento])).toEqual([
      ["A", "199.90", "199.90", "0.00"],
      ["B", "89.90", "89.90", "0.00"],
    ]);
    expect(r.envio).toMatchObject({ bruto: "10.00", total: "0.00", motivo: "monto" });
    expect(r.descuento).toBe("0.00");
    expect(r.total).toBe("289.80");
    expect(r.cuponAplicado).toBe(false);
  });

  it("PW-03: 1 B a Miraflores paga envío 10.00 (89.90 < 199.00), total 99.90", () => {
    const r = calcularPedidoWeb({ lineas: [B()], cupon: null, entrega: miraflores, zonas, ahora });
    expect(r.envio).toMatchObject({ total: "10.00", motivo: "tarifa" });
    expect(r.total).toBe("99.90");
  });

  it("PW-05: VERANO10 en A: descuento 19.99, envío 10.00 (179.91 < 199.00), total 189.91", () => {
    const r = calcularPedidoWeb({
      lineas: [A()],
      cupon: VERANO10,
      entrega: miraflores,
      zonas,
      ahora,
    });
    expect(r.lineas[0]).toMatchObject({
      descuento: "19.99",
      total: "179.91",
      participaCupon: true,
    });
    expect(r.envio).toMatchObject({ total: "10.00", motivo: "tarifa" });
    expect(r.descuento).toBe("19.99");
    expect(r.total).toBe("189.91");
    expect(r.cuponAplicado).toBe(true);
    expect(r.descuentoCupon).toBe("19.99");
  });

  it("PW-06: C quedaría bajo costo: no participa; A sí; envío gratis por monto, total 199.81", () => {
    const r = calcularPedidoWeb({
      lineas: [C(), A()],
      cupon: VERANO10,
      entrega: miraflores,
      zonas,
      ahora,
    });
    expect(r.lineas[0]).toMatchObject({
      skuId: "C",
      descuento: "0.00",
      total: "19.90",
      participaCupon: false,
    });
    expect(r.lineas[1]).toMatchObject({ skuId: "A", descuento: "19.99", participaCupon: true });
    expect(r.envio).toMatchObject({ total: "0.00", motivo: "monto" });
    expect(r.total).toBe("199.81");
  });

  it("PW-07: ENVIOGRATIS en 1 B a Miraflores: envío 0.00 por cupón, total 89.90", () => {
    const r = calcularPedidoWeb({
      lineas: [B()],
      cupon: ENVIOGRATIS,
      entrega: miraflores,
      zonas,
      ahora,
    });
    expect(r.envio).toMatchObject({
      bruto: "10.00",
      descuento: "10.00",
      total: "0.00",
      motivo: "cupon",
    });
    expect(r.cuponAplicado).toBe(true);
    expect(r.descuento).toBe("10.00");
    expect(r.descuentoCupon).toBe("10.00");
    expect(r.total).toBe("89.90");
    expect(r.lineas[0]?.participaCupon).toBe(false);
  });

  it("PW-08: ENVIOGRATIS con 199.70 en productos: ya es gratis por monto, el cupón no se aplica", () => {
    const r = calcularPedidoWeb({
      lineas: [B(2), C()],
      cupon: ENVIOGRATIS,
      entrega: miraflores,
      zonas,
      ahora,
    });
    expect(r.envio).toMatchObject({ total: "0.00", motivo: "monto" });
    expect(r.cuponAplicado).toBe(false);
    expect(r.descuentoCupon).toBe("0.00");
    expect(r.total).toBe("199.70");
  });

  it("PW-09: recojo: envío 0.00 con motivo recojo", () => {
    const r = calcularPedidoWeb({ lineas: [B()], cupon: null, entrega: recojo, zonas, ahora });
    expect(r.envio).toMatchObject({ bruto: "0.00", total: "0.00", motivo: "recojo" });
    expect(r.total).toBe("89.90");
  });

  it("PW-24: despacho a Cusco: ENVIO_SIN_COBERTURA", () => {
    expect(() =>
      calcularPedidoWeb({
        lineas: [B()],
        cupon: null,
        entrega: { entrega: "despacho", ubigeo: "080101" },
        zonas,
        ahora,
      }),
    ).toThrow(expect.objectContaining({ codigo: "ENVIO_SIN_COBERTURA" }));
  });

  it("la base y el IGV de cada línea cuadran con su total", () => {
    const r = calcularPedidoWeb({
      lineas: [A(), B()],
      cupon: VERANO10,
      entrega: miraflores,
      zonas,
      ahora,
    });
    for (const l of r.lineas) {
      expect((Number(l.baseImponible) * 100 + Number(l.igv) * 100) / 100).toBeCloseTo(
        Number(l.total),
        2,
      );
    }
  });
});

describe("compararConEsperado (regla 3, PW5)", () => {
  const calculado = calcularPedidoWeb({
    lineas: [A(), B()],
    cupon: null,
    entrega: miraflores,
    zonas,
    ahora,
  });
  const esperado = {
    lineas: [
      { skuId: "A", precioUnitario: "199.90" },
      { skuId: "B", precioUnitario: "89.90" },
    ],
    envio: "0.00",
    total: "289.80",
  };

  it("todo igual: coincide", () => {
    expect(compararConEsperado(calculado, esperado)).toBe(true);
  });

  it("PW-02: la tienda espera A a 189.90: no coincide", () => {
    expect(
      compararConEsperado(calculado, {
        ...esperado,
        lineas: [{ skuId: "A", precioUnitario: "189.90" }, esperado.lineas[1]!],
      }),
    ).toBe(false);
  });

  it("PW-03: la tienda espera envío 0.00 y es 10.00: no coincide", () => {
    const solo = calcularPedidoWeb({
      lineas: [B()],
      cupon: null,
      entrega: miraflores,
      zonas,
      ahora,
    });
    expect(
      compararConEsperado(solo, {
        lineas: [{ skuId: "B", precioUnitario: "89.90" }],
        envio: "0.00",
        total: "99.90",
      }),
    ).toBe(false);
  });

  it("PW-04: un céntimo menos en el total basta", () => {
    expect(compararConEsperado(calculado, { ...esperado, total: "289.79" })).toBe(false);
  });

  it("un céntimo más también (los dos sentidos)", () => {
    expect(compararConEsperado(calculado, { ...esperado, total: "289.81" })).toBe(false);
  });
});

describe("validarLineasPedidoWeb y documento", () => {
  it(`PW-28: hasta ${MAX_UNIDADES_POR_SKU_WEB} unidades por SKU; 11 se rechaza`, () => {
    expect(() => validarLineasPedidoWeb([{ skuId: "A", cantidad: 10 }])).not.toThrow();
    expect(() => validarLineasPedidoWeb([{ skuId: "A", cantidad: 11 }])).toThrow(
      expect.objectContaining({ codigo: "CANTIDAD_MAXIMA_WEB" }),
    );
  });

  it("el mismo SKU repartido en dos líneas suma (6 + 5 = 11 se rechaza)", () => {
    expect(() =>
      validarLineasPedidoWeb([
        { skuId: "A", cantidad: 6 },
        { skuId: "A", cantidad: 5 },
      ]),
    ).toThrow(ErrorDeNegocio);
  });

  it("PW-26: factura con RUC de dígito verificador errado: RUC_INVALIDO", () => {
    expect(() =>
      validarDocumentoPedidoWeb({ tipo: "ruc", numero: "20100047219" }, "factura"),
    ).toThrow(expect.objectContaining({ codigo: "RUC_INVALIDO" }));
    expect(() =>
      validarDocumentoPedidoWeb({ tipo: "ruc", numero: "20100047218" }, "factura"),
    ).not.toThrow();
  });

  it("PW-25: factura con DNI se rechaza", () => {
    expect(() => validarDocumentoPedidoWeb({ tipo: "dni", numero: "45678912" }, "factura")).toThrow(
      ErrorDeNegocio,
    );
  });
});

describe("origen del pedido con los datos de la spec (4.2)", () => {
  const disponible = (a: number, b: number, c: number) =>
    new Map([
      ["A", a],
      ["B", b],
      ["C", c],
    ]);
  const almacenes: AlmacenParaPedido[] = [
    { almacenId: "central", tipo: "central", disponiblePorSku: disponible(3, 0, 10) },
    { almacenId: "tda1", tipo: "tienda", disponiblePorSku: disponible(2, 4, 0) },
    { almacenId: "tda2", tipo: "tienda", disponiblePorSku: disponible(1, 6, 0) },
  ];
  const origen = (lineas: { skuId: string; cantidad: number }[], soloAlmacenId?: string) =>
    elegirOrigenDelPedido(lineas, almacenes, 1, soloAlmacenId ? { soloAlmacenId } : {});

  it("PW-10: 1 A sale del central", () => {
    expect(origen([{ skuId: "A", cantidad: 1 }])).toEqual({ ok: true, almacenId: "central" });
  });
  it("PW-11: 1 A + 1 B sale de TDA1", () => {
    expect(
      origen([
        { skuId: "A", cantidad: 1 },
        { skuId: "B", cantidad: 1 },
      ]),
    ).toEqual({ ok: true, almacenId: "tda1" });
  });
  it("PW-11b: 2 A + 1 B: sin almacén único", () => {
    expect(
      origen([
        { skuId: "A", cantidad: 2 },
        { skuId: "B", cantidad: 1 },
      ]),
    ).toEqual({ ok: false, motivo: "sin_almacen_unico" });
  });
  it("PW-12: 1 B sale de TDA2 (más unidades)", () => {
    expect(origen([{ skuId: "B", cantidad: 1 }])).toEqual({ ok: true, almacenId: "tda2" });
  });
  it("PW-14: 4 A sin almacén único; 5 A sin stock", () => {
    expect(origen([{ skuId: "A", cantidad: 4 }])).toEqual({
      ok: false,
      motivo: "sin_almacen_unico",
    });
    expect(origen([{ skuId: "A", cantidad: 5 }])).toEqual({ ok: false, motivo: "sin_stock" });
  });
  it("PW-15: recojo en TDA2 de 1 A (la guardada): sin stock aunque el central tenga", () => {
    expect(origen([{ skuId: "A", cantidad: 1 }], "tda2")).toEqual({
      ok: false,
      motivo: "sin_stock",
    });
  });
});

describe("reserva de 30 minutos (PW-18)", () => {
  it("vence a los 30 min exactos", () => {
    const creado = new Date("2026-12-12T15:00:00Z");
    expect(DURACION_RESERVA_WEB_MS).toBe(30 * 60_000);
    expect(venceEnPedidoWeb(creado).toISOString()).toBe("2026-12-12T15:30:00.000Z");
  });
});

describe("idempotencia (4.4)", () => {
  const cuerpo = { b: 1, a: { y: [1, 2], x: "ñ" } };

  it("el hash no depende del orden de las claves", () => {
    expect(hashDeCuerpo(cuerpo)).toBe(hashDeCuerpo({ a: { x: "ñ", y: [1, 2] }, b: 1 }));
    expect(hashDeCuerpo(cuerpo)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("un cambio en el cuerpo cambia el hash", () => {
    expect(hashDeCuerpo(cuerpo)).not.toBe(hashDeCuerpo({ ...cuerpo, b: 2 }));
  });

  it("clave nueva: se procesa", () => {
    expect(decidirIdempotencia(null, "h1")).toEqual({ tipo: "nueva" });
  });

  it("PW-31: misma clave y mismo cuerpo: repite la respuesta guardada", () => {
    const guardada = { hashCuerpo: "h1", estadoHttp: 201, respuesta: { pedido_id: "PW-000001" } };
    expect(decidirIdempotencia(guardada, "h1")).toEqual({
      tipo: "repetir",
      estadoHttp: 201,
      respuesta: { pedido_id: "PW-000001" },
    });
  });

  it("PW-32: misma clave y otro cuerpo: clave reutilizada", () => {
    const guardada = { hashCuerpo: "h1", estadoHttp: 201, respuesta: {} };
    expect(decidirIdempotencia(guardada, "h2")).toEqual({ tipo: "reutilizada" });
  });

  it("PW-34: se guardan 201, 409 y los 422 de negocio; no los 422 de esquema ni los 5xx", () => {
    expect(debeGuardarRespuesta(201, null)).toBe(true);
    expect(debeGuardarRespuesta(409, "precio_cambio")).toBe(true);
    expect(debeGuardarRespuesta(409, "sin_stock")).toBe(true);
    expect(debeGuardarRespuesta(422, "cupon_invalido")).toBe(true);
    expect(debeGuardarRespuesta(422, "envio_sin_cobertura")).toBe(true);
    expect(debeGuardarRespuesta(422, "sku_no_disponible")).toBe(true);
    expect(debeGuardarRespuesta(422, "solicitud_invalida")).toBe(false);
    expect(debeGuardarRespuesta(422, "clave_reutilizada")).toBe(false);
    expect(debeGuardarRespuesta(500, "error_interno")).toBe(false);
  });
});

describe("cancelar (4.5)", () => {
  const vence = new Date("2026-12-12T15:30:00Z");
  const antes = new Date("2026-12-12T15:10:00Z");

  it("PW-40: esperando pago y vigente: se cancela", () => {
    expect(decidirCancelacion({ estado: "esperando_pago", venceEn: vence }, antes)).toEqual({
      tipo: "cancelar",
    });
  });

  it("PW-41: ya cancelado: responde cancelado sin cambiar nada", () => {
    expect(decidirCancelacion({ estado: "cancelado", venceEn: vence }, antes)).toEqual({
      tipo: "responder",
      estado: "cancelado",
    });
  });

  it("PW-42: vencido: responde vencido sin cambiarlo", () => {
    expect(decidirCancelacion({ estado: "vencido", venceEn: vence }, antes)).toEqual({
      tipo: "responder",
      estado: "vencido",
    });
  });

  it("esperando pago pero ya pasó vence_en (la tarea aún no corrió): responde vencido", () => {
    expect(decidirCancelacion({ estado: "esperando_pago", venceEn: vence }, vence)).toEqual({
      tipo: "responder",
      estado: "vencido",
    });
  });

  it("PW-43: pagado o despachado: PEDIDO_PAGADO", () => {
    for (const estado of ["pagado", "despachado"] as const) {
      expect(() => decidirCancelacion({ estado, venceEn: vence }, antes)).toThrow(
        expect.objectContaining({ codigo: "PEDIDO_PAGADO" }),
      );
    }
  });
});
