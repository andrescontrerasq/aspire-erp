import { describe, expect, it } from "vitest";
import { calcularLineaVenta } from "../ventas";
import {
  disponibleDeSku,
  estadoReserva,
  puedeTransicionar,
  segundosRestantes,
  totalesPedido,
  validarDisponibilidad,
  validarEntrega,
  validarLineasPedido,
  validarPagoPedido,
  validarTransicionPedido,
  venceEnReserva,
  vencePronto,
  type EstadoPedido,
} from ".";

// docs/modulos/pedidos-mensaje.md, secciones 4 (estados), 5 (reserva), 6 (pago),
// 8 (entrega) y 9 (montos y envío).
const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });
const HORA = 3_600_000;
const AHORA = new Date("2026-11-28T15:00:00.000Z");
const en = (ms: number): Date => new Date(AHORA.getTime() + ms);

describe("transiciones de estado (sección 4)", () => {
  const permitidas: [EstadoPedido, EstadoPedido][] = [
    ["nuevo", "esperando_pago"],
    ["nuevo", "cancelado"],
    ["esperando_pago", "pagado"],
    ["esperando_pago", "vencido"],
    ["esperando_pago", "cancelado"],
    ["pagado", "despachado"],
    // «Reabrir» un pedido vencido cuyo pago llegó tarde (sección 7).
    ["vencido", "esperando_pago"],
    // Pago tardío sin stock: se cancela con motivo (sección 7).
    ["vencido", "cancelado"],
  ];
  it.each(permitidas)("permite %s → %s", (desde, hacia) => {
    expect(puedeTransicionar(desde, hacia)).toBe(true);
    expect(() => validarTransicionPedido(desde, hacia)).not.toThrow();
  });

  const prohibidas: [EstadoPedido, EstadoPedido][] = [
    ["nuevo", "pagado"], // no se paga lo que no se reservó
    ["nuevo", "despachado"],
    ["esperando_pago", "nuevo"], // lo enviado a la cliente no se edita: se cancela y se crea otro
    ["esperando_pago", "despachado"], // sin pago no sale
    ["pagado", "cancelado"], // ya hay venta: se devuelve con nota de crédito
    ["pagado", "vencido"],
    ["pagado", "esperando_pago"],
    ["despachado", "cancelado"],
    ["despachado", "pagado"],
    ["cancelado", "nuevo"],
    ["cancelado", "esperando_pago"], // un cancelado no se reabre
    ["vencido", "pagado"], // primero «Reabrir», que vuelve a reservar
  ];
  it.each(prohibidas)("rechaza %s → %s", (desde, hacia) => {
    expect(puedeTransicionar(desde, hacia)).toBe(false);
    expect(() => validarTransicionPedido(desde, hacia)).toThrow(codigo("TRANSICION_INVALIDA"));
  });

  it("rechaza quedarse en el mismo estado", () => {
    expect(puedeTransicionar("nuevo", "nuevo")).toBe(false);
  });
});

