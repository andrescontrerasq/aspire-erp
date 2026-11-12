import { describe, expect, it } from "vitest";
import {
  aplicarMovimiento,
  existenciaVacia,
  ordenDeBloqueo,
  resolverCostoIngreso,
  StockInsuficiente,
  type Existencia,
  type MovimientoPedido,
} from ".";

// docs/modulos/inventario.md, secciones 3 y 4. Costos sin IGV.
const TIENDA = "almacen-tienda-1";
const PELOTA = "sku-pelota-t5";

function existencia(cantidad: number, costoPromedio: string | null): Existencia {
  return { almacenId: TIENDA, skuId: PELOTA, cantidad, costoPromedio };
}

/** Aplica varios movimientos seguidos y devuelve cada movimiento guardado. */
function aplicarEnSecuencia(inicial: Existencia, pedidos: MovimientoPedido[]) {
  let actual = inicial;
  return pedidos.map((pedido) => {
    const { movimiento, existencia: nueva } = aplicarMovimiento(actual, pedido);
    actual = nueva;
    return movimiento;
  });
}

describe("aplicarMovimiento · costo promedio ponderado", () => {
  it("varios ingresos a distinto costo con salidas intercaladas", () => {
    const movimientos = aplicarEnSecuencia(existenciaVacia(TIENDA, PELOTA), [
      { tipo: "inventario_inicial", cantidad: 10, costoUnitario: "30.00" },
      { tipo: "ingreso_compra", cantidad: 5, costoUnitario: "33.00" },
      { tipo: "salida_venta", cantidad: 4 },
      { tipo: "ingreso_compra", cantidad: 7, costoUnitario: "32.50" },
      { tipo: "salida_venta", cantidad: 3 },
      { tipo: "ingreso_compra", cantidad: 1, costoUnitario: "35.123456" },
    ]);

    expect(
      movimientos.map((m) => [
        m.cantidad,
        m.costoUnitario,
        m.costoTotal,
        m.saldoCantidad,
        m.saldoCostoPromedio,
      ]),
    ).toEqual([
      // 10 × 30
      [10, "30.000000", "300.00", 10, "30.000000"],
      // (300 + 5 × 33) / 15 = 31
      [5, "33.000000", "165.00", 15, "31.000000"],
      // Sale al promedio vigente y no lo cambia
      [-4, "31.000000", "-124.00", 11, "31.000000"],
      // (11 × 31 + 7 × 32.50) / 18 = 568.50 / 18 = 31.58333…
      [7, "32.500000", "227.50", 18, "31.583333"],
      // 3 × 31.583333 = 94.749999 → 94.75
      [-3, "31.583333", "-94.75", 15, "31.583333"],
      // (15 × 31.583333 + 35.123456) / 16 = 508.873451 / 16 = 31.80459068… (sobre el promedio guardado)
      [1, "35.123456", "35.12", 16, "31.804591"],
    ]);
  });

  it("el promedio se redondea half up a 6 decimales", () => {
    // (0.000001 + 0.000002) / 2 = 0.0000015 → 0.000002
    const { existencia: nueva } = aplicarMovimiento(existencia(1, "0.000001"), {
      tipo: "ingreso_compra",
      cantidad: 1,
      costoUnitario: "0.000002",
    });
    expect(nueva.costoPromedio).toBe("0.000002");
  });

  it("un promedio que no divide exacto: (2 × 10 + 10.01) / 3 = 10.003333…", () => {
    const { existencia: nueva } = aplicarMovimiento(existencia(2, "10.000000"), {
      tipo: "ingreso_compra",
      cantidad: 1,
      costoUnitario: "10.01",
    });
    expect(nueva).toEqual(existencia(3, "10.003333"));
  });

  it("un costo con más de 6 decimales se guarda redondeado a 6", () => {
    const { movimiento } = aplicarMovimiento(existenciaVacia(TIENDA, PELOTA), {
      tipo: "ingreso_compra",
      cantidad: 3,
      costoUnitario: "33.3333335",
    });
    expect(movimiento.costoUnitario).toBe("33.333334");
    expect(movimiento.costoTotal).toBe("100.00");
  });

  it("acepta costo cero (por ejemplo, unidades bonificadas por el proveedor)", () => {
    const { existencia: nueva } = aplicarMovimiento(existencia(1, "30.000000"), {
      tipo: "ingreso_compra",
      cantidad: 1,
      costoUnitario: "0",
    });
    expect(nueva.costoPromedio).toBe("15.000000");
  });
});

