import { describe, expect, it } from "vitest";
import {
  compararRecepcion,
  notaLoQueNoEntro,
  estadoInicialRecepcion,
  estadoOrdenSegunRecibido,
  validarAccionOrden,
  validarLineasOrden,
  type AccionOrden,
  type EstadoOrden,
} from ".";

// docs/modulos/compras.md, secciones 5 (orden) y 6 (recepción).
const CAMISETA_M = "sku-camiseta-m";
const SHORT_M = "sku-short-m";
const PELOTA_5 = "sku-pelota-5";

const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });

describe("validarLineasOrden", () => {
  it("acepta líneas de SKUs distintos", () => {
    expect(() =>
      validarLineasOrden([
        { skuId: CAMISETA_M, cantidad: 12 },
        { skuId: SHORT_M, cantidad: 6 },
      ]),
    ).not.toThrow();
  });

  it("rechaza una orden sin líneas", () => {
    expect(() => validarLineasOrden([])).toThrow(codigo("SIN_LINEAS"));
  });

  it("rechaza el mismo SKU en dos líneas (cada una tendría su precio)", () => {
    expect(() =>
      validarLineasOrden([
        { skuId: CAMISETA_M, cantidad: 12 },
        { skuId: CAMISETA_M, cantidad: 1 },
      ]),
    ).toThrow(codigo("SKU_REPETIDO"));
  });

  it("rechaza cantidades que no son enteros mayores que cero", () => {
    expect(() => validarLineasOrden([{ skuId: CAMISETA_M, cantidad: 0 }])).toThrow(
      codigo("CANTIDAD_INVALIDA"),
    );
  });
});

describe("validarAccionOrden (qué se puede hacer en cada estado)", () => {
  // ✔ = permitido. Anular una emitida solo si no tiene recepciones (prueba aparte).
  const PERMITIDO: Record<AccionOrden, EstadoOrden[]> = {
    editar: ["borrador"],
    enviar_a_liberacion: ["borrador"],
    retirar_a_borrador: ["por_liberar"],
    liberar: ["por_liberar"],
    rechazar: ["por_liberar"],
    imprimir: ["emitida", "recibida_parcial", "recibida", "cerrada"],
    recibir: ["emitida", "recibida_parcial"],
    cerrar: ["recibida_parcial"],
    anular: ["borrador", "por_liberar", "emitida"],
  };
  const ESTADOS: EstadoOrden[] = [
    "borrador",
    "por_liberar",
    "rechazada",
    "emitida",
    "recibida_parcial",
    "recibida",
    "cerrada",
    "anulada",
  ];

  for (const [accion, permitidos] of Object.entries(PERMITIDO) as [AccionOrden, EstadoOrden[]][]) {
    for (const estado of ESTADOS) {
      const puede = permitidos.includes(estado);
      it(`${accion} · ${estado} → ${puede ? "sí" : "no"}`, () => {
        const intento = () => validarAccionOrden(estado, accion, { tieneRecepciones: false });
        if (puede) expect(intento).not.toThrow();
        else expect(intento).toThrow(codigo("ESTADO_NO_PERMITE"));
      });
    }
  }

  it("una orden emitida con recepciones no se anula", () => {
    expect(() => validarAccionOrden("emitida", "anular", { tieneRecepciones: true })).toThrow(
      codigo("ORDEN_CON_RECEPCIONES"),
    );
  });
});

describe("estadoOrdenSegunRecibido", () => {
  it("queda recibida parcial mientras alguna línea tenga pendiente", () => {
    expect(
      estadoOrdenSegunRecibido([
        { cantidad: 12, recibido: 12 },
        { cantidad: 6, recibido: 4 },
      ]),
    ).toBe("recibida_parcial");
  });

  it("queda recibida cuando no hay nada pendiente", () => {
    expect(
      estadoOrdenSegunRecibido([
        { cantidad: 12, recibido: 12 },
        { cantidad: 6, recibido: 6 },
      ]),
    ).toBe("recibida");
  });

  it("sigue emitida si aún no se recibió nada", () => {
    expect(estadoOrdenSegunRecibido([{ cantidad: 12, recibido: 0 }])).toBe("emitida");
  });

  it("nunca hay más recibido que pedido en una línea", () => {
    expect(() => estadoOrdenSegunRecibido([{ cantidad: 12, recibido: 13 }])).toThrow(/recibido/i);
  });
});

