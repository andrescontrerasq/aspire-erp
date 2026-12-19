import { describe, expect, it } from "vitest";
import {
  aplicarMovimiento,
  calcularAprobacion,
  calcularRecepcion,
  existenciaVacia,
  StockInsuficiente,
  validarAccionTransferencia,
  validarEnvio,
  type AlmacenRef,
  type Existencia,
} from ".";

// docs/modulos/inventario.md, sección 8.
const CENTRAL: AlmacenRef = { id: "almacen-central", tipo: "normal", activo: true };
const TIENDA: AlmacenRef = { id: "almacen-tienda-1", tipo: "normal", activo: true };
const TRANSITO: AlmacenRef = { id: "almacen-transito", tipo: "transito", activo: true };
/** personalizacion.md §5: las prendas de los pedidos solo entran y salen por el pedido. */
const PERSONALIZACION: AlmacenRef = { id: "almacen-pz", tipo: "personalizacion", activo: true };

const CAMISETA_M = "sku-camiseta-m";
const CAMISETA_L = "sku-camiseta-l";
const SHORT_M = "sku-short-m";

function stock(almacen: AlmacenRef, filas: [string, number, string][]): Map<string, Existencia> {
  return new Map(
    filas.map(([skuId, cantidad, costoPromedio]) => [
      skuId,
      { almacenId: almacen.id, skuId, cantidad, costoPromedio },
    ]),
  );
}

const STOCK_CENTRAL = stock(CENTRAL, [
  [CAMISETA_M, 20, "30.000000"],
  [CAMISETA_L, 2, "30.000000"],
]);

