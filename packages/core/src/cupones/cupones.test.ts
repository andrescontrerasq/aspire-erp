import { describe, expect, it } from "vitest";
import {
  aplicarCupon,
  cambioPierdeAprobacion,
  canalDeCupon,
  consumirUsoReservado,
  decidirEstadoAlGuardar,
  estadoUso,
  limitesVigencia,
  normalizarCodigoCupon,
  productosBajoCostoAlGuardar,
  validarCompraMinima,
  validarDescuentoManualEnLinea,
  validarUnCuponPorPedido,
  validarUsoCupon,
  type CanalCupon,
  type CuponParaUso,
  type LineaParaCupon,
  type ResultadoCupon,
  type UsoCupon,
} from ".";
import type { Actor } from "../acceso";
import { aTexto, monto, sumar } from "../dinero";
import { calcularLineaVenta } from "../ventas/montos";
import { totalesPedido } from "../pedidos/reglas";

// docs/modulos/cupones.md: datos de la sección 3 y casos de la sección 4 (aprobados el 2026-12-09).

const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });
const error = (c: string, mensaje: string): unknown =>
  expect.objectContaining({ codigo: c, message: mensaje });

// --- Catálogo de la sección 3 -----------------------------------------------------------

const CATALOGO = {
  Z: { precio: "299.90", categorias: ["running", "calzado"], marca: "andina", costo: "150.00" },
  C: { precio: "59.90", categorias: ["camisetas", "ropa"], marca: "pacifico", costo: "25.00" },
  B: { precio: "200.20", categorias: ["ropa"], marca: "andina", costo: "90.00" },
  M: { precio: "12.90", categorias: ["accesorios"], marca: "andina", costo: "4.00" },
  P: { precio: "50.00", categorias: ["accesorios"], marca: "pacifico", costo: "20.00" },
  G: { precio: "49.90", categorias: ["accesorios"], marca: "andina", costo: "18.00" },
  L: { precio: "79.90", categorias: ["ropa"], marca: "pacifico", costo: "60.00" },
} as const;

type Clave = keyof typeof CATALOGO;

function linea(clave: Clave, cantidad = 1, cambios: Partial<LineaParaCupon> = {}): LineaParaCupon {
  const p = CATALOGO[clave];
  return {
    cantidad,
    precioUnitario: p.precio,
    afectacionIgv: "10",
    categorias: p.categorias,
    marcaId: p.marca,
    enLiquidacion: clave === "L",
    esBolsa: false,
    descuentoManual: null,
    costoPromedio: p.costo,
    ...cambios,
  };
}

function cupon(cambios: Partial<CuponParaUso> = {}): CuponParaUso {
  return {
    id: "cupon-1",
    codigo: "VERANO10",
    estado: "activo",
    tipo: "porcentaje",
    valor: "10.00",
    alcance: "pedido",
    categoriaId: null,
    marcaId: null,
    canalWeb: true,
    canalTienda: true,
    canalChat: true,
    vigenteDesde: null,
    vigenteHasta: null,
    usosMaximos: null,
    usosPorDocumento: null,
    compraMinima: null,
    topeDescuento: null,
    aprobadoBajoCosto: false,
    ...cambios,
  };
}

const VERANO10 = cupon();
const VERANO5 = cupon({ codigo: "VERANO5", valor: "5.00" });
const BIENVENIDA20 = cupon({ codigo: "BIENVENIDA20", tipo: "monto_fijo", valor: "20.00" });
const ENVIOGRATIS = cupon({
  codigo: "ENVIOGRATIS",
  tipo: "envio_gratis",
  valor: null,
  canalTienda: false,
});
const ROPA20 = cupon({
  codigo: "ROPA20",
  valor: "20.00",
  alcance: "categoria",
  categoriaId: "ropa",
});
const ANDINA10 = cupon({ codigo: "ANDINA10", alcance: "marca", marcaId: "andina" });
const MIN150 = cupon({ codigo: "MIN150", compraMinima: "150.00" });
const ACC150 = cupon({
  codigo: "ACC150",
  alcance: "categoria",
  categoriaId: "accesorios",
  compraMinima: "150.00",
});
const TOPE50 = cupon({ codigo: "TOPE50", topeDescuento: "50.00" });
const OFERTA60 = cupon({
  codigo: "OFERTA60",
  valor: "60.00",
  alcance: "categoria",
  categoriaId: "ropa",
});

const DESPACHO_15 = { entrega: "despacho", costo: "15.00" } as const;

/** Descuento y total de cada línea (`null` si no participa) y el total que paga la clienta. */
function resumen(resultado: ResultadoCupon, lineas: readonly LineaParaCupon[]) {
  if (!resultado.aplicado) throw new Error(`No aplicó: ${resultado.aviso}`);
  const filas = resultado.lineas.map((l) =>
    l.participa ? { descuento: l.montos.descuento, total: l.montos.total } : null,
  );
  const totales = resultado.lineas.map((l, i) => {
    if (l.participa) return monto(l.montos.total);
    const datos = lineas[i];
    if (!datos) throw new Error("línea sin datos");
    return monto(datos.precioUnitario).times(datos.cantidad);
  });
  const envio = resultado.envio ? monto(resultado.envio.total) : monto("0");
  return {
    lineas: filas,
    total: aTexto(sumar(...totales, envio)),
    descuentoTotal: resultado.descuentoTotal,
  };
}