describe("reserva de 3 horas (sección 5)", () => {
  it("vence exactamente 3 horas después de enviarse a pago", () => {
    expect(venceEnReserva(AHORA).getTime()).toBe(AHORA.getTime() + 3 * HORA);
  });

  it("a las 2 h 59 min 59 s la reserva vale", () => {
    const vence = venceEnReserva(AHORA);
    expect(estadoReserva("activa", vence, en(3 * HORA - 1000))).toBe("activa");
  });

  it("a las 3 h 00 min 00 s ya no vale, aunque el estado no se haya actualizado", () => {
    const vence = venceEnReserva(AHORA);
    expect(estadoReserva("activa", vence, en(3 * HORA))).toBe("vencida");
    expect(estadoReserva("activa", vence, en(3 * HORA + 1))).toBe("vencida");
  });

  it("una reserva consumida, liberada o vencida conserva su estado", () => {
    const vence = venceEnReserva(AHORA);
    expect(estadoReserva("consumida", vence, en(HORA))).toBe("consumida");
    expect(estadoReserva("liberada", vence, en(HORA))).toBe("liberada");
    expect(estadoReserva("vencida", vence, en(HORA))).toBe("vencida");
  });

  it("segundosRestantes nunca es negativo", () => {
    const vence = venceEnReserva(AHORA);
    expect(segundosRestantes(vence, en(HORA))).toBe(2 * 3600);
    expect(segundosRestantes(vence, en(4 * HORA))).toBe(0);
  });

  it("resalta los que vencen en menos de 30 minutos", () => {
    const vence = venceEnReserva(AHORA);
    expect(vencePronto(vence, en(3 * HORA - 30 * 60_000 - 1000))).toBe(false); // faltan 30 min 1 s
    expect(vencePronto(vence, en(3 * HORA - 30 * 60_000))).toBe(false); // faltan 30 min justos
    expect(vencePronto(vence, en(3 * HORA - 30 * 60_000 + 1000))).toBe(true); // faltan 29 min 59 s
    expect(vencePronto(vence, en(3 * HORA))).toBe(false); // ya venció: no es «pronto»
  });
});

describe("disponible = existencia − reservas activas (sección 5)", () => {
  const vence = venceEnReserva(AHORA);
  it("sin reservas, el disponible es la existencia", () => {
    expect(disponibleDeSku(10, [], AHORA)).toBe(10);
  });

  it("descuenta las reservas activas", () => {
    expect(
      disponibleDeSku(
        10,
        [
          { cantidad: 3, estado: "activa", venceEn: vence },
          { cantidad: 2, estado: "activa", venceEn: vence },
        ],
        AHORA,
      ),
    ).toBe(5);
  });

  it("no descuenta las vencidas por hora, aunque su estado siga `activa`", () => {
    expect(disponibleDeSku(10, [{ cantidad: 4, estado: "activa", venceEn: en(-1) }], AHORA)).toBe(
      10,
    );
  });

  it("no descuenta las consumidas (ya salieron por kardex), liberadas ni vencidas", () => {
    expect(
      disponibleDeSku(
        10,
        [
          { cantidad: 1, estado: "consumida", venceEn: vence },
          { cantidad: 1, estado: "liberada", venceEn: vence },
          { cantidad: 1, estado: "vencida", venceEn: vence },
        ],
        AHORA,
      ),
    ).toBe(10);
  });

  it("nunca es negativo", () => {
    expect(disponibleDeSku(2, [{ cantidad: 5, estado: "activa", venceEn: vence }], AHORA)).toBe(0);
  });
});

describe("validarDisponibilidad: todo o nada", () => {
  it("acepta si todas las líneas alcanzan, justo en el límite", () => {
    expect(() =>
      validarDisponibilidad([
        { skuId: "a", cantidad: 3, disponible: 3 },
        { skuId: "b", cantidad: 1, disponible: 8 },
      ]),
    ).not.toThrow();
  });

  it("rechaza si una sola línea no alcanza (un faltante de 1) y nombra los SKU", () => {
    expect(() =>
      validarDisponibilidad([
        { skuId: "a", cantidad: 3, disponible: 10 },
        { skuId: "b", cantidad: 4, disponible: 3 },
      ]),
    ).toThrow(codigo("STOCK_INSUFICIENTE"));
    try {
      validarDisponibilidad([{ skuId: "b", cantidad: 4, disponible: 3 }]);
    } catch (e) {
      expect((e as Error).message).toContain("No hay stock suficiente");
    }
  });
});

