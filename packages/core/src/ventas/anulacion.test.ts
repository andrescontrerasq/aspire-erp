import { describe, expect, it } from "vitest";
import type { Actor } from "../acceso";
import {
  necesitaAprobadorParaDevolver,
  validarAnulacion,
  validarAprobadorDeDevolucion,
  validarAprobadorDeVenta,
  validarCorreccionPago,
} from "./anulacion";

// docs/modulos/pos.md, secciones 6 («Corregir el medio de pago») y 8; revisión, puntos 26 y 27.
const TIENDA = "local-tienda-2";
const TURNO = "turno-abierto";
/** 2026-11-20 10:00 en Lima. */
const AHORA = new Date("2026-11-20T15:00:00Z");

function actor(id: string, rol: Actor["rol"], locales: string[] = [TIENDA]): Actor {
  return { id, rol, locales, activo: true, vigenteHasta: null };
}

describe("validarAprobadorDeVenta (anulación y corrección del pago)", () => {
  const base = { solicitanteId: "u-rosa", cobradaPor: "u-rosa", localId: TIENDA, ahora: AHORA };

  it("la encargada de la tienda aprueba la anulación que pide la vendedora", () => {
    expect(() =>
      validarAprobadorDeVenta({ ...base, aprobador: actor("u-encargada", "encargada") }),
    ).not.toThrow();
  });

  it("el admin aprueba en cualquier tienda", () => {
    expect(() =>
      validarAprobadorDeVenta({ ...base, aprobador: actor("u-admin", "admin", []) }),
    ).not.toThrow();
  });

  it("la vendedora no aprueba", () => {
    expect(() =>
      validarAprobadorDeVenta({ ...base, aprobador: actor("u-otra", "vendedora") }),
    ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
  });

  it("una encargada de otra tienda no aprueba", () => {
    expect(() =>
      validarAprobadorDeVenta({
        ...base,
        aprobador: actor("u-encargada-tda1", "encargada", ["local-tienda-1"]),
      }),
    ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
  });

  it("quien pide no se aprueba a sí misma", () => {
    expect(() =>
      validarAprobadorDeVenta({
        ...base,
        solicitanteId: "u-encargada",
        cobradaPor: "u-rosa",
        aprobador: actor("u-encargada", "encargada"),
      }),
    ).toThrow(expect.objectContaining({ codigo: "AUTOAPROBACION" }));
  });

  it("la encargada que cobró la venta no aprueba su anulación aunque la pida otra persona", () => {
    expect(() =>
      validarAprobadorDeVenta({
        ...base,
        solicitanteId: "u-rosa",
        cobradaPor: "u-encargada",
        aprobador: actor("u-encargada", "encargada"),
      }),
    ).toThrow(expect.objectContaining({ codigo: "AUTOAPROBACION" }));
  });

  it("si cobró la encargada, aprueba otra encargada o el admin", () => {
    const cobro = { ...base, solicitanteId: "u-encargada", cobradaPor: "u-encargada" };
    expect(() =>
      validarAprobadorDeVenta({ ...cobro, aprobador: actor("u-encargada-2", "encargada") }),
    ).not.toThrow();
    expect(() =>
      validarAprobadorDeVenta({ ...cobro, aprobador: actor("u-admin", "admin", []) }),
    ).not.toThrow();
  });
});

describe("validarAnulacion", () => {
  const venta = {
    estado: "completada" as const,
    turnoCajaId: TURNO,
    /** 2026-11-20 09:15 en Lima. */
    fecha: new Date("2026-11-20T14:15:00Z"),
    pagadaConNota: false,
    conDevoluciones: false,
  };
  const ok = { venta, turnoAbiertoId: TURNO, ahora: AHORA };

  it("venta del turno abierto y del mismo día: se anula", () => {
    expect(() => validarAnulacion(ok)).not.toThrow();
  });

  it("venta ya anulada: rechazada", () => {
    expect(() => validarAnulacion({ ...ok, venta: { ...venta, estado: "anulada" } })).toThrow(
      expect.objectContaining({ codigo: "VENTA_YA_ANULADA" }),
    );
  });

  it("venta por mensaje (sin turno): no se anula en caja, se devuelve", () => {
    expect(() => validarAnulacion({ ...ok, venta: { ...venta, turnoCajaId: null } })).toThrow(
      expect.objectContaining({ codigo: "ANULACION_OTRO_TURNO" }),
    );
  });

  it("venta de otro turno (cerrado o de otra caja): se hace una devolución", () => {
    expect(() => validarAnulacion({ ...ok, turnoAbiertoId: "otro-turno" })).toThrow(
      expect.objectContaining({ codigo: "ANULACION_OTRO_TURNO" }),
    );
  });

  it("venta de ayer en un turno que sigue abierto: rechazada", () => {
    // 2026-11-19 23:50 en Lima; hoy es 2026-11-20.
    const ayer = { ...venta, fecha: new Date("2026-11-20T04:50:00Z") };
    expect(() => validarAnulacion({ ...ok, venta: ayer })).toThrow(
      expect.objectContaining({ codigo: "ANULACION_OTRO_DIA" }),
    );
  });

  it("venta a las 23:59 en Lima, anulada a las 23:59 del mismo día: se anula", () => {
    const noche = { ...venta, fecha: new Date("2026-11-21T04:58:00Z") };
    expect(() =>
      validarAnulacion({ ...ok, venta: noche, ahora: new Date("2026-11-21T04:59:00Z") }),
    ).not.toThrow();
  });

  it("venta pagada con nota de crédito: no se anula, se hace una devolución (punto 27)", () => {
    expect(() => validarAnulacion({ ...ok, venta: { ...venta, pagadaConNota: true } })).toThrow(
      expect.objectContaining({ codigo: "ANULACION_CON_NOTA" }),
    );
  });

  it("venta con una devolución: ya no se anula", () => {
    expect(() => validarAnulacion({ ...ok, venta: { ...venta, conDevoluciones: true } })).toThrow(
      expect.objectContaining({ codigo: "ANULACION_CON_DEVOLUCION" }),
    );
  });
});

describe("validarCorreccionPago", () => {
  const pago = {
    medio: "yape" as const,
    reemplazado: false,
    ventaAnulada: false,
    turnoCajaId: TURNO,
  };
  const ok = {
    pago,
    turnoAbiertoId: TURNO,
    nuevo: { medio: "efectivo" as const, numeroOperacion: null },
  };

  it("se marcó Yape y pagó en efectivo: se corrige", () => {
    expect(() => validarCorreccionPago(ok)).not.toThrow();
  });

  it("de efectivo a tarjeta con el número del voucher: se corrige", () => {
    expect(() =>
      validarCorreccionPago({
        ...ok,
        pago: { ...pago, medio: "efectivo" },
        nuevo: { medio: "tarjeta", numeroOperacion: "004512" },
      }),
    ).not.toThrow();
  });

  it("a tarjeta sin número de operación: rechazada", () => {
    expect(() =>
      validarCorreccionPago({ ...ok, nuevo: { medio: "tarjeta", numeroOperacion: " " } }),
    ).toThrow(expect.objectContaining({ codigo: "NUMERO_OPERACION_REQUERIDO" }));
  });

  it("al mismo medio: no hay nada que corregir", () => {
    expect(() =>
      validarCorreccionPago({ ...ok, nuevo: { medio: "yape", numeroOperacion: "123" } }),
    ).toThrow(expect.objectContaining({ codigo: "MISMO_MEDIO" }));
  });

  it("un pago ya corregido no se corrige otra vez (se corrige el nuevo)", () => {
    expect(() => validarCorreccionPago({ ...ok, pago: { ...pago, reemplazado: true } })).toThrow(
      expect.objectContaining({ codigo: "PAGO_YA_CORREGIDO" }),
    );
  });

  it("pago de una venta anulada: rechazada", () => {
    expect(() => validarCorreccionPago({ ...ok, pago: { ...pago, ventaAnulada: true } })).toThrow(
      expect.objectContaining({ codigo: "VENTA_ANULADA" }),
    );
  });

  it("pago de otro turno: rechazada (el arqueo de ese turno ya se cerró)", () => {
    expect(() => validarCorreccionPago({ ...ok, turnoAbiertoId: "otro-turno" })).toThrow(
      expect.objectContaining({ codigo: "CORRECCION_OTRO_TURNO" }),
    );
  });

  it("con nota de crédito, ni desde ni hacia: rechazada", () => {
    expect(() =>
      validarCorreccionPago({ ...ok, pago: { ...pago, medio: "nota_credito" } }),
    ).toThrow(expect.objectContaining({ codigo: "CORRECCION_CON_NOTA" }));
    expect(() =>
      validarCorreccionPago({ ...ok, nuevo: { medio: "nota_credito", numeroOperacion: null } }),
    ).toThrow(expect.objectContaining({ codigo: "CORRECCION_CON_NOTA" }));
  });
});

// Revisión, punto 42: la devolución la aprueba la encargada con su PIN en la caja, sin cerrar la
// sesión de la vendedora.
describe("necesitaAprobadorParaDevolver", () => {
  it("la encargada o el admin en la caja la registran sin PIN", () => {
    expect(necesitaAprobadorParaDevolver(actor("u-encargada", "encargada"), TIENDA, AHORA)).toBe(
      false,
    );
    expect(necesitaAprobadorParaDevolver(actor("u-admin", "admin", []), TIENDA, AHORA)).toBe(false);
  });

  it("la vendedora de la tienda la registra con el PIN de otra persona", () => {
    expect(necesitaAprobadorParaDevolver(actor("u-rosa", "vendedora"), TIENDA, AHORA)).toBe(true);
  });

  it("una vendedora de otra tienda o un rol que no vende, no", () => {
    expect(() =>
      necesitaAprobadorParaDevolver(
        actor("u-otra", "vendedora", ["local-tienda-1"]),
        TIENDA,
        AHORA,
      ),
    ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
    expect(() =>
      necesitaAprobadorParaDevolver(actor("u-contador", "contador", []), TIENDA, AHORA),
    ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
  });

  it("una encargada de otra tienda tampoco devuelve aquí", () => {
    expect(() =>
      necesitaAprobadorParaDevolver(
        actor("u-encargada-tda1", "encargada", ["local-tienda-1"]),
        TIENDA,
        AHORA,
      ),
    ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
  });
});

describe("validarAprobadorDeDevolucion", () => {
  const base = { solicitanteId: "u-rosa", localId: TIENDA, ahora: AHORA };

  it("la encargada de la tienda o el admin aprueban", () => {
    expect(() =>
      validarAprobadorDeDevolucion({ ...base, aprobador: actor("u-encargada", "encargada") }),
    ).not.toThrow();
    expect(() =>
      validarAprobadorDeDevolucion({ ...base, aprobador: actor("u-admin", "admin", []) }),
    ).not.toThrow();
  });

  it("otra vendedora o una encargada de otra tienda no aprueban", () => {
    expect(() =>
      validarAprobadorDeDevolucion({ ...base, aprobador: actor("u-otra", "vendedora") }),
    ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
    expect(() =>
      validarAprobadorDeDevolucion({
        ...base,
        aprobador: actor("u-encargada-tda1", "encargada", ["local-tienda-1"]),
      }),
    ).toThrow(expect.objectContaining({ codigo: "NO_AUTORIZADO" }));
  });

  it("quien pide no se aprueba a sí misma", () => {
    expect(() =>
      validarAprobadorDeDevolucion({ ...base, aprobador: actor("u-rosa", "vendedora") }),
    ).toThrow(expect.objectContaining({ codigo: "AUTOAPROBACION" }));
  });
});