function aplicar(
  c: CuponParaUso,
  canal: CanalCupon,
  lineas: LineaParaCupon[],
  envio: { entrega: "despacho" | "recojo"; costo: string } | null = null,
) {
  return aplicarCupon({ cupon: c, canal, lineas, envio });
}

function participa(resultado: ResultadoCupon, indice: number) {
  if (!resultado.aplicado) throw new Error(`No aplicó: ${resultado.aviso}`);
  const l = resultado.lineas[indice];
  if (!l?.participa) throw new Error(`La línea ${String(indice)} no participa`);
  return l.montos;
}

// --- 4.1 Porcentaje y redondeo por canal ------------------------------------------------

describe("4.1 Porcentaje y redondeo por canal", () => {
  it("CU-01: web, 3 M con VERANO10: descuento 3.87, total 34.83, base 29.52, IGV 5.31", () => {
    const r = aplicar(VERANO10, "web", [linea("M", 3)]);
    expect(participa(r, 0)).toEqual({
      bruto: "38.70",
      descuento: "3.87",
      total: "34.83",
      baseImponible: "29.52",
      igv: "5.31",
      valorUnitario: "9.838983",
    });
  });

  it("CU-02: caja, lo mismo: 34.83 sube a 34.90; descuento 3.80; base 29.58, IGV 5.32", () => {
    const m = participa(aplicar(VERANO10, "tienda", [linea("M", 3)]), 0);
    expect(m).toMatchObject({
      descuento: "3.80",
      total: "34.90",
      baseImponible: "29.58",
      igv: "5.32",
    });
  });

  it("CU-03: chat, igual que la caja", () => {
    const m = participa(aplicar(VERANO10, "chat", [linea("M", 3)]), 0);
    expect(m).toMatchObject({ descuento: "3.80", total: "34.90" });
  });

  it("CU-04: web, 1 C con VERANO5: 2.995 se redondea a favor de la tienda (2.99, 56.91)", () => {
    const m = participa(aplicar(VERANO5, "web", [linea("C")]), 0);
    expect(m).toMatchObject({ descuento: "2.99", total: "56.91" });
  });

  it("CU-05: caja, 1 C con VERANO5: 56.905 sube a 57.00; descuento 2.90", () => {
    const m = participa(aplicar(VERANO5, "tienda", [linea("C")]), 0);
    expect(m).toMatchObject({ descuento: "2.90", total: "57.00" });
  });

  it("CU-06: web, Z + C con VERANO10: 269.91 y 53.91; total 323.82", () => {
    const lineas = [linea("Z"), linea("C")];
    expect(resumen(aplicar(VERANO10, "web", lineas), lineas)).toEqual({
      lineas: [
        { descuento: "29.99", total: "269.91" },
        { descuento: "5.99", total: "53.91" },
      ],
      total: "323.82",
      descuentoTotal: "35.98",
    });
  });

  it("CU-07: caja, Z + C con VERANO10, por línea: 270.00 y 54.00; total 324.00", () => {
    const lineas = [linea("Z"), linea("C")];
    expect(resumen(aplicar(VERANO10, "tienda", lineas), lineas)).toEqual({
      lineas: [
        { descuento: "29.90", total: "270.00" },
        { descuento: "5.90", total: "54.00" },
      ],
      total: "324.00",
      descuentoTotal: "35.80",
    });
  });
});

// --- 4.2 Monto fijo ---------------------------------------------------------------------

describe("4.2 Monto fijo", () => {
  it("CU-08: web, Z + C + M con BIENVENIDA20: truncado y el céntimo a la línea mayor", () => {
    const lineas = [linea("Z"), linea("C"), linea("M")];
    const r = aplicar(BIENVENIDA20, "web", lineas);
    expect(resumen(r, lineas)).toEqual({
      lineas: [
        { descuento: "16.10", total: "283.80" },
        { descuento: "3.21", total: "56.69" },
        { descuento: "0.69", total: "12.21" },
      ],
      total: "352.70",
      descuentoTotal: "20.00",
    });
    expect(participa(r, 0)).toMatchObject({ baseImponible: "240.51", igv: "43.29" });
    expect(participa(r, 1)).toMatchObject({ baseImponible: "48.04", igv: "8.65" });
    expect(participa(r, 2)).toMatchObject({ baseImponible: "10.35", igv: "1.86" });
  });

  it.each(["tienda", "chat"] as const)(
    "CU-09: %s, lo mismo, con repartirDescuentoTotal: 283.80, 56.70 y 12.20",
    (canal) => {
      const lineas = [linea("Z"), linea("C"), linea("M")];
      expect(resumen(aplicar(BIENVENIDA20, canal, lineas), lineas)).toEqual({
        lineas: [
          { descuento: "16.10", total: "283.80" },
          { descuento: "3.20", total: "56.70" },
          { descuento: "0.70", total: "12.20" },
        ],
        total: "352.70",
        descuentoTotal: "20.00",
      });
    },
  );

  it.each(["web", "tienda", "chat"] as const)(
    "CU-10: %s, BIENVENIDA20 con 1 M (12.90) se rechaza",
    (canal) => {
      expect(() => aplicar(BIENVENIDA20, canal, [linea("M")])).toThrow(
        error("CUPON_MINIMO", "Tu compra debe superar S/ 20.00 para usar este cupón"),
      );
    },
  );
});

