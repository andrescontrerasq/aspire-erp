import { describe, expect, it } from "vitest";
import {
  aprobacionDescuento,
  calcularLineaVenta,
  porcentajeDescuento,
  validarAprobadorDescuento,
  type PoliticaDescuento,
} from ".";
import type { Actor } from "../acceso";

// docs/modulos/pos.md, secciones 5 y 7, y la revisión (puntos 4 y 6): vendedora 5 %,
// encargada 15 %, admin sin tope; quien vende siempre tiene el 5 %.
const POLITICA: PoliticaDescuento = { topeVendedora: "5", topeEncargada: "15" };
const TIENDA = "local-tienda-1";
const OTRA_TIENDA = "local-tienda-2";
const AHORA = new Date("2026-11-20T15:00:00Z");

function actor(id: string, rol: Actor["rol"], locales: string[] = [TIENDA], activo = true): Actor {
  return { id, rol, locales, activo, vigenteHasta: null };
}

describe("porcentajeDescuento", () => {
  it("es el descuento real entre el bruto, con 2 decimales", () => {
    expect(porcentajeDescuento("59.90", "2.90")).toBe("4.84");
    expect(porcentajeDescuento("100.00", "5.00")).toBe("5.00");
    expect(porcentajeDescuento("100.00", "0.00")).toBe("0.00");
  });
});

describe("aprobacionDescuento", () => {
  const conOtra = { politica: POLITICA, hayOtraEncargada: true, bruto: "100.00" };

  it("en el tope exacto (5 %) no pide aprobación; un décimo por encima, sí", () => {
    expect(aprobacionDescuento({ ...conOtra, descuento: "5.00" })).toBe("ninguna");
    expect(aprobacionDescuento({ ...conOtra, descuento: "5.10" })).toBe("encargada");
  });

  it("sin descuento no pide nada", () => {
    expect(aprobacionDescuento({ ...conOtra, descuento: "0.00" })).toBe("ninguna");
  });

  it("hasta el 15 % la aprueba otra encargada; un décimo por encima, el admin", () => {
    expect(aprobacionDescuento({ ...conOtra, descuento: "15.00" })).toBe("encargada");
    expect(aprobacionDescuento({ ...conOtra, descuento: "15.10" })).toBe("admin");
  });

  it("si quien vende es la única encargada de la tienda, sobre el 5 % la aprueba el admin", () => {
    expect(aprobacionDescuento({ ...conOtra, hayOtraEncargada: false, descuento: "6.00" })).toBe(
      "admin",
    );
  });

  it("se mide con el descuento real: 5.1 % pedido que por el redondeo queda en 4.91 %", () => {
    // 3 × 12.90 = 38.70; 5.1 % = 1.9737 → 36.7263 sube a 36.80; real 1.90 (4.91 %)
    const linea = calcularLineaVenta({
      cantidad: 3,
      precioUnitario: "12.90",
      afectacionIgv: "10",
      descuento: { tipo: "porcentaje", valor: "5.1" },
    });
    expect(linea.descuento).toBe("1.90");
    expect(
      aprobacionDescuento({ ...conOtra, bruto: linea.bruto, descuento: linea.descuento }),
    ).toBe("ninguna");
  });
});

describe("validarAprobadorDescuento", () => {
  const vendedora = actor("u-vendedora", "vendedora");
  const encargadaQueVende = actor("u-encargada-1", "encargada");
  const otraEncargada = actor("u-encargada-2", "encargada");
  const admin = actor("u-admin", "admin", []);

  it("otra encargada de la tienda aprueba hasta el 15 %", () => {
    expect(() =>
      validarAprobadorDescuento({
        requerida: "encargada",
        aprobador: otraEncargada,
        solicitanteId: encargadaQueVende.id,
        localId: TIENDA,
        ahora: AHORA,
      }),
    ).not.toThrow();
  });

  it("el admin también aprueba lo que pide encargada", () => {
    expect(() =>
      validarAprobadorDescuento({
        requerida: "encargada",
        aprobador: admin,
        solicitanteId: vendedora.id,
        localId: TIENDA,
        ahora: AHORA,
      }),
    ).not.toThrow();
  });

  it("la encargada que vende con 6 % no se aprueba a sí misma", () => {
    expect(() =>
      validarAprobadorDescuento({
        requerida: "encargada",
        aprobador: encargadaQueVende,
        solicitanteId: encargadaQueVende.id,
        localId: TIENDA,
        ahora: AHORA,
      }),
    ).toThrow(expect.objectContaining({ codigo: "AUTOAPROBACION" }));
  });

  it("sobre el 15 % la encargada no puede: requiere admin", () => {
    expect(() =>
      validarAprobadorDescuento({
        requerida: "admin",
        aprobador: otraEncargada,
        solicitanteId: vendedora.id,
        localId: TIENDA,
        ahora: AHORA,
      }),
    ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
  });

  it("rechaza a una encargada de otra tienda, desactivada, o a una vendedora", () => {
    const rechazados = [
      actor("u-encargada-otra", "encargada", [OTRA_TIENDA]),
      actor("u-encargada-baja", "encargada", [TIENDA], false),
      actor("u-vendedora-2", "vendedora"),
    ];
    for (const aprobador of rechazados) {
      expect(() =>
        validarAprobadorDescuento({
          requerida: "encargada",
          aprobador,
          solicitanteId: vendedora.id,
          localId: TIENDA,
          ahora: AHORA,
        }),
      ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
    }
  });

  it("el admin que vende tampoco se aprueba a sí mismo", () => {
    expect(() =>
      validarAprobadorDescuento({
        requerida: "admin",
        aprobador: admin,
        solicitanteId: admin.id,
        localId: TIENDA,
        ahora: AHORA,
      }),
    ).toThrow(expect.objectContaining({ codigo: "AUTOAPROBACION" }));
  });
});
