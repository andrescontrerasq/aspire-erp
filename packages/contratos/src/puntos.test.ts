// Puntos en la web (docs/modulos/puntos.md, sección 10): forma de las solicitudes y respuestas.
import { describe, expect, it } from "vitest";
import {
  errorApi,
  respuestaConfirmarCanjePuntos,
  respuestaPuntosCliente,
  solicitudCanjePuntos,
  solicitudConfirmarCanjePuntos,
  solicitudInscripcionPuntos,
} from ".";

const cuenta = "0193b6f0-0000-7000-8000-000000000001";

describe("puntos en el contrato", () => {
  it("el saldo no lleva movimientos ni otras compras (estricto)", () => {
    const saldo = {
      inscrito: "si",
      disponible: 300,
      por_liberar: 95,
      valor_disponible: "6.00",
      minimo: 100,
      multiplo: 5,
      valor_punto: "0.02",
      tope_porcentaje: 30,
      terminos: { version: "borrador-2026-12-15", parrafos: ["Ganas 1 punto por sol."] },
    };
    expect(respuestaPuntosCliente.parse(saldo)).toEqual(saldo);
    expect(respuestaPuntosCliente.safeParse({ ...saldo, movimientos: [] }).success).toBe(false);
    expect(respuestaPuntosCliente.safeParse({ ...saldo, disponible: -5 }).success).toBe(false);
  });

  it("el canje pide puntos enteros positivos y la cuenta web; nunca un monto", () => {
    expect(solicitudCanjePuntos.safeParse({ cliente_web_id: cuenta, puntos: 250 }).success).toBe(
      true,
    );
    for (const malo of [
      { cliente_web_id: cuenta, puntos: 0 },
      { cliente_web_id: cuenta, puntos: 12.5 },
      { cliente_web_id: cuenta, puntos: 250, monto: "5.00" },
      { puntos: 250 },
    ]) {
      expect(solicitudCanjePuntos.safeParse(malo).success, JSON.stringify(malo)).toBe(false);
    }
    expect(
      solicitudConfirmarCanjePuntos.safeParse({ cliente_web_id: cuenta, codigo: "12345" }).success,
    ).toBe(false);
    expect(
      respuestaConfirmarCanjePuntos.parse({ puntos: 250, monto: "5.00", total_a_pagar: "105.00" }),
    ).toEqual({ puntos: 250, monto: "5.00", total_a_pagar: "105.00" });
  });

  it("la inscripción manda la versión de los términos", () => {
    expect(
      solicitudInscripcionPuntos.safeParse({ acepta_terminos: true, terminos_version: "v1" })
        .success,
    ).toBe(true);
    expect(solicitudInscripcionPuntos.safeParse({ acepta_terminos: true }).success).toBe(false);
  });

  it("los errores de puntos van con su código y sin detalle", () => {
    expect(errorApi.parse({ error: "puntos_tope", mensaje: "Pasa el tope." })).toEqual({
      error: "puntos_tope",
      mensaje: "Pasa el tope.",
    });
    expect(errorApi.safeParse({ error: "puntos_otro", mensaje: "x" }).success).toBe(false);
  });
});