// --- 4.3 Envío gratis -------------------------------------------------------------------

describe("4.3 Envío gratis", () => {
  it("CU-11: chat, despacho, 1 C + envío 15.00: la línea de envío queda en 0.00", () => {
    const r = aplicar(ENVIOGRATIS, "chat", [linea("C")], DESPACHO_15);
    if (!r.aplicado) throw new Error("debía aplicar");
    expect(r.lineas).toEqual([{ participa: false, motivo: "envio_gratis", aviso: null }]);
    expect(r.envio).toEqual({
      bruto: "15.00",
      descuento: "15.00",
      total: "0.00",
      baseImponible: "0.00",
      igv: "0.00",
    });
    expect(r.descuentoTotal).toBe("15.00");

    // El pedido por chat: el producto sin cambio y el envío con descuento total.
    const c = calcularLineaVenta({
      cantidad: 1,
      precioUnitario: "59.90",
      afectacionIgv: "10",
      descuento: null,
    });
    const t = totalesPedido([c], "15.00", { envioGratis: true });
    expect(t.envio).toEqual(r.envio);
    expect(t).toMatchObject({ bruto: "74.90", descuento: "15.00", total: "59.90" });
  });

  it("CU-12: web, despacho de S/ 10.00, 1 C: envío bruto 10.00, descuento 10.00, total 0.00", () => {
    const lineas = [linea("C")];
    const r = aplicar(ENVIOGRATIS, "web", lineas, { entrega: "despacho", costo: "10.00" });
    if (!r.aplicado) throw new Error("debía aplicar");
    expect(r.envio).toMatchObject({ bruto: "10.00", descuento: "10.00", total: "0.00" });
    expect(resumen(r, lineas).total).toBe("59.90");
  });

  it("CU-13: caja, ENVIOGRATIS se rechaza por canal", () => {
    expect(() =>
      validarUsoCupon({
        cupon: ENVIOGRATIS,
        canal: "tienda",
        ahora: new Date(),
        documento: null,
        usos: [],
      }),
    ).toThrow(error("CUPON_CANAL", "Este cupón no vale en la tienda"));
  });

  it.each(["chat", "web"] as const)("CU-14: %s, recojo en tienda: no hay envío", (canal) => {
    expect(() =>
      aplicar(ENVIOGRATIS, canal, [linea("C")], { entrega: "recojo", costo: "0.00" }),
    ).toThrow(error("CUPON_SIN_ENVIO", "Este cupón es de envío gratis y tu pedido no tiene envío"));
  });

  it("CU-15: web, el envío ya es gratis: el cupón no se aplica (no gasta uso)", () => {
    const r = aplicar(ENVIOGRATIS, "web", [linea("Z")], { entrega: "despacho", costo: "0.00" });
    expect(r).toEqual({ aplicado: false, aviso: "Tu envío ya es gratis" });
  });
});

// --- 4.4 Alcance y liquidación ----------------------------------------------------------

describe("4.4 Alcance y liquidación", () => {
  it("CU-16: web, C + M con ROPA20: C 47.92, M sin descuento; total 60.82", () => {
    const lineas = [linea("C"), linea("M")];
    const r = aplicar(ROPA20, "web", lineas);
    expect(resumen(r, lineas)).toEqual({
      lineas: [{ descuento: "11.98", total: "47.92" }, null],
      total: "60.82",
      descuentoTotal: "11.98",
    });
    if (!r.aplicado) throw new Error("debía aplicar");
    expect(r.lineas[1]).toEqual({ participa: false, motivo: "fuera_de_alcance", aviso: null });
  });

  it("CU-17: caja, C + M con ROPA20: C 48.00 (descuento 11.90); total 60.90", () => {
    const lineas = [linea("C"), linea("M")];
    expect(resumen(aplicar(ROPA20, "tienda", lineas), lineas)).toEqual({
      lineas: [{ descuento: "11.90", total: "48.00" }, null],
      total: "60.90",
      descuentoTotal: "11.90",
    });
  });

  it("CU-18: web, B + C con ROPA20: la categoría incluye sus subcategorías", () => {
    const lineas = [linea("B"), linea("C")];
    expect(resumen(aplicar(ROPA20, "web", lineas), lineas).lineas).toEqual([
      { descuento: "40.04", total: "160.16" },
      { descuento: "11.98", total: "47.92" },
    ]);
  });

  it("CU-19: web, Z + C con ANDINA10: solo Z; total 329.81", () => {
    const lineas = [linea("Z"), linea("C")];
    expect(resumen(aplicar(ANDINA10, "web", lineas), lineas)).toEqual({
      lineas: [{ descuento: "29.99", total: "269.91" }, null],
      total: "329.81",
      descuentoTotal: "29.99",
    });
  });

  it("CU-20: caja, Z + C con ANDINA10: Z 270.00; total 329.90", () => {
    const lineas = [linea("Z"), linea("C")];
    expect(resumen(aplicar(ANDINA10, "tienda", lineas), lineas)).toMatchObject({
      lineas: [{ descuento: "29.90", total: "270.00" }, null],
      total: "329.90",
    });
  });

  it.each(["web", "tienda", "chat"] as const)("CU-21: %s, solo C con ANDINA10", (canal) => {
    expect(() => aplicar(ANDINA10, canal, [linea("C")])).toThrow(
      error("CUPON_SIN_ALCANCE", "Ningún producto de tu compra participa de este cupón"),
    );
  });

  it("CU-22: web, C + L con VERANO10: L en liquidación no participa; total 133.81", () => {
    const lineas = [linea("C"), linea("L")];
    const r = aplicar(VERANO10, "web", lineas);
    expect(resumen(r, lineas)).toMatchObject({
      lineas: [{ descuento: "5.99", total: "53.91" }, null],
      total: "133.81",
    });
    if (!r.aplicado) throw new Error("debía aplicar");
    expect(r.lineas[1]).toEqual({ participa: false, motivo: "liquidacion", aviso: null });
  });

  it.each(["web", "tienda", "chat"] as const)(
    "CU-23: %s, solo L con VERANO10 se rechaza",
    (canal) => {
      expect(() => aplicar(VERANO10, canal, [linea("L")])).toThrow(codigo("CUPON_SIN_ALCANCE"));
    },
  );

  it.each(["tienda", "chat"] as const)(
    "P1: en %s, una línea con descuento manual de motivo liquidación no participa",
    (canal) => {
      const lineas = [linea("C"), linea("P", 1, { descuentoManual: { motivo: "liquidacion" } })];
      const r = aplicar(VERANO10, canal, lineas);
      if (!r.aplicado) throw new Error("debía aplicar");
      expect(r.lineas[1]).toEqual({ participa: false, motivo: "liquidacion", aviso: null });
    },
  );
});