describe("validarEnvio", () => {
  it("junta las lecturas repetidas del mismo SKU", () => {
    expect(
      validarEnvio({
        origen: CENTRAL,
        destino: TIENDA,
        existenciasOrigen: STOCK_CENTRAL,
        lineas: [
          { skuId: CAMISETA_M, cantidad: 4 },
          { skuId: CAMISETA_L, cantidad: 2 },
          { skuId: CAMISETA_M, cantidad: 6 },
        ],
      }),
    ).toEqual([
      { skuId: CAMISETA_M, cantidad: 10 },
      { skuId: CAMISETA_L, cantidad: 2 },
    ]);
  });

  it("lista todos los SKUs sin stock suficiente en el origen", () => {
    let error: unknown;
    try {
      validarEnvio({
        origen: CENTRAL,
        destino: TIENDA,
        existenciasOrigen: STOCK_CENTRAL,
        lineas: [
          { skuId: CAMISETA_M, cantidad: 20 },
          { skuId: CAMISETA_L, cantidad: 3 },
          { skuId: SHORT_M, cantidad: 1 },
        ],
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(StockInsuficiente);
    expect(error).toMatchObject({
      almacenId: CENTRAL.id,
      faltantes: [
        { skuId: CAMISETA_L, disponible: 2, solicitado: 3 },
        { skuId: SHORT_M, disponible: 0, solicitado: 1 },
      ],
    });
  });

  it.each([
    ["el mismo almacén", CENTRAL, CENTRAL, "MISMO_ALMACEN"],
    ["desde tránsito", TRANSITO, TIENDA, "ALMACEN_TRANSITO"],
    ["hacia tránsito", CENTRAL, TRANSITO, "ALMACEN_TRANSITO"],
    ["desde personalización", PERSONALIZACION, TIENDA, "ALMACEN_PERSONALIZACION"],
    ["hacia personalización", TIENDA, PERSONALIZACION, "ALMACEN_PERSONALIZACION"],
    ["hacia un almacén inactivo", CENTRAL, { ...TIENDA, activo: false }, "ALMACEN_INACTIVO"],
  ] as const)("rechaza enviar %s", (_caso, origen, destino, codigo) => {
    expect(() =>
      validarEnvio({
        origen,
        destino,
        existenciasOrigen: STOCK_CENTRAL,
        lineas: [{ skuId: CAMISETA_M, cantidad: 1 }],
      }),
    ).toThrow(expect.objectContaining({ codigo }));
  });

  it("rechaza una transferencia sin líneas y cantidades que no son enteros positivos", () => {
    const base = { origen: CENTRAL, destino: TIENDA, existenciasOrigen: STOCK_CENTRAL };
    expect(() => validarEnvio({ ...base, lineas: [] })).toThrow(
      expect.objectContaining({ codigo: "SIN_LINEAS" }),
    );
    expect(() => validarEnvio({ ...base, lineas: [{ skuId: CAMISETA_M, cantidad: 0 }] })).toThrow(
      expect.objectContaining({ codigo: "CANTIDAD_INVALIDA" }),
    );
  });
});

describe("validarAccionTransferencia", () => {
  it.each([
    ["borrador", "editar"],
    ["borrador", "enviar"],
    ["borrador", "anular"],
    ["enviada", "recibir"],
  ] as const)("%s → %s: permitido", (estado, accion) => {
    expect(() => validarAccionTransferencia(estado, accion)).not.toThrow();
  });

  it.each([
    ["enviada", "anular"],
    ["enviada", "editar"],
    ["borrador", "recibir"],
    ["recibida", "recibir"],
    ["recibida_con_diferencias", "anular"],
    ["anulada", "enviar"],
  ] as const)("%s → %s: rechazado", (estado, accion) => {
    expect(() => validarAccionTransferencia(estado, accion)).toThrow(
      expect.objectContaining({ codigo: "ESTADO_TRANSFERENCIA" }),
    );
  });
});

describe("calcularRecepcion (recepción ciega)", () => {
  const enviadas = [
    { skuId: CAMISETA_M, cantidadEnviada: 10 },
    { skuId: CAMISETA_L, cantidadEnviada: 2 },
  ];

  it("todo completo: recibida", () => {
    expect(
      calcularRecepcion({
        enviadas,
        lecturas: [
          { skuId: CAMISETA_M, cantidad: 1 },
          { skuId: CAMISETA_L, cantidad: 2 },
          { skuId: CAMISETA_M, cantidad: 9 },
        ],
      }),
    ).toEqual({
      estado: "recibida",
      lineas: [
        { skuId: CAMISETA_M, cantidadEnviada: 10, cantidadRecibida: 10, faltante: 0 },
        { skuId: CAMISETA_L, cantidadEnviada: 2, cantidadRecibida: 2, faltante: 0 },
      ],
      faltantes: [],
      sobrantes: [],
    });
  });

  it("de 10 camisetas llegan 9: la que falta queda en tránsito por resolver", () => {
    expect(
      calcularRecepcion({
        enviadas,
        lecturas: [
          { skuId: CAMISETA_M, cantidad: 9 },
          { skuId: CAMISETA_L, cantidad: 2 },
        ],
      }),
    ).toMatchObject({
      estado: "recibida_con_diferencias",
      lineas: [
        { skuId: CAMISETA_M, cantidadEnviada: 10, cantidadRecibida: 9, faltante: 1 },
        { skuId: CAMISETA_L, cantidadEnviada: 2, cantidadRecibida: 2, faltante: 0 },
      ],
      faltantes: [{ skuId: CAMISETA_M, cantidad: 1 }],
      sobrantes: [],
    });
  });

  it("un SKU enviado que no se escaneó falta completo", () => {
    expect(
      calcularRecepcion({ enviadas, lecturas: [{ skuId: CAMISETA_M, cantidad: 10 }] }).faltantes,
    ).toEqual([{ skuId: CAMISETA_L, cantidad: 2 }]);
  });

  it("lo que llegó de más o no venía es sobrante y no entra por la transferencia", () => {
    expect(
      calcularRecepcion({
        enviadas,
        lecturas: [
          { skuId: CAMISETA_M, cantidad: 11 },
          { skuId: CAMISETA_L, cantidad: 2 },
          { skuId: SHORT_M, cantidad: 1 },
        ],
      }),
    ).toMatchObject({
      estado: "recibida_con_diferencias",
      lineas: [
        { skuId: CAMISETA_M, cantidadEnviada: 10, cantidadRecibida: 10, faltante: 0 },
        { skuId: CAMISETA_L, cantidadEnviada: 2, cantidadRecibida: 2, faltante: 0 },
      ],
      faltantes: [],
      sobrantes: [
        { skuId: CAMISETA_M, cantidad: 1 },
        { skuId: SHORT_M, cantidad: 1 },
      ],
    });
  });

  it("no se confirma una recepción sin nada escaneado (evita confirmar por error)", () => {
    expect(() => calcularRecepcion({ enviadas, lecturas: [] })).toThrow(
      expect.objectContaining({ codigo: "RECEPCION_VACIA" }),
    );
  });
});

describe("recorrido completo con faltante: costo y stock en cada almacén", () => {
  it("central → tránsito → tienda, y el faltante sale de tránsito al aprobar el ajuste", () => {
    // Central: 20 a S/ 30. Tienda: 4 a S/ 33. Se envían 10 y llegan 9.
    const central = STOCK_CENTRAL.get(CAMISETA_M)!;
    const tienda: Existencia = {
      almacenId: TIENDA.id,
      skuId: CAMISETA_M,
      cantidad: 4,
      costoPromedio: "33.000000",
    };

    // Enviar: sale del central a su promedio y entra a tránsito al mismo costo.
    const salida = aplicarMovimiento(central, { tipo: "salida_transferencia", cantidad: 10 });
    const enTransito = aplicarMovimiento(existenciaVacia(TRANSITO.id, CAMISETA_M), {
      tipo: "ingreso_transferencia",
      cantidad: 10,
      costoUnitario: salida.movimiento.costoUnitario,
    });
    expect(salida.existencia).toMatchObject({ cantidad: 10, costoPromedio: "30.000000" });
    expect(enTransito.existencia).toMatchObject({ cantidad: 10, costoPromedio: "30.000000" });

    // Recibir 9: salen de tránsito y entran a la tienda; su promedio se recalcula.
    const { faltantes } = calcularRecepcion({
      enviadas: [{ skuId: CAMISETA_M, cantidadEnviada: 10 }],
      lecturas: [{ skuId: CAMISETA_M, cantidad: 9 }],
    });
    const deTransito = aplicarMovimiento(enTransito.existencia, {
      tipo: "salida_transferencia",
      cantidad: 9,
    });
    const enTienda = aplicarMovimiento(tienda, {
      tipo: "ingreso_transferencia",
      cantidad: 9,
      costoUnitario: deTransito.movimiento.costoUnitario,
    });
    // (4 × 33 + 9 × 30) / 13 = 402 / 13 = 30.923076…
    expect(enTienda.existencia).toMatchObject({ cantidad: 13, costoPromedio: "30.923077" });
    expect(deTransito.existencia.cantidad).toBe(1);

    // El faltante se resuelve con un ajuste diferencia_transferencia en tránsito.
    const aprobacion = calcularAprobacion(
      TRANSITO.id,
      {
        estado: "borrador",
        motivo: "diferencia_transferencia",
        lineas: faltantes.map((f) => ({ skuId: f.skuId, diferencia: -f.cantidad })),
      },
      new Map([[CAMISETA_M, deTransito.existencia]]),
    );
    expect(aprobacion.movimientos).toEqual([
      { skuId: CAMISETA_M, tipo: "ajuste_salida", cantidad: 1 },
    ]);
    const cierre = aplicarMovimiento(deTransito.existencia, { tipo: "ajuste_salida", cantidad: 1 });
    expect(cierre.existencia.cantidad).toBe(0);
    expect(cierre.movimiento.costoTotal).toBe("-30.00");
  });
});
