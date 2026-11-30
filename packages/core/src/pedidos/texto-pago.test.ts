import { describe, expect, it } from "vitest";
import { textoMensajePago } from ".";

// docs/modulos/pedidos-mensaje.md, sección 2: el texto de pago listo para pegar en el chat
// (monto, plazo, número de Yape o Plin). Puro: la hora y los números se reciben.
const codigo = (c: string): unknown => expect.objectContaining({ codigo: c });
// 2026-11-28 15:00 UTC = 10:00 en Lima.
const VENCE = new Date("2026-11-28T18:00:00.000Z");

describe("textoMensajePago", () => {
  it("lleva el monto, el plazo en hora de Lima y los números de la empresa", () => {
    const texto = textoMensajePago({
      numero: "PM-000012",
      total: "179.70",
      venceEn: VENCE,
      yape: "987654321",
      plin: "912345678",
      entrega: "despacho",
    });
    expect(texto).toContain("S/ 179.70");
    expect(texto).toContain("PM-000012");
    expect(texto).toContain("987654321");
    expect(texto).toContain("912345678");
    expect(texto).toMatch(/1:00 p\. ?m\./i); // 18:00 UTC = 13:00 en Lima
  });

  it("si solo hay Yape, no menciona Plin", () => {
    const texto = textoMensajePago({
      numero: "PM-000001",
      total: "50.00",
      venceEn: VENCE,
      yape: "987654321",
      plin: null,
      entrega: "despacho",
    });
    expect(texto).toContain("987654321");
    expect(texto).not.toMatch(/plin/i);
  });

  it("sin ningún número de pago en Empresa se rechaza", () => {
    expect(() =>
      textoMensajePago({
        numero: "PM-000001",
        total: "50.00",
        venceEn: VENCE,
        yape: null,
        plin: null,
        entrega: "despacho",
      }),
    ).toThrow(codigo("SIN_CUENTA_DE_PAGO"));
  });

  it("un recojo avisa que se entrega cuando la tienda atiende", () => {
    const texto = textoMensajePago({
      numero: "PM-000002",
      total: "50.00",
      venceEn: VENCE,
      yape: "987654321",
      plin: null,
      entrega: "recojo",
    });
    expect(texto).toMatch(/recoj/i);
  });
});