// --- 4.5 Compra mínima ------------------------------------------------------------------

describe("4.5 Compra mínima (sobre el bruto del alcance)", () => {
  it.each(["web", "tienda", "chat"] as const)(
    "CU-24: %s, 3 P (150.00) con MIN150: descuento 15.00, total 135.00",
    (canal) => {
      const lineas = [linea("P", 3)];
      expect(resumen(aplicar(MIN150, canal, lineas), lineas)).toEqual({
        lineas: [{ descuento: "15.00", total: "135.00" }],
        total: "135.00",
        descuentoTotal: "15.00",
      });
    },
  );

  it("CU-25: 2 P + G (149.90) con MIN150 se rechaza", () => {
    expect(() => aplicar(MIN150, "web", [linea("P", 2), linea("G")])).toThrow(
      error("CUPON_MINIMO", "Tu compra no llega al mínimo de S/ 150.00"),
    );
  });

  it("CU-26: función pura: 149.99 no llega a 150.00; 150.00 sí", () => {
    expect(() => validarCompraMinima("149.99", "150.00")).toThrow(codigo("CUPON_MINIMO"));
    expect(() => validarCompraMinima("150.00", "150.00")).not.toThrow();
  });

  it("CU-27: 2 P + C con ACC150: en Accesorios solo hay 100.00", () => {
    expect(() => aplicar(ACC150, "tienda", [linea("P", 2), linea("C")])).toThrow(
      codigo("CUPON_MINIMO"),
    );
  });

  it("CU-28: 2 P + L con MIN150: L en liquidación no cuenta; quedan 100.00", () => {
    expect(() => aplicar(MIN150, "web", [linea("P", 2), linea("L")])).toThrow(
      codigo("CUPON_MINIMO"),
    );
  });

  it("CU-29: el mínimo se mide antes del cupón: 3 P con MIN150 aplica aunque quede 135.00", () => {
    const r = aplicar(MIN150, "web", [linea("P", 3)]);
    expect(participa(r, 0).total).toBe("135.00");
  });
});

// --- 4.6 Tope ---------------------------------------------------------------------------

describe("4.6 Tope de descuento", () => {
  it.each(["web", "tienda", "chat"] as const)(
    "CU-30: %s, 10 P (500.00) con TOPE50: 50.00 = tope; total 450.00",
    (canal) => {
      const lineas = [linea("P", 10)];
      expect(resumen(aplicar(TOPE50, canal, lineas), lineas)).toEqual({
        lineas: [{ descuento: "50.00", total: "450.00" }],
        total: "450.00",
        descuentoTotal: "50.00",
      });
    },
  );

  it("CU-31: web, Z + B (500.10): 50.01 pasa el tope; 50.00 repartido como monto fijo", () => {
    const lineas = [linea("Z"), linea("B")];
    expect(resumen(aplicar(TOPE50, "web", lineas), lineas)).toEqual({
      lineas: [
        { descuento: "29.99", total: "269.91" },
        { descuento: "20.01", total: "180.19" },
      ],
      total: "450.10",
      descuentoTotal: "50.00",
    });
  });

  it.each(["tienda", "chat"] as const)(
    "CU-32: %s, Z + B con TOPE50: repartirDescuentoTotal a 450.10",
    (canal) => {
      const lineas = [linea("Z"), linea("B")];
      expect(resumen(aplicar(TOPE50, canal, lineas), lineas)).toEqual({
        lineas: [
          { descuento: "30.00", total: "269.90" },
          { descuento: "20.00", total: "180.20" },
        ],
        total: "450.10",
        descuentoTotal: "50.00",
      });
    },
  );

  it("CU-33: web, Z + 4 P (499.90): 49.99 bajo el tope; total 449.91", () => {
    const lineas = [linea("Z"), linea("P", 4)];
    expect(resumen(aplicar(TOPE50, "web", lineas), lineas)).toEqual({
      lineas: [
        { descuento: "29.99", total: "269.91" },
        { descuento: "20.00", total: "180.00" },
      ],
      total: "449.91",
      descuentoTotal: "49.99",
    });
  });
});

