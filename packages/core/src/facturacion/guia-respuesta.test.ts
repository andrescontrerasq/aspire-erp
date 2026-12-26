import { describe, expect, it } from "vitest";
import { accionDelWorker } from "./cola";
import { respuestaAceptada, respuestaGuia } from "./guia-de-prueba";
import {
  CONSULTAS_GUIA_MAXIMAS,
  esperaConsultaGuia,
  guiaFueraDePlazo,
  pudoLlegar,
  resolverConsultaGuia,
  resolverEmisionGuia,
  type ResultadoGuia,
} from "./guia-respuesta";

// docs/modulos/facturacion.md, 13.8 y 13.14 (GR-23 a GR-34, GR-47).

const ok = (respuesta: ReturnType<typeof respuestaGuia>): ResultadoGuia => ({
  ok: true,
  respuesta,
});
const nubefact = (codigo: number, detalle?: string): ResultadoGuia => ({
  ok: false,
  fallo:
    detalle === undefined ? { tipo: "nubefact", codigo } : { tipo: "nubefact", codigo, detalle },
  mensaje: "",
});
const timeout: ResultadoGuia = { ok: false, fallo: { tipo: "timeout" }, mensaje: "" };

const numero = { serie: "T001", correlativo: 1 };
const emision = { ...numero, intento: 1, algunIntentoPudoLlegar: false, consultasHechas: 0 };
const consulta = { ...numero, estado: "enviado", consultasHechas: 1, emisionesHechas: 1 } as const;

describe("resolverEmisionGuia", () => {
  it("GR-23: no aceptada y sin código es enviado, y se consulta en 5 s", () => {
    expect(resolverEmisionGuia(emision, ok(respuestaGuia()))).toMatchObject({
      estado: "enviado",
      siguiente: { tipo: "consultar", esperaMs: 5_000 },
    });
  });

  it("GR-28: timeout, luego 23 y la consulta aceptada: aceptado con el mismo número", () => {
    const primero = resolverEmisionGuia(emision, timeout);
    expect(primero).toMatchObject({
      estado: "pendiente",
      siguiente: { tipo: "reintentar", esperaMs: 30_000 },
    });
    expect(pudoLlegar(timeout)).toBe(true);

    const segundo = resolverEmisionGuia(
      { ...emision, intento: 2, algunIntentoPudoLlegar: true },
      nubefact(23),
    );
    expect(segundo).toMatchObject({
      estado: "pendiente",
      siguiente: { tipo: "consultar", esperaMs: 0 },
    });

    expect(
      resolverConsultaGuia({ ...consulta, estado: "pendiente" }, ok(respuestaAceptada())),
    ).toMatchObject({ estado: "aceptado", siguiente: { tipo: "nada" } });
  });

  it("GR-29: 23 en el primer intento: el número ya se usó con otra guía", () => {
    expect(resolverEmisionGuia(emision, nubefact(23))).toMatchObject({
      estado: "pendiente",
      siguiente: { tipo: "detenido", motivo: "correlativo_usado" },
    });
  });

  it("GR-31: 21 por un dato: detenida y la cola sigue", () => {
    const r = resolverEmisionGuia(emision, nubefact(21, "La serie no está registrada"));
    expect(r).toMatchObject({
      estado: "pendiente",
      siguiente: { tipo: "detenido", motivo: "corregir" },
    });
    expect(accionDelWorker(r.siguiente).tipo).toBe("alertar");
  });

  it("GR-32: 21 por el estado del emisor o rechazo 2010 pausan la cola común", () => {
    const por21 = resolverEmisionGuia(
      emision,
      nubefact(21, "Su estado y condición en la SUNAT son 'BAJA DE OFICIO'"),
    );
    const por2010 = resolverConsultaGuia(
      consulta,
      ok(respuestaGuia({ sunat_responsecode: "2010" })),
    );
    expect(por21.estado).toBe("pendiente");
    expect(por2010.estado).toBe("rechazado");
    for (const r of [por21, por2010]) {
      expect(accionDelWorker(r.siguiente)).toEqual({ tipo: "pausar", motivo: "pausar_cola" });
    }
  });

  it("22: fuera de plazo", () => {
    expect(resolverEmisionGuia(emision, nubefact(22)).siguiente).toEqual({
      tipo: "detenido",
      motivo: "fuera_de_plazo",
    });
  });

  it("reintenta con el ritmo de los comprobantes y se detiene en el intento 20", () => {
    expect(resolverEmisionGuia({ ...emision, intento: 2 }, nubefact(40)).siguiente).toEqual({
      tipo: "reintentar",
      esperaMs: 60_000,
    });
    expect(resolverEmisionGuia({ ...emision, intento: 20 }, timeout).siguiente).toEqual({
      tipo: "detenido",
      motivo: "intentos_agotados",
    });
  });

  it("GR-34: la respuesta de otra serie o número no cambia el estado", () => {
    for (const otra of [{ serie: "T002" }, { numero: 2 }, { tipo_de_comprobante: 8 }]) {
      const emitida = resolverEmisionGuia(emision, ok(respuestaAceptada(otra)));
      expect(emitida).toMatchObject({
        estado: "pendiente",
        datos: null,
        fallo: { tipo: "respuesta_invalida" },
        siguiente: { tipo: "reintentar" },
      });
      const consultada = resolverConsultaGuia(consulta, ok(respuestaAceptada(otra)));
      expect(consultada).toMatchObject({
        estado: "enviado",
        datos: null,
        fallo: { tipo: "respuesta_invalida" },
        siguiente: { tipo: "consultar" },
      });
    }
  });
});

