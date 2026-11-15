import { describe, expect, it } from "vitest";
import { calcularLineaVenta, repartirDescuentoTotal, techoADecimos } from ".";
import { aTexto, monto, sumar } from "../dinero";

// docs/modulos/pos.md, sección 5 («Descuento sobre el total»): «te dejo las tres en S/ 200».

describe("repartirDescuentoTotal", () => {
  it("ejemplo de la spec: S/ 219.90 → S/ 200.00 queda en 81.80, 63.70 y 54.50", () => {
    // En décimos: 818.55, 636.65 y 544.79 → 818, 636, 544 (1,998); los dos que faltan van
    // a los mayores restos (0.79 y 0.65).
    expect(
      repartirDescuentoTotal(
        [{ bruto: "90.00" }, { bruto: "70.00" }, { bruto: "59.90" }],
        "200.00",
      ),
    ).toEqual({
      totalAplicado: "200.00",
      lineas: [
        { total: "81.80", descuento: "8.20" },
        { total: "63.70", descuento: "6.30" },
        { total: "54.50", descuento: "5.40" },
      ],
    });
  });

  it("un total pedido que no es múltiplo de S/ 0.10 sube (199.95 → 200.00)", () => {
    expect(
      repartirDescuentoTotal([{ bruto: "90.00" }, { bruto: "70.00" }, { bruto: "59.90" }], "199.95")
        .totalAplicado,
    ).toBe("200.00");
  });

  it("una sola línea se lleva todo el descuento", () => {
    expect(repartirDescuentoTotal([{ bruto: "59.90" }], "50.00")).toEqual({
      totalAplicado: "50.00",
      lineas: [{ total: "50.00", descuento: "9.90" }],
    });
  });

  it("si la proporción divide exacto, no sobran décimos", () => {
    expect(
      repartirDescuentoTotal([{ bruto: "100.00" }, { bruto: "100.00" }], "150.00").lineas,
    ).toEqual([
      { total: "75.00", descuento: "25.00" },
      { total: "75.00", descuento: "25.00" },
    ]);
  });

  it("empate de restos: el décimo que falta va a la línea de mayor bruto", () => {
    // 15.00 y 5.00 → 19.80: en décimos 148.5 y 49.5 (197); falta 1 y los restos empatan.
    expect(repartirDescuentoTotal([{ bruto: "5.00" }, { bruto: "15.00" }], "19.80").lineas).toEqual(
      [
        { total: "4.90", descuento: "0.10" },
        { total: "14.90", descuento: "0.10" },
      ],
    );
  });

  it("las líneas suman exactamente el total aplicado", () => {
    const { totalAplicado, lineas } = repartirDescuentoTotal(
      [{ bruto: "12.90" }, { bruto: "38.70" }, { bruto: "59.90" }, { bruto: "149.90" }],
      "233.30",
    );
    expect(aTexto(sumar(...lineas.map((l) => monto(l.total))))).toBe(totalAplicado);
    for (const l of lineas) expect(techoADecimos(l.total)).toBe(l.total);
  });

  it("cada línea, recalculada con su descuento, queda en el mismo total (sin otro redondeo)", () => {
    const { lineas } = repartirDescuentoTotal(
      [{ bruto: "90.00" }, { bruto: "70.00" }, { bruto: "59.90" }],
      "200.00",
    );
    const [primera] = lineas;
    expect(
      calcularLineaVenta({
        cantidad: 1,
        precioUnitario: "90.00",
        afectacionIgv: "10",
        descuento: { tipo: "monto", valor: primera?.descuento ?? "" },
      }).total,
    ).toBe("81.80");
  });

  it("rechaza un total mayor que el bruto, cero o negativo, y una venta sin líneas", () => {
    const lineas = [{ bruto: "90.00" }, { bruto: "70.00" }];
    for (const total of ["160.10", "0", "-10.00"]) {
      expect(() => repartirDescuentoTotal(lineas, total)).toThrow(
        expect.objectContaining({ codigo: "DESCUENTO_INVALIDO" }),
      );
    }
    expect(() => repartirDescuentoTotal([], "10.00")).toThrow(
      expect.objectContaining({ codigo: "SIN_LINEAS" }),
    );
  });

  it("el total igual al bruto no descuenta nada", () => {
    expect(
      repartirDescuentoTotal([{ bruto: "90.00" }, { bruto: "70.00" }], "160.00").lineas,
    ).toEqual([
      { total: "90.00", descuento: "0.00" },
      { total: "70.00", descuento: "0.00" },
    ]);
  });
});