// --- 4.7 Vigencia y estado --------------------------------------------------------------

describe("4.7 Vigencia y estado", () => {
  const ENERO = cupon({ codigo: "ENERO", ...limitesVigencia("2027-01-01", "2027-01-31") });
  const lima = (fechaHora: string) => new Date(`${fechaHora}:00-05:00`);
  const validar = (c: CuponParaUso | null, ahora: Date, canal: CanalCupon = "web") =>
    validarUsoCupon({ cupon: c, canal, ahora, documento: null, usos: [] });

  it("guarda «hasta el 31 de enero» como el 1 de febrero a las 00:00 en Lima (exclusivo)", () => {
    expect(limitesVigencia("2027-01-01", "2027-01-31")).toEqual({
      vigenteDesde: new Date("2027-01-01T05:00:00Z"),
      vigenteHasta: new Date("2027-02-01T05:00:00Z"),
    });
  });

  it("CU-34: ENERO el 2026-12-31 23:59 todavía no está vigente", () => {
    expect(() => validar(ENERO, lima("2026-12-31T23:59"))).toThrow(
      error("CUPON_NO_VIGENTE", "Este cupón todavía no está vigente"),
    );
  });

  it("CU-35: ENERO el 2027-01-01 00:00 aplica", () => {
    expect(() => validar(ENERO, lima("2027-01-01T00:00"))).not.toThrow();
  });

  it("CU-36: ENERO el 2027-01-31 23:59 aplica (el último día cuenta entero)", () => {
    expect(() => validar(ENERO, lima("2027-01-31T23:59"))).not.toThrow();
  });

  it("CU-37: ENERO el 2027-02-01 00:00 ya venció", () => {
    expect(() => validar(ENERO, lima("2027-02-01T00:00"))).toThrow(
      error("CUPON_VENCIDO", "Este cupón ya venció"),
    );
  });

  it("CU-38: web, aceptado a las 23:58 del 31 y rechazado al crear el pedido a las 00:01", () => {
    expect(() => validar(ENERO, lima("2027-01-31T23:58"))).not.toThrow();
    expect(() => validar(ENERO, lima("2027-02-01T00:01"))).toThrow(
      error("CUPON_VENCIDO", "Este cupón ya venció"),
    );
  });

  it("CU-39: chat, reservado el 31 a las 22:00 y pagado el 1 a las 00:30: se consume lo reservado", () => {
    const uso: UsoCupon = {
      estado: "reservado",
      venceEn: lima("2027-02-01T01:00"),
      tipoDocumento: null,
      numeroDocumento: null,
    };
    const pago = lima("2027-02-01T00:30");
    // El cupón ya venció, pero el uso reservado vale (P13).
    expect(() => validar(ENERO, pago, "chat")).toThrow(codigo("CUPON_VENCIDO"));
    expect(consumirUsoReservado(uso, pago)).toEqual({ estado: "consumido", consumidoEn: pago });
  });

  it("CU-39: no se consume un uso cuya reserva ya venció ni uno liberado", () => {
    const vencido: UsoCupon = {
      estado: "reservado",
      venceEn: lima("2027-02-01T00:00"),
      tipoDocumento: null,
      numeroDocumento: null,
    };
    expect(() => consumirUsoReservado(vencido, lima("2027-02-01T00:30"))).toThrow(
      codigo("CUPON_USO_NO_RESERVADO"),
    );
    expect(() =>
      consumirUsoReservado({ ...vencido, estado: "liberado" }, lima("2027-01-31T23:00")),
    ).toThrow(codigo("CUPON_USO_NO_RESERVADO"));
  });

  it("CU-40: «verano10» en minúsculas es VERANO10", () => {
    expect(normalizarCodigoCupon(" verano10 ")).toBe("VERANO10");
  });

  it("CU-41: un código que no existe y uno desactivado dan el mismo mensaje", () => {
    const ahora = new Date();
    expect(() => validar(null, ahora)).toThrow(error("CUPON_INVALIDO", "Este cupón no es válido"));
    expect(() => validar(cupon({ estado: "desactivado" }), ahora)).toThrow(
      error("CUPON_INVALIDO", "Este cupón no es válido"),
    );
  });
});

// --- 4.8 Usos, documento, canales y uno por pedido --------------------------------------

