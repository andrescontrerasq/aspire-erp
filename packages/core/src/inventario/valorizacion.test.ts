import { describe, expect, it } from "vitest";
import { valorizar } from ".";

// docs/modulos/inventario.md, sección 9. Costos sin IGV.
const CENTRAL = "almacen-central";
const TIENDA = "almacen-tienda-1";

describe("valorizar", () => {
  it("cantidad × promedio por línea, redondeado a 2, y sumado por almacén", () => {
    expect(
      valorizar([
        // 3 × 31.583333 = 94.749999 → 94.75
        { almacenId: CENTRAL, skuId: "pelota", cantidad: 3, costoPromedio: "31.583333" },
        // 7 × 10.003333 = 70.023331 → 70.02
        { almacenId: CENTRAL, skuId: "guante", cantidad: 7, costoPromedio: "10.003333" },
        { almacenId: TIENDA, skuId: "pelota", cantidad: 2, costoPromedio: "30.000000" },
      ]),
    ).toEqual({
      lineas: [
        {
          almacenId: CENTRAL,
          skuId: "pelota",
          cantidad: 3,
          costoPromedio: "31.583333",
          valor: "94.75",
        },
        {
          almacenId: CENTRAL,
          skuId: "guante",
          cantidad: 7,
          costoPromedio: "10.003333",
          valor: "70.02",
        },
        {
          almacenId: TIENDA,
          skuId: "pelota",
          cantidad: 2,
          costoPromedio: "30.000000",
          valor: "60.00",
        },
      ],
      porAlmacen: [
        { almacenId: CENTRAL, skus: 2, unidades: 10, valor: "164.77" },
        { almacenId: TIENDA, skus: 1, unidades: 2, valor: "60.00" },
      ],
      total: { skus: 3, unidades: 12, valor: "224.77" },
    });
  });

  it("el total suma las líneas ya redondeadas, para que el detalle cuadre", () => {
    // Cada línea: 1 × 0.005 = 0.005 → 0.01. El total es 0.02 (no 0.01 del exacto 0.010).
    const { porAlmacen, total } = valorizar([
      { almacenId: CENTRAL, skuId: "a", cantidad: 1, costoPromedio: "0.005000" },
      { almacenId: CENTRAL, skuId: "b", cantidad: 1, costoPromedio: "0.005000" },
    ]);
    expect(porAlmacen[0]?.valor).toBe("0.02");
    expect(total.valor).toBe("0.02");
  });

  it("los saldos en cero no cuentan", () => {
    expect(
      valorizar([{ almacenId: TIENDA, skuId: "a", cantidad: 0, costoPromedio: "30.000000" }]),
    ).toEqual({ lineas: [], porAlmacen: [], total: { skus: 0, unidades: 0, valor: "0.00" } });
  });
});
