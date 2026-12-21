import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import type { TipoMovimiento } from "../inventario/kardex";
import { ubicacionTrasMovimiento, type TipoAlmacen } from "./kardex";
import type { UbicacionSerie } from "./reglas";

const CEN = "alm-cen";
const TDA1 = "alm-tda1";
const TRANSITO = "alm-transito";
const GAR1 = "alm-garantia-tda1";

function mover(
  tipo: TipoMovimiento,
  almacenId: string,
  almacenTipo: TipoAlmacen,
  actual: UbicacionSerie | null,
): UbicacionSerie {
  return ubicacionTrasMovimiento({ serie: "SN-0001", tipo, almacenId, almacenTipo, actual });
}

function codigo(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (e instanceof ErrorDeNegocio) return e.codigo;
    throw e;
  }
  return "OK";
}

describe("ubicacionTrasMovimiento (sección 4.2)", () => {
  it("GS-01: la compra crea la serie en_stock en el almacén", () => {
    expect(mover("ingreso_compra", CEN, "normal", null)).toEqual({
      estado: "en_stock",
      almacenId: CEN,
    });
  });

  it("GS-03: una serie que ya existe no vuelve a ingresar", () => {
    expect(
      codigo(() => mover("ingreso_compra", CEN, "normal", { estado: "baja", almacenId: null })),
    ).toBe("SERIE_DUPLICADA");
  });

  it("GS-08 y GS-09: la venta exige la serie en_stock en el almacén de la caja", () => {
    expect(mover("salida_venta", TDA1, "normal", { estado: "en_stock", almacenId: TDA1 })).toEqual({
      estado: "vendida",
      almacenId: null,
    });
    expect(
      codigo(() => mover("salida_venta", TDA1, "normal", { estado: "en_stock", almacenId: CEN })),
    ).toBe("SERIE_NO_DISPONIBLE");
  });

  it("GS-06: transferencia en dos pasos por tránsito; lo no recibido sigue en tránsito", () => {
    const enCamino = mover("salida_transferencia", CEN, "normal", {
      estado: "en_stock",
      almacenId: CEN,
    });
    expect(enCamino).toEqual({ estado: "en_transito", almacenId: null });
    const enTransito = mover("ingreso_transferencia", TRANSITO, "transito", enCamino);
    expect(enTransito).toEqual({ estado: "en_transito", almacenId: TRANSITO });
    const saliendo = mover("salida_transferencia", TRANSITO, "transito", enTransito);
    expect(mover("ingreso_transferencia", TDA1, "normal", saliendo)).toEqual({
      estado: "en_stock",
      almacenId: TDA1,
    });
    // El faltante se da de baja con el ajuste `diferencia_transferencia` en tránsito.
    expect(mover("ajuste_salida", TRANSITO, "transito", enTransito)).toEqual({
      estado: "baja",
      almacenId: null,
    });
  });

  it("GS-15 y GS-31: la devolución vuelve en_stock, o en_garantia al almacén de garantía", () => {
    const vendida: UbicacionSerie = { estado: "vendida", almacenId: null };
    expect(mover("ingreso_devolucion", TDA1, "normal", vendida)).toEqual({
      estado: "en_stock",
      almacenId: TDA1,
    });
    expect(mover("ingreso_devolucion", GAR1, "garantia", vendida)).toEqual({
      estado: "en_garantia",
      almacenId: GAR1,
    });
  });

  it("GS-32: en el cambio sale la buena (vendida) y entra la fallada al almacén de garantía", () => {
    expect(
      mover("salida_garantia", TDA1, "normal", { estado: "en_stock", almacenId: TDA1 }),
    ).toEqual({ estado: "vendida", almacenId: null });
    expect(
      mover("ingreso_garantia", GAR1, "garantia", { estado: "vendida", almacenId: null }),
    ).toEqual({ estado: "en_garantia", almacenId: GAR1 });
    expect(
      codigo(() =>
        mover("ingreso_garantia", TDA1, "normal", { estado: "vendida", almacenId: null }),
      ),
    ).toBe("SERIE_NO_DISPONIBLE");
  });

  it("GS-33 y GS-34: la fallada sale al proveedor o por ajuste dañado desde garantía", () => {
    const enGarantia: UbicacionSerie = { estado: "en_garantia", almacenId: GAR1 };
    expect(mover("salida_garantia_proveedor", GAR1, "garantia", enGarantia)).toEqual({
      estado: "devuelta_proveedor",
      almacenId: null,
    });
    expect(mover("ajuste_salida", GAR1, "garantia", enGarantia)).toEqual({
      estado: "baja",
      almacenId: null,
    });
    expect(mover("ingreso_garantia_proveedor", CEN, "normal", null)).toEqual({
      estado: "en_stock",
      almacenId: CEN,
    });
  });

  it("GS-16: el ajuste de salida exige la serie en ese almacén", () => {
    expect(
      codigo(() => mover("ajuste_salida", TDA1, "normal", { estado: "en_stock", almacenId: CEN })),
    ).toBe("SERIE_NO_DISPONIBLE");
  });

  it("una serie sin registrar no sale", () => {
    expect(codigo(() => mover("salida_venta", TDA1, "normal", null))).toBe("SERIE_NO_DISPONIBLE");
  });
});
