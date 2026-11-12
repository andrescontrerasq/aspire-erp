import { describe, expect, it } from "vitest";
import {
  asignarCostosIniciales,
  calcularAprobacion,
  StockInsuficiente,
  validarAjusteManual,
  type Existencia,
} from ".";

// docs/modulos/inventario.md, secciones 5 y 6.
const TIENDA = "almacen-tienda-1";
const PELOTA = "sku-pelota-t5";
const GUANTE_10 = "sku-guante-10oz";
const GUANTE_12 = "sku-guante-12oz";

function stock(filas: [string, number, string][]): Map<string, Existencia> {
  return new Map(
    filas.map(([skuId, cantidad, costoPromedio]) => [
      skuId,
      { almacenId: TIENDA, skuId, cantidad, costoPromedio },
    ]),
  );
}

const STOCK = stock([
  [PELOTA, 8, "30.000000"],
  [GUANTE_10, 2, "80.000000"],
]);

describe("validarAjusteManual", () => {
  it("merma: junta las líneas del mismo SKU", () => {
    expect(
      validarAjusteManual({
        motivo: "merma",
        observacion: "",
        lineas: [
          { skuId: PELOTA, diferencia: -1 },
          { skuId: PELOTA, diferencia: -1 },
        ],
      }),
    ).toEqual([{ skuId: PELOTA, diferencia: -2 }]);
  });

  it.each(["merma", "dañado", "robo"] as const)("%s solo saca unidades", (motivo) => {
    expect(() =>
      validarAjusteManual({ motivo, observacion: "", lineas: [{ skuId: PELOTA, diferencia: 1 }] }),
    ).toThrow(expect.objectContaining({ codigo: "DIFERENCIA_INVALIDA" }));
  });

  it("«otro» puede sacar o meter, pero exige observación", () => {
    const lineas = [
      { skuId: PELOTA, diferencia: 1 },
      { skuId: GUANTE_10, diferencia: -1 },
    ];
    expect(
      validarAjusteManual({ motivo: "otro", observacion: "Cambio con proveedor", lineas }),
    ).toEqual(lineas);
    expect(() => validarAjusteManual({ motivo: "otro", observacion: "   ", lineas })).toThrow(
      expect.objectContaining({ codigo: "OBSERVACION_REQUERIDA" }),
    );
  });

  it("rechaza un ajuste sin líneas, diferencias en cero y no enteras", () => {
    const base = { motivo: "otro" as const, observacion: "x" };
    expect(() => validarAjusteManual({ ...base, lineas: [] })).toThrow(
      expect.objectContaining({ codigo: "SIN_LINEAS" }),
    );
    expect(() =>
      validarAjusteManual({ ...base, lineas: [{ skuId: PELOTA, diferencia: 0 }] }),
    ).toThrow(expect.objectContaining({ codigo: "DIFERENCIA_INVALIDA" }));
    expect(() =>
      validarAjusteManual({ ...base, lineas: [{ skuId: PELOTA, diferencia: -1.5 }] }),
    ).toThrow(expect.objectContaining({ codigo: "DIFERENCIA_INVALIDA" }));
  });
});