describe("4.8 Usos, documento, canales y uno por pedido", () => {
  const ahora = new Date("2027-03-10T15:00:00Z");
  const enUnaHora = new Date(ahora.getTime() + 3_600_000);
  const haceUnaHora = new Date(ahora.getTime() - 3_600_000);
  const DNI_1 = { tipo: "1", numero: "40123456" };
  const DNI_2 = { tipo: "1", numero: "40123457" };
  const CE_1 = { tipo: "4", numero: "40123456" };

  const CIEN = cupon({ codigo: "CIEN", usosMaximos: 100 });
  const UNOXDNI = cupon({ codigo: "UNOXDNI", usosPorDocumento: 1 });
  const DOSXDNI = cupon({ codigo: "DOSXDNI", usosPorDocumento: 2 });

  const consumido = (doc: { tipo: string; numero: string } | null = null): UsoCupon => ({
    estado: "consumido",
    venceEn: null,
    tipoDocumento: doc?.tipo ?? null,
    numeroDocumento: doc?.numero ?? null,
  });
  const reservado = (venceEn: Date, doc: { tipo: string; numero: string } | null = null) => ({
    ...consumido(doc),
    estado: "reservado" as const,
    venceEn,
  });
  const muchos = (n: number) => Array.from({ length: n }, () => consumido());

  const validar = (
    c: CuponParaUso,
    usos: UsoCupon[],
    documento: { tipo: string; numero: string } | null = null,
    canal: CanalCupon = "web",
  ) => validarUsoCupon({ cupon: c, canal, ahora, documento, usos });

  it("CU-42: CIEN con 99 usos consumidos aplica (es el uso 100)", () => {
    expect(() => validar(CIEN, muchos(99))).not.toThrow();
  });

  it("CU-43: CIEN con 100 consumidos se agotó", () => {
    expect(() => validar(CIEN, muchos(100))).toThrow(
      error("CUPON_AGOTADO", "Este cupón ya se agotó"),
    );
  });

  it("CU-44: 99 consumidos y 1 reservado vigente: agotado; si la reserva venció, aplica", () => {
    expect(() => validar(CIEN, [...muchos(99), reservado(enUnaHora)])).toThrow(
      codigo("CUPON_AGOTADO"),
    );
    expect(() => validar(CIEN, [...muchos(99), reservado(haceUnaHora)])).not.toThrow();
    expect(() =>
      validar(CIEN, [...muchos(99), { ...reservado(enUnaHora), estado: "liberado" }]),
    ).not.toThrow();
  });

  it("estadoUso: un reservado cuya hora pasó cuenta como liberado", () => {
    expect(estadoUso(reservado(haceUnaHora), ahora)).toBe("liberado");
    expect(estadoUso(reservado(ahora), ahora)).toBe("liberado");
    expect(estadoUso(reservado(enUnaHora), ahora)).toBe("reservado");
    expect(estadoUso(consumido(), ahora)).toBe("consumido");
  });

  it("CU-45: UNOXDNI usado en caja por el DNI 40123456: en la web ya lo usó; otro DNI aplica", () => {
    const usos = [consumido(DNI_1)];
    expect(() => validar(UNOXDNI, usos, DNI_1, "web")).toThrow(
      error("CUPON_YA_USADO", "Ya usaste este cupón"),
    );
    expect(() => validar(UNOXDNI, usos, DNI_2, "web")).not.toThrow();
  });

  it("FC-14 (clientes.md, F17): un uso de una ficha unida a la del cliente cuenta como suyo", () => {
    const usos = [consumido(DNI_2)];
    expect(() =>
      validarUsoCupon({
        cupon: UNOXDNI,
        canal: "tienda",
        ahora,
        documento: DNI_1,
        documentosUnidos: [DNI_2],
        usos,
      }),
    ).toThrow(codigo("CUPON_YA_USADO"));
    expect(() => validar(UNOXDNI, usos, DNI_1, "tienda")).not.toThrow();
  });

  it("CU-46: con un pedido por chat reservado, la web lo rechaza; si vence, aplica", () => {
    expect(() => validar(UNOXDNI, [reservado(enUnaHora, DNI_1)], DNI_1)).toThrow(
      codigo("CUPON_YA_USADO"),
    );
    expect(() => validar(UNOXDNI, [reservado(haceUnaHora, DNI_1)], DNI_1)).not.toThrow();
  });

  it("CU-47: DOSXDNI: el segundo uso aplica; el tercero no", () => {
    expect(() => validar(DOSXDNI, [consumido(DNI_1)], DNI_1)).not.toThrow();
    expect(() => validar(DOSXDNI, [consumido(DNI_1), consumido(DNI_1)], DNI_1)).toThrow(
      codigo("CUPON_YA_USADO"),
    );
  });

  it("CU-48: el documento es tipo + número: DNI y CE con el mismo número son distintos", () => {
    expect(() => validar(UNOXDNI, [consumido(DNI_1)], CE_1)).not.toThrow();
    expect(() => validar(UNOXDNI, [consumido(CE_1)], DNI_1)).not.toThrow();
  });

  it("CU-49: con límite por documento, «VARIOS» no puede; sin ese límite, sí", () => {
    expect(() => validar(UNOXDNI, [], null, "tienda")).toThrow(
      error("CUPON_SIN_DOCUMENTO", "Este cupón necesita el DNI de la clienta"),
    );
    expect(() => validar(VERANO10, [], null, "tienda")).not.toThrow();
  });

  it("CU-52: SOLOWEB en caja y en chat", () => {
    const SOLOWEB = cupon({ codigo: "SOLOWEB", canalTienda: false, canalChat: false });
    expect(() => validar(SOLOWEB, [], null, "tienda")).toThrow(
      error("CUPON_CANAL", "Este cupón no vale en la tienda"),
    );
    expect(() => validar(SOLOWEB, [], null, "chat")).toThrow(
      error("CUPON_CANAL", "Este cupón no vale en pedidos por chat"),
    );
  });

  it("CU-53: un cupón de caja y chat en la web", () => {
    expect(() => validar(cupon({ canalWeb: false }), [], null, "web")).toThrow(
      error("CUPON_CANAL", "Este cupón no vale en la tienda web"),
    );
  });

  it("CU-54: un cupón de chat aplica en WhatsApp, Instagram y teléfono", () => {
    const SOLOCHAT = cupon({ canalWeb: false, canalTienda: false });
    for (const canalVenta of ["whatsapp", "instagram", "facebook", "telefono"] as const) {
      expect(canalDeCupon(canalVenta)).toBe("chat");
      expect(() => validar(SOLOCHAT, [], null, canalDeCupon(canalVenta))).not.toThrow();
    }
    expect(canalDeCupon("tienda")).toBe("tienda");
  });

  it("CU-55: un segundo cupón en el mismo pedido se rechaza", () => {
    const mensaje = "Solo se puede usar un cupón por compra";
    expect(() => validarUnCuponPorPedido(["VERANO10", "BIENVENIDA20"])).toThrow(
      error("CUPON_UNO_POR_PEDIDO", mensaje),
    );
    expect(() => validarUnCuponPorPedido(["ENVIOGRATIS", "verano10"])).toThrow(
      error("CUPON_UNO_POR_PEDIDO", mensaje),
    );
    expect(() => validarUnCuponPorPedido(["VERANO10"])).not.toThrow();
    expect(() => validarUnCuponPorPedido([])).not.toThrow();
  });

  it("CU-56: caja, la línea con cupón no admite además un descuento manual", () => {
    expect(() => validarDescuentoManualEnLinea({ cuponId: "cupon-1" })).toThrow(
      error("CUPON_CON_DESCUENTO_MANUAL", "Esta línea ya tiene el descuento del cupón"),
    );
    expect(() => validarDescuentoManualEnLinea({ cuponId: null })).not.toThrow();
  });
});