describe("validarLineasPedido", () => {
  it("acepta SKUs distintos con cantidades enteras", () => {
    expect(() =>
      validarLineasPedido([
        { skuId: "a", cantidad: 1 },
        { skuId: "b", cantidad: 12 },
      ]),
    ).not.toThrow();
  });
  it("rechaza un pedido sin líneas", () => {
    expect(() => validarLineasPedido([])).toThrow(codigo("SIN_LINEAS"));
  });
  it("rechaza un SKU repetido (un SKU por pedido)", () => {
    expect(() =>
      validarLineasPedido([
        { skuId: "a", cantidad: 1 },
        { skuId: "a", cantidad: 2 },
      ]),
    ).toThrow(codigo("SKU_REPETIDO"));
  });
  it.each([0, -1, 1.5])("rechaza la cantidad %s", (cantidad) => {
    expect(() => validarLineasPedido([{ skuId: "a", cantidad }])).toThrow(
      codigo("CANTIDAD_INVALIDA"),
    );
  });
});

describe("totalesPedido: el envío va en el mismo comprobante, con IGV (sección 9)", () => {
  const linea = calcularLineaVenta({
    cantidad: 2,
    precioUnitario: "50.00",
    afectacionIgv: "10",
    descuento: null,
  });

  it("sin envío (recojo), el total es el de los productos", () => {
    const t = totalesPedido([linea], "0.00");
    expect(t.total).toBe("100.00");
    expect(t.baseImponible).toBe("84.75");
    expect(t.igv).toBe("15.25");
    expect(t.envio).toEqual({
      bruto: "0.00",
      descuento: "0.00",
      total: "0.00",
      baseImponible: "0.00",
      igv: "0.00",
    });
  });

  it("el costo de envío digitado incluye IGV y suma al total que paga la cliente", () => {
    const t = totalesPedido([linea], "11.80");
    expect(t.envio).toEqual({
      bruto: "11.80",
      descuento: "0.00",
      total: "11.80",
      baseImponible: "10.00",
      igv: "1.80",
    });
    expect(t.total).toBe("111.80");
    expect(t.baseImponible).toBe("94.75");
    expect(t.igv).toBe("17.05");
  });

  it("base + IGV = total aunque el envío no divida exacto", () => {
    const t = totalesPedido([linea], "10.00"); // 10 / 1.18 = 8.4746…
    expect(t.envio).toMatchObject({ total: "10.00", baseImponible: "8.47", igv: "1.53" });
    expect(t.total).toBe("110.00");
  });

  it("el envío no entra al margen de productos: los montos de productos van aparte", () => {
    const t = totalesPedido([linea], "11.80");
    expect(t.productos.total).toBe("100.00");
  });

  it("rechaza un costo de envío negativo o con más de 2 decimales", () => {
    expect(() => totalesPedido([linea], "-1.00")).toThrow(codigo("ENVIO_INVALIDO"));
    expect(() => totalesPedido([linea], "5.005")).toThrow(codigo("ENVIO_INVALIDO"));
  });

  it("rechaza un pedido sin líneas", () => {
    expect(() => totalesPedido([], "0.00")).toThrow(codigo("SIN_LINEAS"));
  });
});