describe("calcularAprobacion · ajustes con diferencia", () => {
  it("merma: guarda la cantidad del sistema al aprobar y planea la salida", () => {
    expect(
      calcularAprobacion(
        TIENDA,
        { estado: "borrador", motivo: "merma", lineas: [{ skuId: PELOTA, diferencia: -2 }] },
        STOCK,
      ),
    ).toEqual({
      lineas: [{ skuId: PELOTA, cantidadSistema: 8, cantidadContada: null, diferencia: -2 }],
      movimientos: [{ skuId: PELOTA, tipo: "ajuste_salida", cantidad: 2 }],
    });
  });

  it("si al aprobar ya no hay stock para la salida, se rechaza con el detalle", () => {
    let error: unknown;
    try {
      calcularAprobacion(
        TIENDA,
        { estado: "borrador", motivo: "robo", lineas: [{ skuId: GUANTE_10, diferencia: -3 }] },
        STOCK,
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(StockInsuficiente);
    expect(error).toMatchObject({
      faltantes: [{ skuId: GUANTE_10, disponible: 2, solicitado: 3 }],
    });
  });

  it("un ingreso queda sin costo: el servicio usa el promedio vigente", () => {
    expect(
      calcularAprobacion(
        TIENDA,
        { estado: "borrador", motivo: "otro", lineas: [{ skuId: PELOTA, diferencia: 1 }] },
        STOCK,
      ).movimientos,
    ).toEqual([{ skuId: PELOTA, tipo: "ajuste_ingreso", cantidad: 1 }]);
  });

  it.each(["aprobado", "rechazado"] as const)("un ajuste %s no se vuelve a aprobar", (estado) => {
    expect(() =>
      calcularAprobacion(
        TIENDA,
        { estado, motivo: "merma", lineas: [{ skuId: PELOTA, diferencia: -1 }] },
        STOCK,
      ),
    ).toThrow(expect.objectContaining({ codigo: "AJUSTE_NO_PENDIENTE" }));
  });
});

describe("calcularAprobacion · conteo", () => {
  it("la diferencia se calcula contra el stock al aprobar, no al contar", () => {
    // Se contaron 7 pelotas cuando había 8; antes de aprobar se vendió 1 (quedan 7): no hay diferencia.
    const alAprobar = stock([
      [PELOTA, 7, "30.000000"],
      [GUANTE_10, 2, "80.000000"],
    ]);
    expect(
      calcularAprobacion(
        TIENDA,
        {
          estado: "borrador",
          motivo: "conteo",
          lineas: [
            { skuId: PELOTA, cantidadContada: 7 },
            { skuId: GUANTE_10, cantidadContada: 3 },
            { skuId: GUANTE_12, cantidadContada: 0 },
          ],
        },
        alAprobar,
      ),
    ).toEqual({
      lineas: [
        { skuId: PELOTA, cantidadSistema: 7, cantidadContada: 7, diferencia: 0 },
        { skuId: GUANTE_10, cantidadSistema: 2, cantidadContada: 3, diferencia: 1 },
        { skuId: GUANTE_12, cantidadSistema: 0, cantidadContada: 0, diferencia: 0 },
      ],
      movimientos: [{ skuId: GUANTE_10, tipo: "ajuste_ingreso", cantidad: 1 }],
    });
  });

  it("faltante de conteo: sale lo que no está", () => {
    expect(
      calcularAprobacion(
        TIENDA,
        { estado: "borrador", motivo: "conteo", lineas: [{ skuId: PELOTA, cantidadContada: 5 }] },
        STOCK,
      ).movimientos,
    ).toEqual([{ skuId: PELOTA, tipo: "ajuste_salida", cantidad: 3 }]);
  });
});

describe("calcularAprobacion · inventario inicial", () => {
  it("entra cada SKU con su costo como inventario_inicial", () => {
    expect(
      calcularAprobacion(
        TIENDA,
        {
          estado: "borrador",
          motivo: "inventario_inicial",
          lineas: [{ skuId: GUANTE_12, cantidad: 3, costoUnitario: "85.00", costoEstimado: true }],
        },
        new Map(),
      ),
    ).toEqual({
      lineas: [{ skuId: GUANTE_12, cantidadSistema: 0, cantidadContada: 3, diferencia: 3 }],
      movimientos: [
        { skuId: GUANTE_12, tipo: "inventario_inicial", cantidad: 3, costoUnitario: "85.000000" },
      ],
    });
  });

  it("no se aprueba con SKUs sin costo: los lista", () => {
    expect(() =>
      calcularAprobacion(
        TIENDA,
        {
          estado: "borrador",
          motivo: "inventario_inicial",
          lineas: [
            { skuId: GUANTE_10, cantidad: 1, costoUnitario: null, costoEstimado: false },
            { skuId: GUANTE_12, cantidad: 1, costoUnitario: null, costoEstimado: false },
          ],
        },
        new Map(),
      ),
    ).toThrow(
      expect.objectContaining({ codigo: "COSTO_REQUERIDO", skuIds: [GUANTE_10, GUANTE_12] }),
    );
  });

  it("un SKU con movimientos en el almacén ya no admite inventario inicial", () => {
    expect(() =>
      calcularAprobacion(
        TIENDA,
        {
          estado: "borrador",
          motivo: "inventario_inicial",
          lineas: [{ skuId: PELOTA, cantidad: 2, costoUnitario: "30.00", costoEstimado: false }],
        },
        STOCK,
      ),
    ).toThrow(expect.objectContaining({ codigo: "YA_TIENE_MOVIMIENTOS", skuIds: [PELOTA] }));
  });

  it("también se rechaza aunque su saldo haya vuelto a cero", () => {
    expect(() =>
      calcularAprobacion(
        TIENDA,
        {
          estado: "borrador",
          motivo: "inventario_inicial",
          lineas: [{ skuId: PELOTA, cantidad: 2, costoUnitario: "30.00", costoEstimado: false }],
        },
        stock([[PELOTA, 0, "30.000000"]]),
      ),
    ).toThrow(expect.objectContaining({ codigo: "YA_TIENE_MOVIMIENTOS" }));
  });
});

describe("asignarCostosIniciales", () => {
  const lineas = [
    { skuId: GUANTE_10, productoId: "prod-guante", cantidad: 2 },
    { skuId: GUANTE_12, productoId: "prod-guante", cantidad: 3 },
    { skuId: PELOTA, productoId: "prod-pelota", cantidad: 8 },
  ];

  it("el costo del producto vale para todas sus tallas y la corrección por SKU gana", () => {
    expect(
      asignarCostosIniciales({
        lineas,
        porProducto: new Map([["prod-guante", { costo: "80.00", estimado: false }]]),
        // La de 12 oz se compró en promoción del mayorista.
        porSku: new Map([[GUANTE_12, { costo: "72.50", estimado: false }]]),
      }),
    ).toEqual({
      lineas: [
        { skuId: GUANTE_10, cantidad: 2, costoUnitario: "80.000000", costoEstimado: false },
        { skuId: GUANTE_12, cantidad: 3, costoUnitario: "72.500000", costoEstimado: false },
        { skuId: PELOTA, cantidad: 8, costoUnitario: null, costoEstimado: false },
      ],
      sinCosto: [PELOTA],
    });
  });

  it("un costo estimado queda marcado", () => {
    expect(
      asignarCostosIniciales({
        lineas,
        porProducto: new Map([
          ["prod-guante", { costo: "80.00", estimado: false }],
          ["prod-pelota", { costo: "28.00", estimado: true }],
        ]),
        porSku: new Map(),
      }).lineas[2],
    ).toEqual({ skuId: PELOTA, cantidad: 8, costoUnitario: "28.000000", costoEstimado: true });
  });

  it.each(["0", "-5.00"])("rechaza el costo %s: si no se sabe, se estima", (costo) => {
    expect(() =>
      asignarCostosIniciales({
        lineas,
        porProducto: new Map([["prod-pelota", { costo, estimado: false }]]),
        porSku: new Map(),
      }),
    ).toThrow(expect.objectContaining({ codigo: "COSTO_INVALIDO" }));
  });

  it("rechaza un costo escrito con coma", () => {
    expect(() =>
      asignarCostosIniciales({
        lineas,
        porProducto: new Map([["prod-pelota", { costo: "28,00", estimado: false }]]),
        porSku: new Map(),
      }),
    ).toThrow(expect.objectContaining({ codigo: "MONTO_INVALIDO" }));
  });
});