describe("resolverConsultaGuia", () => {
  it("GR-24: aceptada, con QR y enlaces", () => {
    expect(resolverConsultaGuia(consulta, ok(respuestaAceptada()))).toEqual({
      estado: "aceptado",
      siguiente: { tipo: "nada" },
      datos: {
        codigoRespuesta: "0",
        descripcionRespuesta: null,
        cadenaQr: "https://sunat.test/descargaqr?hashqr=abc",
        enlaces: {
          pdf: "https://nubefact.test/guia/abc.pdf",
          xml: "https://nubefact.test/guia/abc.xml",
          cdr: "https://nubefact.test/guia/abc.cdr",
        },
      },
      fallo: null,
      dosGuias: false,
    });
  });

  it("GR-25: con nota o código desde 4000 es observado y se ve la observación", () => {
    const conNota = resolverConsultaGuia(
      consulta,
      ok(respuestaAceptada({ sunat_note: "4252 - Dirección con formato distinto" })),
    );
    expect(conNota.estado).toBe("observado");
    expect(conNota.datos?.descripcionRespuesta).toContain("4252 - Dirección");
    expect(
      resolverConsultaGuia(consulta, ok(respuestaAceptada({ sunat_responsecode: "4000" }))).estado,
    ).toBe("observado");
  });

  it("GR-26: no aceptada con código 2000 a 3999 es rechazado, sin pausar", () => {
    for (const codigo of ["2000", "3999"]) {
      expect(
        resolverConsultaGuia(consulta, ok(respuestaGuia({ sunat_responsecode: codigo }))),
      ).toMatchObject({ estado: "rechazado", siguiente: { tipo: "nada" } });
    }
  });

  it("1033 (registrada antes con otros datos) se detiene, venga como código o en el texto", () => {
    for (const cambios of [
      { sunat_responsecode: "1033" },
      {
        sunat_soap_error: "1033 - El comprobante fue registrado previamente con otros datos",
      },
      { aceptada_por_sunat: true, sunat_responsecode: "1033" },
    ]) {
      expect(resolverConsultaGuia(consulta, ok(respuestaGuia(cambios)))).toMatchObject({
        estado: "enviado",
        siguiente: { tipo: "detenido", motivo: "correlativo_usado" },
      });
    }
  });

  it("GR-30: 24 al consultar: se emite de nuevo ya, con el mismo número", () => {
    expect(resolverConsultaGuia(consulta, nubefact(24))).toMatchObject({
      estado: "pendiente",
      siguiente: { tipo: "reintentar", esperaMs: 0 },
    });
  });

  it("GR-30: si vuelve a emitirse muchas veces, se detiene", () => {
    expect(
      resolverConsultaGuia({ ...consulta, emisionesHechas: 20 }, nubefact(24)).siguiente,
    ).toEqual({ tipo: "detenido", motivo: "intentos_agotados" });
  });

  it("GR-33: 60 consultas sin respuesta se detienen; una consulta manual después funciona", () => {
    const con = (consultasHechas: number, r: ResultadoGuia) =>
      resolverConsultaGuia({ ...consulta, consultasHechas }, r);
    expect(con(59, ok(respuestaGuia())).siguiente).toEqual({ tipo: "consultar", esperaMs: 60_000 });
    expect(con(60, ok(respuestaGuia())).siguiente).toEqual({
      tipo: "detenido",
      motivo: "intentos_agotados",
    });
    expect(con(60, timeout).siguiente).toEqual({ tipo: "detenido", motivo: "intentos_agotados" });
    expect(con(61, ok(respuestaAceptada())).estado).toBe("aceptado");
  });

  it("GR-47: la sustituida que resulta aceptada sigue sustituida y avisa", () => {
    expect(
      resolverConsultaGuia({ ...consulta, estado: "sustituida" }, ok(respuestaAceptada())),
    ).toMatchObject({ estado: "sustituida", siguiente: { tipo: "nada" }, dosGuias: true });
  });

  it("la sustituida se sigue consultando, pero no se vuelve a emitir", () => {
    const sustituida = { ...consulta, estado: "sustituida" } as const;
    expect(resolverConsultaGuia(sustituida, ok(respuestaGuia()))).toMatchObject({
      estado: "sustituida",
      siguiente: { tipo: "consultar" },
      dosGuias: false,
    });
    expect(resolverConsultaGuia(sustituida, nubefact(24))).toMatchObject({
      estado: "sustituida",
      siguiente: { tipo: "nada" },
    });
  });

  it.each(["aceptado", "observado", "rechazado", "descartada", "de_baja"] as const)(
    "un estado final (%s) no cambia con una consulta tardía",
    (estado) => {
      for (const r of [
        ok(respuestaGuia()),
        ok(respuestaGuia({ sunat_responsecode: "2000" })),
        nubefact(24),
        nubefact(21),
        timeout,
      ]) {
        expect(resolverConsultaGuia({ ...consulta, estado }, r)).toMatchObject({
          estado,
          siguiente: { tipo: "nada" },
        });
      }
    },
  );
});