describe("aplicarMovimiento · saldo en cero", () => {
  it("una salida que deja el saldo en cero conserva el promedio como referencia", () => {
    const { movimiento, existencia: nueva } = aplicarMovimiento(existencia(2, "31.804591"), {
      tipo: "salida_venta",
      cantidad: 2,
    });
    expect(movimiento.costoTotal).toBe("-63.61");
    expect(nueva).toEqual(existencia(0, "31.804591"));
  });

  it("el siguiente ingreso reemplaza el promedio por completo", () => {
    const { existencia: nueva } = aplicarMovimiento(existencia(0, "31.804591"), {
      tipo: "ingreso_compra",
      cantidad: 2,
      costoUnitario: "40.00",
    });
    expect(nueva).toEqual(existencia(2, "40.000000"));
  });
});

describe("aplicarMovimiento · stock insuficiente", () => {
  it("sacar el saldo exacto está permitido", () => {
    expect(
      aplicarMovimiento(existencia(3, "30.000000"), { tipo: "ajuste_salida", cantidad: 3 })
        .existencia.cantidad,
    ).toBe(0);
  });

  it("sacar una unidad más que el saldo se rechaza con el detalle", () => {
    let error: unknown;
    try {
      aplicarMovimiento(existencia(3, "30.000000"), { tipo: "salida_venta", cantidad: 4 });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(StockInsuficiente);
    expect(error).toMatchObject({
      codigo: "STOCK_INSUFICIENTE",
      almacenId: TIENDA,
      faltantes: [{ skuId: PELOTA, disponible: 3, solicitado: 4 }],
    });
  });

  it("un SKU sin movimientos no puede salir", () => {
    expect(() =>
      aplicarMovimiento(existenciaVacia(TIENDA, PELOTA), {
        tipo: "salida_transferencia",
        cantidad: 1,
      }),
    ).toThrow(StockInsuficiente);
  });
});

describe("aplicarMovimiento · validaciones", () => {
  it.each([0, -1, 1.5])("rechaza la cantidad %s (enteros positivos)", (cantidad) => {
    expect(() =>
      aplicarMovimiento(existencia(5, "30.000000"), { tipo: "salida_venta", cantidad }),
    ).toThrow(expect.objectContaining({ codigo: "CANTIDAD_INVALIDA" }));
  });

  it("rechaza un costo negativo", () => {
    expect(() =>
      aplicarMovimiento(existencia(5, "30.000000"), {
        tipo: "ajuste_ingreso",
        cantidad: 1,
        costoUnitario: "-1.00",
      }),
    ).toThrow(expect.objectContaining({ codigo: "COSTO_INVALIDO" }));
  });

  it("rechaza un costo escrito con coma", () => {
    expect(() =>
      aplicarMovimiento(existencia(5, "30.000000"), {
        tipo: "ingreso_compra",
        cantidad: 1,
        costoUnitario: "30,00",
      }),
    ).toThrow(expect.objectContaining({ codigo: "MONTO_INVALIDO" }));
  });
});

describe("resolverCostoIngreso", () => {
  it("usa el costo del documento si lo hay", () => {
    expect(
      resolverCostoIngreso({
        costoDocumento: "33.00",
        promedioAlmacen: "30.000000",
        promedioOtroAlmacen: "29.000000",
      }),
    ).toBe("33.000000");
  });

  it("sin documento, usa el promedio del almacén (sobrante de conteo, devolución)", () => {
    expect(
      resolverCostoIngreso({
        costoDocumento: null,
        promedioAlmacen: "30.000000",
        promedioOtroAlmacen: "29.000000",
      }),
    ).toBe("30.000000");
  });

  it("si el SKU nunca tuvo costo en el almacén, usa el de otro almacén", () => {
    expect(
      resolverCostoIngreso({
        costoDocumento: null,
        promedioAlmacen: null,
        promedioOtroAlmacen: "29.000000",
      }),
    ).toBe("29.000000");
  });

  it("si nunca tuvo costo en ningún almacén, pide costo", () => {
    expect(() =>
      resolverCostoIngreso({
        costoDocumento: null,
        promedioAlmacen: null,
        promedioOtroAlmacen: null,
      }),
    ).toThrow(expect.objectContaining({ codigo: "COSTO_REQUERIDO" }));
  });
});

describe("ordenDeBloqueo", () => {
  it("bloquea cada SKU una sola vez y siempre en el mismo orden", () => {
    expect(ordenDeBloqueo(["sku-c", "sku-a", "sku-c", "sku-b"])).toEqual([
      "sku-a",
      "sku-b",
      "sku-c",
    ]);
    expect(ordenDeBloqueo(["sku-b", "sku-a"])).toEqual(ordenDeBloqueo(["sku-a", "sku-b"]));
  });
});
