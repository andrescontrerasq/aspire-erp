// «Mis compras» (docs/modulos/mis-compras.md, secciones 2 y 3): forma de las solicitudes y
// respuestas de las cuatro rutas.
import { describe, expect, it } from "vitest";
import {
  errorApi,
  respuestaComprasCliente,
  respuestaConfirmarVerificacion,
  respuestaDesvinculo,
  respuestaVerificacion,
  solicitudConfirmarVerificacion,
  solicitudVerificacion,
} from ".";

const cuenta = "0193b6f0-0000-7000-8000-000000000001";

describe("«Mis compras» en el contrato", () => {
  it("la solicitud de verificación exige el número según el tipo de documento", () => {
    const ok = { cliente_web_id: cuenta, tipo_documento: "dni", numero_documento: "45678912" };
    expect(solicitudVerificacion.safeParse(ok).success).toBe(true);
    expect(solicitudVerificacion.safeParse({ ...ok, numero_documento: "4567891" }).success).toBe(
      false,
    );
    expect(
      solicitudVerificacion.safeParse({
        ...ok,
        tipo_documento: "ruc",
        numero_documento: "20123456789",
      }).success,
    ).toBe(true);
    expect(solicitudVerificacion.safeParse({ ...ok, correo: "a@x.pe" }).success).toBe(false);
  });

  it("MC-04: la respuesta sin envío no lleva nada más (no dice si es cliente)", () => {
    expect(respuestaVerificacion.parse({ enviado: false })).toEqual({ enviado: false });
    expect(respuestaVerificacion.safeParse({ enviado: false, motivo: "sin_ficha" }).success).toBe(
      false,
    );
    expect(respuestaVerificacion.parse({ enviado: true, correo: "a**@x.pe" })).toEqual({
      enviado: true,
      correo: "a**@x.pe",
    });
  });

  it("el código es de 6 dígitos", () => {
    expect(
      solicitudConfirmarVerificacion.safeParse({ cliente_web_id: cuenta, codigo: "048213" })
        .success,
    ).toBe(true);
    expect(
      solicitudConfirmarVerificacion.safeParse({ cliente_web_id: cuenta, codigo: "48213" })
        .success,
    ).toBe(false);
    expect(respuestaConfirmarVerificacion.parse({ vinculado: true })).toEqual({ vinculado: true });
    expect(respuestaDesvinculo.parse({ vinculado: false })).toEqual({ vinculado: false });
  });

  it("un código inválido dice el motivo", () => {
    expect(
      errorApi.parse({
        error: "codigo_invalido",
        mensaje: "El código no es correcto.",
        detalle: { motivo: "incorrecto" },
      }).error,
    ).toBe("codigo_invalido");
  });

  it("MC-13: una compra con sus líneas y una nota de crédito; rechaza un campo de costo", () => {
    const compra = {
      fecha: "2026-03-12T15:30:00.000Z",
      canal: "tienda",
      local: "Tienda 1",
      comprobante: { tipo: "boleta", numero: "B001-00000245" },
      total: "339.80",
      estado: "emitido",
      pedido: null,
      lineas: [
        {
          producto: "Zapatilla running",
          talla: "40",
          color: "Negro",
          cantidad: 1,
          precio_unitario: "289.90",
          descuento: "0.00",
          total: "289.90",
        },
      ],
      notas_credito: [
        {
          numero: "BC01-00000003",
          fecha: "2026-03-15T11:00:00.000Z",
          monto: "24.95",
          lineas: [
            { producto: "Medias", talla: "M", color: "Blanco", cantidad: 1, total: "24.95" },
          ],
        },
      ],
    };
    expect(respuestaComprasCliente.parse({ compras: [compra], siguiente: null }).compras).toHaveLength(
      1,
    );
    const conCosto = { ...compra, lineas: [{ ...compra.lineas[0], costo_unitario: "120.00" }] };
    expect(respuestaComprasCliente.safeParse({ compras: [conCosto], siguiente: null }).success).toBe(
      false,
    );
  });
});
