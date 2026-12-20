import { describe, expect, it } from "vitest";
import { aplicarAjusteCosto, type Existencia } from ".";
import { aTexto, monto, multiplicar } from "../dinero";

// docs/modulos/importaciones.md, sección 9, pasos 5 y 6: el movimiento `ajuste_costo` cambia el
// valor del stock sin mover unidades. Costos sin IGV.
const CENTRAL = "almacen-central";
const PELOTA = "sku-pelota-t5";

function existencia(cantidad: number, costoPromedio: string | null): Existencia {
  return { almacenId: CENTRAL, skuId: PELOTA, cantidad, costoPromedio };
}

const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });

describe("aplicarAjusteCosto", () => {
  it("IM-21: +252.00 sobre 200 u a 20.239000 deja el promedio en 21.499000, cantidad 0", () => {
    const r = aplicarAjusteCosto(existencia(200, "20.239000"), "252.00");
    expect(r.movimiento).toEqual({
      tipo: "ajuste_costo",
      cantidad: 0,
      costoTotal: "252.00",
      saldoCantidad: 200,
      saldoCostoPromedio: "21.499000",
    });
    expect(r.existencia).toEqual(existencia(200, "21.499000"));
    expect(r.sobrante).toBe("0.00");
  });

  it("IM-22: +151.20 sobre 120 u a 20.239000 → 21.499000", () => {
    const r = aplicarAjusteCosto(existencia(120, "20.239000"), "151.20");
    expect(r.movimiento.saldoCostoPromedio).toBe("21.499000");
    expect(r.movimiento.saldoCantidad).toBe(120);
  });

  it("IM-24: +135.00 sobre 90 u a 19.333333 → 20.833333 (sobre el promedio guardado)", () => {
    expect(aplicarAjusteCosto(existencia(90, "19.333333"), "135.00").existencia.costoPromedio).toBe(
      "20.833333",
    );
  });

  it("IM-25: +150.00 sobre 140 u a 19.333333 → 20.404762", () => {
    expect(
      aplicarAjusteCosto(existencia(140, "19.333333"), "150.00").existencia.costoPromedio,
    ).toBe("20.404762");
  });

  it("IM-26: −24.00 sobre 120 u a 20.239000 → 20.039000, con signo en el costo total", () => {
    const r = aplicarAjusteCosto(existencia(120, "20.239000"), "-24.00");
    expect(r.movimiento.costoTotal).toBe("-24.00");
    expect(r.movimiento.saldoCostoPromedio).toBe("20.039000");
    expect(r.sobrante).toBe("0.00");
  });

  it("IM-28: −15.00 sobre 10 u a 1.000000: el promedio queda en 0 y −5.00 sobra", () => {
    const r = aplicarAjusteCosto(existencia(10, "1.000000"), "-15.00");
    expect(r.movimiento.costoTotal).toBe("-10.00");
    expect(r.movimiento.saldoCostoPromedio).toBe("0.000000");
    expect(r.sobrante).toBe("-5.00");
  });

  it("baja exacta al valor en stock: promedio 0 sin sobrante", () => {
    const r = aplicarAjusteCosto(existencia(10, "1.000000"), "-10.00");
    expect(r.movimiento.saldoCostoPromedio).toBe("0.000000");
    expect(r.sobrante).toBe("0.00");
  });

  it("IM-30: Tienda 1 con 3 u a 10.000000 recibe +100.00 → 43.333333; valoriza 130.00", () => {
    const r = aplicarAjusteCosto(existencia(3, "10.000000"), "100.00");
    expect(r.movimiento.costoTotal).toBe("100.00");
    expect(r.movimiento.saldoCostoPromedio).toBe("43.333333");
    // 3 × 43.333333 = 129.999999 → 130.00
    expect(aTexto(multiplicar(monto("3"), monto(r.movimiento.saldoCostoPromedio)))).toBe("130.00");
  });

  it("IM-31 (parte pura): el saldo de unidades no cambia y la cantidad es 0", () => {
    const r = aplicarAjusteCosto(existencia(120, "20.239000"), "151.20");
    expect(r.movimiento.cantidad).toBe(0);
    expect(r.existencia.cantidad).toBe(120);
  });

  it("sin saldo no hay a quién ajustar", () => {
    expect(() => aplicarAjusteCosto(existencia(0, "20.000000"), "10.00")).toThrow(
      codigo("AJUSTE_COSTO_SIN_SALDO"),
    );
  });

  it("un ajuste de 0.00 no se registra", () => {
    expect(() => aplicarAjusteCosto(existencia(5, "20.000000"), "0.00")).toThrow(
      codigo("AJUSTE_COSTO_EN_CERO"),
    );
  });
});