// --- 4.9 Bajo costo ---------------------------------------------------------------------

describe("4.9 Bajo costo", () => {
  const ahora = new Date("2027-03-10T15:00:00Z");
  const actor = (rol: "admin" | "gerente"): Actor => ({
    id: `u-${rol}`,
    rol,
    activo: true,
    locales: [],
    vigenteHasta: null,
  });
  const ropa = [
    {
      id: "C",
      precioLista: "59.90",
      afectacionIgv: "10" as const,
      costo: "25.00",
      enLiquidacion: false,
    },
    {
      id: "B",
      precioLista: "200.20",
      afectacionIgv: "10" as const,
      costo: "90.00",
      enLiquidacion: false,
    },
    {
      id: "L",
      precioLista: "79.90",
      afectacionIgv: "10" as const,
      costo: "60.00",
      enLiquidacion: true,
    },
  ];

  it("CU-57: un admin guarda OFERTA60: aviso de bajo costo y queda activo con su aprobación", () => {
    // C: 59.90 − 35.94 = 23.96 → 20.305085 < 25.00. B: 80.08 → 67.864407 < 90.00. L no participa.
    const bajoCosto = productosBajoCostoAlGuardar({
      tipo: "porcentaje",
      valor: "60.00",
      productos: ropa,
    });
    expect(bajoCosto).toEqual(["C", "B"]);
    expect(decidirEstadoAlGuardar({ actor: actor("admin"), ahora, hayBajoCosto: true })).toEqual({
      estado: "activo",
      aprobadoBajoCostoPor: "u-admin",
    });
  });

  it("CU-58: un gerente guarda OFERTA60: queda por aprobar y no aplica", () => {
    expect(decidirEstadoAlGuardar({ actor: actor("gerente"), ahora, hayBajoCosto: true })).toEqual({
      estado: "por_aprobar",
      aprobadoBajoCostoPor: null,
    });
    expect(() =>
      validarUsoCupon({
        cupon: { ...OFERTA60, estado: "por_aprobar" },
        canal: "web",
        ahora,
        documento: null,
        usos: [],
      }),
    ).toThrow(error("CUPON_INVALIDO", "Este cupón no es válido"));
  });

  it("CU-59: un gerente guarda VERANO10 sin choque: queda activo de inmediato", () => {
    // C: 53.91 → 45.686441 > 25.00.
    expect(
      productosBajoCostoAlGuardar({ tipo: "porcentaje", valor: "10.00", productos: ropa }),
    ).toEqual([]);
    expect(decidirEstadoAlGuardar({ actor: actor("gerente"), ahora, hayBajoCosto: false })).toEqual(
      { estado: "activo", aprobadoBajoCostoPor: null },
    );
  });

  it("P11: el monto fijo se mide como si todo cayera en una unidad (BIENVENIDA20 y una media)", () => {
    const medias = [
      {
        id: "M",
        precioLista: "12.90",
        afectacionIgv: "10" as const,
        costo: "4.00",
        enLiquidacion: false,
      },
      {
        id: "Z",
        precioLista: "299.90",
        afectacionIgv: "10" as const,
        costo: "150.00",
        enLiquidacion: false,
      },
    ];
    expect(
      productosBajoCostoAlGuardar({ tipo: "monto_fijo", valor: "20.00", productos: medias }),
    ).toEqual(["M"]);
    expect(
      productosBajoCostoAlGuardar({ tipo: "envio_gratis", valor: null, productos: medias }),
    ).toEqual([]);
  });

  it("CU-60: web, el costo de C sube a 46.00: el cupón no aplica a C; Z sí; total 329.81", () => {
    const lineas = [linea("C", 1, { costoPromedio: "46.00" }), linea("Z")];
    const r = aplicar(VERANO10, "web", lineas);
    if (!r.aplicado) throw new Error("debía aplicar");
    expect(r.lineas[0]).toEqual({
      participa: false,
      motivo: "bajo_costo",
      aviso: "Este producto no participa de la promoción",
    });
    expect(resumen(r, lineas)).toMatchObject({
      lineas: [null, { descuento: "29.99", total: "269.91" }],
      total: "329.81",
    });
  });

  it("CU-61: lo mismo en caja: 54.00 → 45.762712 < 46.00; total 329.90", () => {
    const lineas = [linea("C", 1, { costoPromedio: "46.00" }), linea("Z")];
    expect(resumen(aplicar(VERANO10, "tienda", lineas), lineas)).toMatchObject({
      lineas: [null, { total: "270.00" }],
      total: "329.90",
    });
  });

  it("CU-62: web, costo de C en 45.00: 45.686441 > 45.00, aplica", () => {
    const r = aplicar(VERANO10, "web", [linea("C", 1, { costoPromedio: "45.00" })]);
    expect(participa(r, 0)).toMatchObject({ total: "53.91", valorUnitario: "45.686441" });
  });

  it("igual al costo no es bajo costo (esBajoCosto)", () => {
    const r = aplicar(VERANO10, "web", [linea("C", 1, { costoPromedio: "45.686441" })]);
    expect(participa(r, 0).total).toBe("53.91");
  });

  it("CU-63: OFERTA60 aprobado por admin; web, 1 C: aplica aunque quede bajo costo", () => {
    const aprobado = { ...OFERTA60, aprobadoBajoCosto: true };
    expect(participa(aplicar(aprobado, "web", [linea("C")]), 0)).toMatchObject({
      descuento: "35.94",
      total: "23.96",
    });
  });

  it("CU-64: la única línea del alcance cae bajo costo: se rechaza", () => {
    expect(() => aplicar(VERANO10, "web", [linea("C", 1, { costoPromedio: "46.00" })])).toThrow(
      error("CUPON_SIN_ALCANCE", "Este producto no participa de la promoción"),
    );
  });

  it("CU-65: MIN150 con 3 P donde una cae bajo costo: no cuenta; quedan 100.00", () => {
    // La P que cae bajo costo es otro SKU (por ejemplo, otra talla con costo 46.00).
    const lineas = [linea("P", 2), linea("P", 1, { costoPromedio: "46.00" })];
    expect(() => aplicar(MIN150, "web", lineas)).toThrow(codigo("CUPON_MINIMO"));
  });

  it("P12: cambiar valor, tipo o alcance pierde la aprobación; fechas, usos o canales no", () => {
    expect(cambioPierdeAprobacion(OFERTA60, { ...OFERTA60, valor: "70.00" })).toBe(true);
    expect(cambioPierdeAprobacion(OFERTA60, { ...OFERTA60, valor: "60.0" })).toBe(false);
    expect(cambioPierdeAprobacion(OFERTA60, { ...OFERTA60, tipo: "monto_fijo" })).toBe(true);
    expect(
      cambioPierdeAprobacion(OFERTA60, { ...OFERTA60, alcance: "pedido", categoriaId: null }),
    ).toBe(true);
    expect(cambioPierdeAprobacion(OFERTA60, { ...OFERTA60, categoriaId: "calzado" })).toBe(true);
    expect(cambioPierdeAprobacion(ANDINA10, { ...ANDINA10, marcaId: "pacifico" })).toBe(true);
    expect(
      cambioPierdeAprobacion(OFERTA60, {
        ...OFERTA60,
        usosMaximos: 5,
        canalChat: false,
        ...limitesVigencia("2027-01-01", "2027-01-31"),
      }),
    ).toBe(false);
  });
});

// --- 4.10 Lo que queda guardado ---------------------------------------------------------

describe("4.10 Lo que queda guardado", () => {
  it("CU-66: la línea C de CU-17 lleva descuento 11.90 (19.87 %) sin pedir aprobación de tope", () => {
    const r = aplicar(ROPA20, "tienda", [linea("C"), linea("M")]);
    expect(participa(r, 0)).toMatchObject({ descuento: "11.90", total: "48.00" });
    if (!r.aplicado) throw new Error("debía aplicar");
    expect(r).not.toHaveProperty("requiereAprobacion");
  });
});