describe("compararRecepcion (recepción ciega contra una orden)", () => {
  // Orden: 12 camisetas (nada recibido) y 6 shorts (4 ya recibidos).
  const ORDEN = [
    { skuId: CAMISETA_M, cantidad: 12, recibido: 0 },
    { skuId: SHORT_M, cantidad: 6, recibido: 4 },
  ];

  it("llegó menos: entra lo contado y la orden queda recibida parcial", () => {
    expect(compararRecepcion(ORDEN, [{ skuId: CAMISETA_M, cantidad: 10 }])).toEqual({
      entra: [{ skuId: CAMISETA_M, cantidad: 10 }],
      excedentes: [],
      fueraDeOrden: [],
      estadoOrden: "recibida_parcial",
    });
  });

  it("llegó todo lo pendiente: la orden queda recibida", () => {
    expect(
      compararRecepcion(ORDEN, [
        { skuId: CAMISETA_M, cantidad: 12 },
        { skuId: SHORT_M, cantidad: 2 },
      ]),
    ).toMatchObject({
      entra: [
        { skuId: CAMISETA_M, cantidad: 12 },
        { skuId: SHORT_M, cantidad: 2 },
      ],
      estadoOrden: "recibida",
    });
  });

  it("llegó más de lo pedido: entra solo lo pedido y el resto se avisa", () => {
    expect(compararRecepcion(ORDEN, [{ skuId: CAMISETA_M, cantidad: 14 }])).toMatchObject({
      entra: [{ skuId: CAMISETA_M, cantidad: 12 }],
      excedentes: [{ skuId: CAMISETA_M, cantidad: 2 }],
    });
  });

  it("cuenta lo pendiente, no lo pedido: de 6 shorts ya llegaron 4", () => {
    expect(compararRecepcion(ORDEN, [{ skuId: SHORT_M, cantidad: 5 }])).toMatchObject({
      entra: [{ skuId: SHORT_M, cantidad: 2 }],
      excedentes: [{ skuId: SHORT_M, cantidad: 3 }],
    });
  });

  it("un SKU que no estaba en la orden no entra y se avisa", () => {
    expect(
      compararRecepcion(ORDEN, [
        { skuId: CAMISETA_M, cantidad: 12 },
        { skuId: PELOTA_5, cantidad: 3 },
      ]),
    ).toMatchObject({
      entra: [{ skuId: CAMISETA_M, cantidad: 12 }],
      fueraDeOrden: [{ skuId: PELOTA_5, cantidad: 3 }],
      estadoOrden: "recibida_parcial",
    });
  });

  it("suma las lecturas repetidas del mismo SKU antes de comparar", () => {
    expect(
      compararRecepcion(ORDEN, [
        { skuId: CAMISETA_M, cantidad: 5 },
        { skuId: CAMISETA_M, cantidad: 8 },
      ]),
    ).toMatchObject({
      entra: [{ skuId: CAMISETA_M, cantidad: 12 }],
      excedentes: [{ skuId: CAMISETA_M, cantidad: 1 }],
    });
  });

  it("si nada de lo contado puede entrar, la recepción no se registra", () => {
    expect(() => compararRecepcion(ORDEN, [{ skuId: PELOTA_5, cantidad: 3 }])).toThrow(
      codigo("NADA_QUE_RECIBIR"),
    );
    expect(() => compararRecepcion(ORDEN, [])).toThrow(codigo("SIN_LINEAS"));
  });
});

describe("estadoInicialRecepcion (cuándo entra al stock)", () => {
  it("contra una orden nace liberada: la orden ya pasó por liberación", () => {
    expect(estadoInicialRecepcion({ conOrden: true })).toBe("liberada");
  });

  it("sin orden nace por liberar: no entra al stock hasta la última liberación", () => {
    expect(estadoInicialRecepcion({ conOrden: false })).toBe("por_liberar");
  });
});

describe("notaLoQueNoEntro (queda en la observación de la recepción)", () => {
  const codigos = new Map([
    ["a", "POL-M-AZ"],
    ["b", "PEL-5"],
  ]);
  const codigo = (skuId: string) => codigos.get(skuId) ?? "SKU desconocido";

  it("sin excedentes ni SKUs fuera de la orden, no hay nota", () => {
    expect(notaLoQueNoEntro([], [], codigo)).toBeNull();
  });

  it("lista lo que llegó de más y lo que no estaba en la orden, con su código", () => {
    expect(
      notaLoQueNoEntro([{ skuId: "a", cantidad: 2 }], [{ skuId: "b", cantidad: 1 }], codigo),
    ).toBe(
      "No entró (lo resuelve compras u operaciones): POL-M-AZ × 2 de más; PEL-5 × 1 no está en la orden.",
    );
  });

  it("un SKU que no existe se nombra igual", () => {
    expect(notaLoQueNoEntro([], [{ skuId: "z", cantidad: 3 }], codigo)).toBe(
      "No entró (lo resuelve compras u operaciones): SKU desconocido × 3 no está en la orden.",
    );
  });
});
