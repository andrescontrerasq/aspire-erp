import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { firmarCuerpo, verificarFirma } from "./firma";

// Sección 4.3 de docs/modulos/tienda.md: `Aspire-Firma: t=<segundos>,v1=<hex>` con
// v1 = HMAC-SHA256(secreto, t + "." + cuerpo crudo). La tienda rechaza si falta, si no
// coincide o si `t` difiere más de 5 minutos de su hora.

const SECRETO = "secreto-actual-de-prueba";
const ANTERIOR = "secreto-anterior-de-prueba";
const AHORA = 1_790_000_000; // segundos unix
const CUERPO = '{"id":"3f2b8c1e","tipo":"precio","datos":{"precio":"59.90"}}';

function firmar(secreto = SECRETO, cuerpo = CUERPO, t = AHORA) {
  return firmarCuerpo({ secreto, cuerpo, segundos: t });
}

function verificar(
  cabecera: string | null | undefined,
  over: Partial<{ cuerpo: string; secretos: string[]; ahora: number }> = {},
) {
  return verificarFirma({
    cabecera,
    cuerpo: over.cuerpo ?? CUERPO,
    secretos: over.secretos ?? [SECRETO],
    segundos: over.ahora ?? AHORA,
  });
}

describe("firmarCuerpo", () => {
  it("produce t=<segundos>,v1=<hex> con el HMAC-SHA256 de t + '.' + cuerpo", () => {
    const esperado = createHmac("sha256", SECRETO)
      .update(`${String(AHORA)}.${CUERPO}`)
      .digest("hex");
    expect(firmar()).toBe(`t=${String(AHORA)},v1=${esperado}`);
  });

  it("es determinista y cambia si cambia el secreto, el cuerpo o la hora", () => {
    const base = firmar();
    expect(firmar()).toBe(base);
    expect(firmar("otro-secreto-de-prueba")).not.toBe(base);
    expect(firmar(SECRETO, CUERPO + " ")).not.toBe(base);
    expect(firmar(SECRETO, CUERPO, AHORA + 1)).not.toBe(base);
  });

  it("no contiene el secreto", () => {
    expect(firmar()).not.toContain(SECRETO);
  });

  it("rechaza un secreto vacío o demasiado corto (nunca firma con '')", () => {
    expect(() => firmar("")).toThrow();
    expect(() => firmar("corto")).toThrow();
  });

  it("rechaza una hora que no es un entero de segundos", () => {
    expect(() => firmar(SECRETO, CUERPO, 1.5)).toThrow();
    expect(() => firmar(SECRETO, CUERPO, -1)).toThrow();
  });
});

describe("verificarFirma", () => {
  it("acepta una firma válida", () => {
    expect(verificar(firmar())).toEqual({ ok: true });
  });

  it("rechaza si falta la cabecera", () => {
    for (const cabecera of [undefined, null, ""]) {
      expect(verificar(cabecera)).toEqual({ ok: false, motivo: "falta" });
    }
  });

  it.each([
    ["sin v1", `t=${String(AHORA)}`],
    ["sin t", "v1=abcd"],
    ["t que no es número", "t=ayer,v1=abcd"],
    ["t decimal", `t=${String(AHORA)}.5,v1=abcd`],
    ["texto cualquiera", "firma-cualquiera"],
    ["v1 con caracteres que no son hexadecimales", `t=${String(AHORA)},v1=zzzz`],
  ])("rechaza una cabecera mal formada: %s", (_motivo, cabecera) => {
    expect(verificar(cabecera)).toEqual({ ok: false, motivo: "formato" });
  });

  it("rechaza si el cuerpo cambió en un solo byte", () => {
    const cabecera = firmar();
    expect(verificar(cabecera, { cuerpo: CUERPO.replace("59.90", "59.91") })).toEqual({
      ok: false,
      motivo: "no_coincide",
    });
    expect(verificar(cabecera, { cuerpo: CUERPO + "\n" })).toEqual({
      ok: false,
      motivo: "no_coincide",
    });
  });

  it("rechaza si cambiaron la hora de la cabecera pero no la firma", () => {
    const [, v1] = firmar().split(",");
    expect(verificar(`t=${String(AHORA + 1)},${v1 ?? ""}`)).toEqual({
      ok: false,
      motivo: "no_coincide",
    });
  });

  it("rechaza una firma de otro largo sin lanzar error", () => {
    expect(verificar(`t=${String(AHORA)},v1=abcd`)).toEqual({ ok: false, motivo: "no_coincide" });
    const larga = `${firmar()}00`;
    expect(verificar(larga)).toEqual({ ok: false, motivo: "no_coincide" });
  });

  it("rechaza una firma hecha con otro secreto", () => {
    expect(verificar(firmar("secreto-de-un-atacante"))).toEqual({
      ok: false,
      motivo: "no_coincide",
    });
  });

  describe("ventana de 5 minutos (se mide contra la hora de la tienda)", () => {
    it("acepta a 4 min 59 s de diferencia, pasada o futura", () => {
      expect(verificar(firmar(SECRETO, CUERPO, AHORA - 299))).toEqual({ ok: true });
      expect(verificar(firmar(SECRETO, CUERPO, AHORA + 299))).toEqual({ ok: true });
    });

    it("acepta justo a 5 minutos (rechaza solo lo que difiere MÁS de 5)", () => {
      expect(verificar(firmar(SECRETO, CUERPO, AHORA - 300))).toEqual({ ok: true });
    });

    it("rechaza a 5 min 1 s de diferencia, pasada o futura", () => {
      expect(verificar(firmar(SECRETO, CUERPO, AHORA - 301))).toEqual({
        ok: false,
        motivo: "fuera_de_ventana",
      });
      expect(verificar(firmar(SECRETO, CUERPO, AHORA + 301))).toEqual({
        ok: false,
        motivo: "fuera_de_ventana",
      });
    });

    it("un mensaje capturado y reenviado una hora después se rechaza", () => {
      expect(verificar(firmar(), { ahora: AHORA + 3600 })).toEqual({
        ok: false,
        motivo: "fuera_de_ventana",
      });
    });
  });

  describe("rotación de secretos (sección 4.3)", () => {
    it("acepta lo firmado con el secreto anterior mientras sigue en la lista", () => {
      const cabecera = firmar(ANTERIOR);
      expect(verificar(cabecera, { secretos: [SECRETO, ANTERIOR] })).toEqual({ ok: true });
    });

    it("acepta lo firmado con el actual cuando hay dos secretos", () => {
      expect(verificar(firmar(), { secretos: [SECRETO, ANTERIOR] })).toEqual({ ok: true });
    });

    it("rechaza el secreto anterior cuando ya se retiró", () => {
      expect(verificar(firmar(ANTERIOR), { secretos: [SECRETO] })).toEqual({
        ok: false,
        motivo: "no_coincide",
      });
    });

    it("sin ningún secreto configurado no acepta nada", () => {
      expect(verificar(firmar(), { secretos: [] })).toEqual({ ok: false, motivo: "no_coincide" });
    });

    it("un secreto vacío en la lista no deja pasar una firma hecha con ''", () => {
      const conVacio = createHmac("sha256", "")
        .update(`${String(AHORA)}.${CUERPO}`)
        .digest("hex");
      expect(verificar(`t=${String(AHORA)},v1=${conVacio}`, { secretos: ["", SECRETO] })).toEqual({
        ok: false,
        motivo: "no_coincide",
      });
    });
  });
});
