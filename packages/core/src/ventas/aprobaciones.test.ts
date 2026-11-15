import { describe, expect, it } from "vitest";
import {
  aprobacionVale,
  calcularLineaVenta,
  esBajoCosto,
  estadoSolicitud,
  validarAprobadorBajoCosto,
  venceEnSolicitud,
  type LineaPorAprobar,
  type Solicitud,
} from ".";
import type { Actor } from "../acceso";

// docs/modulos/pos.md, sección 5 («Venta bajo costo») y sección 7.
const TIENDA = "local-tienda-1";
const PEDIDA = new Date("2026-11-20T15:00:00Z");
/** 10 minutos después de pedida. */
const VENCE = new Date("2026-11-20T15:10:00Z");

function actor(id: string, rol: Actor["rol"], locales: string[] = [TIENDA]): Actor {
  return { id, rol, locales, activo: true, vigenteHasta: null };
}

describe("esBajoCosto", () => {
  it("valor sin IGV igual al costo: permitida", () => {
    // S/ 23.60 con IGV = 20.000000 sin IGV
    const linea = calcularLineaVenta({
      cantidad: 1,
      precioUnitario: "23.60",
      afectacionIgv: "10",
      descuento: null,
    });
    expect(esBajoCosto({ valorUnitario: linea.valorUnitario, costoPromedio: "20.000000" })).toBe(
      false,
    );
  });

  it("un céntimo por debajo del costo: requiere admin", () => {
    expect(esBajoCosto({ valorUnitario: "19.990000", costoPromedio: "20.000000" })).toBe(true);
  });

  it("compara con 6 decimales, sin redondear a céntimos", () => {
    expect(esBajoCosto({ valorUnitario: "19.999999", costoPromedio: "20.000000" })).toBe(true);
  });

  it("un descuento que lleva la línea bajo costo la bloquea", () => {
    // 23.60 con 5 %: 22.42 → 22.50; sin IGV 19.067797 < 20
    const linea = calcularLineaVenta({
      cantidad: 1,
      precioUnitario: "23.60",
      afectacionIgv: "10",
      descuento: { tipo: "porcentaje", valor: "5" },
    });
    expect(esBajoCosto({ valorUnitario: linea.valorUnitario, costoPromedio: "20.000000" })).toBe(
      true,
    );
  });
});

describe("solicitud de aprobación remota", () => {
  const linea: LineaPorAprobar = { skuId: "sku-1", cantidad: 2, total: "40.00", clienteId: null };

  it("vence a los 10 minutos de pedida", () => {
    expect(venceEnSolicitud(PEDIDA)).toEqual(new Date("2026-11-20T15:10:00Z"));
  });

  it("una pendiente pasa a vencida al cumplirse los 10 minutos", () => {
    const solicitud = { estado: "pendiente" as const, venceEn: VENCE };
    expect(estadoSolicitud(solicitud, new Date("2026-11-20T15:09:59Z"))).toBe("pendiente");
    expect(estadoSolicitud(solicitud, new Date("2026-11-20T15:10:00Z"))).toBe("vencida");
  });

  it("aprobada o rechazada no cambian con el tiempo", () => {
    const despues = new Date("2026-11-20T16:00:00Z");
    expect(estadoSolicitud({ estado: "aprobada", venceEn: VENCE }, despues)).toBe("aprobada");
    expect(estadoSolicitud({ estado: "rechazada", venceEn: VENCE }, despues)).toBe("rechazada");
  });

  describe("aprobacionVale", () => {
    const aprobada: Solicitud = { estado: "aprobada", venceEn: VENCE, linea };
    const ahora = new Date("2026-11-20T15:05:00Z");

    it("vale para la misma línea tal como se pidió", () => {
      expect(aprobacionVale(aprobada, { ...linea }, ahora)).toBe(true);
    });

    it("deja de valer al cambiar la cantidad, el precio final, el SKU o el cliente", () => {
      expect(aprobacionVale(aprobada, { ...linea, cantidad: 3 }, ahora)).toBe(false);
      expect(aprobacionVale(aprobada, { ...linea, total: "39.90" }, ahora)).toBe(false);
      expect(aprobacionVale(aprobada, { ...linea, skuId: "sku-2" }, ahora)).toBe(false);
      expect(aprobacionVale(aprobada, { ...linea, clienteId: "cliente-1" }, ahora)).toBe(false);
    });

    it("una pendiente, rechazada o vencida no sirve para cobrar", () => {
      for (const estado of ["pendiente", "rechazada", "vencida"] as const) {
        expect(aprobacionVale({ ...aprobada, estado }, linea, ahora)).toBe(false);
      }
      // pendiente cuyo plazo ya pasó
      expect(
        aprobacionVale(
          { ...aprobada, estado: "pendiente" },
          linea,
          new Date("2026-11-20T15:11:00Z"),
        ),
      ).toBe(false);
    });
  });
});

describe("validarAprobadorBajoCosto", () => {
  const ahora = PEDIDA;

  it("la aprueba el admin", () => {
    expect(() =>
      validarAprobadorBajoCosto({
        aprobador: actor("u-admin", "admin", []),
        solicitanteId: "u-vendedora",
        localId: TIENDA,
        ahora,
      }),
    ).not.toThrow();
  });

  it("la encargada intenta aprobarla: rechazada", () => {
    expect(() =>
      validarAprobadorBajoCosto({
        aprobador: actor("u-encargada", "encargada"),
        solicitanteId: "u-vendedora",
        localId: TIENDA,
        ahora,
      }),
    ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
  });

  it("el admin que vende no se la aprueba a sí mismo", () => {
    expect(() =>
      validarAprobadorBajoCosto({
        aprobador: actor("u-admin", "admin", []),
        solicitanteId: "u-admin",
        localId: TIENDA,
        ahora,
      }),
    ).toThrow(expect.objectContaining({ codigo: "AUTOAPROBACION" }));
  });
});
