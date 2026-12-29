import { describe, expect, it } from "vitest";
import {
  errorApi,
  respuestaConfirmarPago,
  respuestaEstadoPedido,
  respuestaFormularioPago,
  solicitudConfirmarPago,
} from ".";

// docs/modulos/pago-web.md, sección 8 (contrato del pago con la tienda).

describe("POST /v1/pedidos/{id}/pago", () => {
  it("responde el form token, la llave pública y el monto como texto con 2 decimales", () => {
    const ok = { form_token: "tok", llave_publica: "llave", monto: "289.80" };
    expect(respuestaFormularioPago.parse(ok)).toEqual(ok);
    expect(respuestaFormularioPago.safeParse({ ...ok, monto: 289.8 }).success).toBe(false);
    expect(respuestaFormularioPago.safeParse({ ...ok, correo: "x@y.pe" }).success).toBe(false);
  });
});

describe("POST /v1/pedidos/{id}/pago/confirmar", () => {
  const firmado = {
    "kr-answer": '{"orderStatus":"PAID"}',
    "kr-hash": "a".repeat(64),
    "kr-hash-algorithm": "sha256_hmac",
    "kr-hash-key": "sha256_hmac",
    "kr-answer-type": "V4/Payment",
  };

  it("acepta los campos kr-* del navegador; solo kr-answer y kr-hash son obligatorios", () => {
    expect(solicitudConfirmarPago.safeParse(firmado).success).toBe(true);
    expect(
      solicitudConfirmarPago.safeParse({
        "kr-answer": firmado["kr-answer"],
        "kr-hash": firmado["kr-hash"],
      }).success,
    ).toBe(true);
  });

  it("rechaza un campo de más (un monto que mande la tienda) y la falta de la firma", () => {
    expect(solicitudConfirmarPago.safeParse({ ...firmado, monto: "289.80" }).success).toBe(false);
    expect(solicitudConfirmarPago.safeParse({ "kr-answer": "{}" }).success).toBe(false);
  });

  it("responde procesando, pagado o rechazado", () => {
    for (const estado of ["procesando", "pagado", "rechazado"]) {
      expect(respuestaConfirmarPago.safeParse({ estado }).success).toBe(true);
    }
    expect(respuestaConfirmarPago.safeParse({ estado: "aprobado" }).success).toBe(false);
  });
});

describe("GET /v1/pedidos/{id} (PG-15)", () => {
  it("estado y comprobante; el despacho es opcional", () => {
    const pagado = { numero: "PW-000001", estado: "pagado", comprobante: "B004-00000001" };
    expect(respuestaEstadoPedido.parse(pagado)).toEqual(pagado);
    expect(
      respuestaEstadoPedido.safeParse({
        numero: "PW-000001",
        estado: "despachado",
        comprobante: "F004-00000002",
        despacho: { courier: "Olva", guia: "123" },
      }).success,
    ).toBe(true);
    expect(
      respuestaEstadoPedido.safeParse({ numero: "PW-000001", estado: "esperando_pago" }).success,
    ).toBe(true);
  });

  it("RV-22 a RV-24: el pago en curso, solo con su estado", () => {
    const base = { numero: "PW-000001", estado: "vencido" };
    for (const estado of ["procesando", "en_revision", "devuelto", "atendido"]) {
      const con = { ...base, pago: { estado } };
      expect(respuestaEstadoPedido.parse(con)).toEqual(con);
    }
    for (const pago of [
      {},
      { estado: "a_revisar" },
      { estado: "en_revision", monto: "289.70" },
      { estado: "en_revision", motivo: "monto" },
      { estado: "en_revision", transaccion: "x" },
    ]) {
      expect(respuestaEstadoPedido.safeParse({ ...base, pago }).success).toBe(false);
    }
  });

  it("no admite cliente, total ni almacén", () => {
    const base = { numero: "PW-000001", estado: "pagado" };
    for (const extra of [{ cliente: "x" }, { total: "289.80" }, { almacen: "CEN" }]) {
      expect(respuestaEstadoPedido.safeParse({ ...base, ...extra }).success).toBe(false);
    }
  });

  it("rechaza un comprobante sin el formato serie-correlativo", () => {
    expect(
      respuestaEstadoPedido.safeParse({
        numero: "PW-000001",
        estado: "pagado",
        comprobante: "B004-1",
      }).success,
    ).toBe(false);
  });
});

describe("errores del pago", () => {
  it.each([
    "pedido_vencido",
    "pedido_cancelado",
    "pedido_pagado",
    "pago_recibido",
    "firma_invalida",
  ])("%s es un error del contrato, sin detalle", (error) => {
    expect(errorApi.safeParse({ error, mensaje: "m" }).success).toBe(true);
    expect(errorApi.safeParse({ error, mensaje: "m", detalle: {} }).success).toBe(false);
  });
});