describe("validarEntrega (sección 8)", () => {
  const base = { nombre: "Rosa Quispe", telefono: "987654321" };

  it("despacho: exige dirección y distrito, y no admite local de recojo", () => {
    expect(() =>
      validarEntrega({
        ...base,
        entrega: "despacho",
        direccion: "Av. Arequipa 123",
        distrito: "Lince",
        localRecojoId: null,
        costoEnvio: "12.00",
      }),
    ).not.toThrow();
    expect(() =>
      validarEntrega({
        ...base,
        entrega: "despacho",
        direccion: " ",
        distrito: "Lince",
        localRecojoId: null,
        costoEnvio: "12.00",
      }),
    ).toThrow(codigo("ENTREGA_INCOMPLETA"));
    expect(() =>
      validarEntrega({
        ...base,
        entrega: "despacho",
        direccion: "Av. Arequipa 123",
        distrito: "",
        localRecojoId: null,
        costoEnvio: "12.00",
      }),
    ).toThrow(codigo("ENTREGA_INCOMPLETA"));
    expect(() =>
      validarEntrega({
        ...base,
        entrega: "despacho",
        direccion: "Av. Arequipa 123",
        distrito: "Lince",
        localRecojoId: "local-1",
        costoEnvio: "12.00",
      }),
    ).toThrow(codigo("ENTREGA_INCOMPLETA"));
  });

  it("recojo: exige local, y no lleva envío", () => {
    expect(() =>
      validarEntrega({
        ...base,
        entrega: "recojo",
        direccion: null,
        distrito: null,
        localRecojoId: "local-1",
        costoEnvio: "0.00",
      }),
    ).not.toThrow();
    expect(() =>
      validarEntrega({
        ...base,
        entrega: "recojo",
        direccion: null,
        distrito: null,
        localRecojoId: null,
        costoEnvio: "0.00",
      }),
    ).toThrow(codigo("ENTREGA_INCOMPLETA"));
    expect(() =>
      validarEntrega({
        ...base,
        entrega: "recojo",
        direccion: null,
        distrito: null,
        localRecojoId: "local-1",
        costoEnvio: "5.00",
      }),
    ).toThrow(codigo("ENVIO_EN_RECOJO"));
  });

  it("siempre exige nombre y teléfono", () => {
    expect(() =>
      validarEntrega({
        nombre: "",
        telefono: "987654321",
        entrega: "recojo",
        direccion: null,
        distrito: null,
        localRecojoId: "local-1",
        costoEnvio: "0.00",
      }),
    ).toThrow(codigo("ENTREGA_INCOMPLETA"));
    expect(() =>
      validarEntrega({
        nombre: "Rosa Quispe",
        telefono: "  ",
        entrega: "recojo",
        direccion: null,
        distrito: null,
        localRecojoId: "local-1",
        costoEnvio: "0.00",
      }),
    ).toThrow(codigo("ENTREGA_INCOMPLETA"));
  });
});

describe("validarPagoPedido (sección 6)", () => {
  const pago = {
    medio: "yape" as const,
    numeroOperacion: "00123456",
    monto: "111.80",
    pagadoEn: new Date("2026-11-28T15:20:00.000Z"),
  };
  const ctx = { total: "111.80", creadoPor: "u-online", confirmadoPor: "u-gerente" };

  it("acepta un pago exacto confirmado por otra persona", () => {
    expect(() => validarPagoPedido(pago, ctx)).not.toThrow();
    expect(() => validarPagoPedido({ ...pago, medio: "plin" }, ctx)).not.toThrow();
  });

  it("el monto debe ser exacto: un céntimo de menos o de más no se confirma", () => {
    expect(() => validarPagoPedido({ ...pago, monto: "111.79" }, ctx)).toThrow(
      codigo("MONTO_NO_COINCIDE"),
    );
    expect(() => validarPagoPedido({ ...pago, monto: "111.81" }, ctx)).toThrow(
      codigo("MONTO_NO_COINCIDE"),
    );
  });

  it("quien creó el pedido no confirma su pago", () => {
    expect(() => validarPagoPedido(pago, { ...ctx, confirmadoPor: "u-online" })).toThrow(
      codigo("CONFIRMA_QUIEN_CREO"),
    );
  });

  it("la confirmación automática (pasarela) no tiene esa restricción", () => {
    expect(() => validarPagoPedido(pago, { ...ctx, confirmadoPor: "automatico" })).not.toThrow();
  });

  it("exige número de operación (sin espacios) y un medio válido", () => {
    expect(() => validarPagoPedido({ ...pago, numeroOperacion: "  " }, ctx)).toThrow(
      codigo("OPERACION_INVALIDA"),
    );
    expect(() =>
      validarPagoPedido({ ...pago, medio: "efectivo" as unknown as "yape" }, ctx),
    ).toThrow(codigo("MEDIO_INVALIDO"));
  });
});