describe("ritmo y plazo", () => {
  it("consulta a los 5, 10, 20 y 40 s y luego cada 60 s, 60 veces (casi 1 hora)", () => {
    const esperas = Array.from({ length: CONSULTAS_GUIA_MAXIMAS }, (_, i) => esperaConsultaGuia(i));
    let acumulado = 0;
    const momentos = esperas.map((e) => (acumulado += (e ?? 0) / 1000));
    expect(momentos.slice(0, 6)).toEqual([5, 10, 20, 40, 100, 160]);
    expect(momentos.at(-1)).toBe(3400);
    expect(esperaConsultaGuia(CONSULTAS_GUIA_MAXIMAS)).toBeNull();
  });

  it("fuera de plazo: pasó más de 1 día desde la emisión", () => {
    expect(guiaFueraDePlazo("2027-01-15", "2027-01-15")).toBe(false);
    expect(guiaFueraDePlazo("2027-01-15", "2027-01-16")).toBe(false);
    expect(guiaFueraDePlazo("2027-01-15", "2027-01-17")).toBe(true);
  });

  it("qué intentos pudieron llegar a Nubefact", () => {
    expect(pudoLlegar(ok(respuestaGuia()))).toBe(true);
    expect(pudoLlegar(nubefact(40))).toBe(true);
    expect(pudoLlegar({ ok: false, fallo: { tipo: "http", estado: 502 }, mensaje: "" })).toBe(true);
    for (const r of [nubefact(20), nubefact(21), nubefact(22), nubefact(23), nubefact(10)]) {
      expect(pudoLlegar(r)).toBe(false);
    }
    expect(pudoLlegar({ ok: false, fallo: { tipo: "http", estado: 429 }, mensaje: "" })).toBe(
      false,
    );
  });
});
