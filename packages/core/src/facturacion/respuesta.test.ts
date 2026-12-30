import { describe, expect, it } from "vitest";
import {
  ESPERA_MAXIMA_MS,
  INTENTOS_MAXIMOS,
  armarAnulacion,
  clasificarErrorNubefact,
  esMismoDocumento,
  esperaConsulta,
  esperaReintento,
  rechazoPorLaCuenta,
  interpretarRespuestaBaja,
  interpretarRespuestaEmision,
  type RespuestaNubefact,
  bajaYaRegistrada,
} from ".";

// docs/modulos/facturacion.md, secciones 4.7, 6 y la revisión del 2026-11-27.

function respuesta(cambios: Partial<RespuestaNubefact> = {}): RespuestaNubefact {
  return {
    aceptada_por_sunat: true,
    sunat_description: "La Boleta numero B001-15, ha sido aceptada",
    sunat_note: null,
    sunat_responsecode: "0",
    sunat_soap_error: "",
    enlace: "https://www.nubefact.com/cpe/abc",
    enlace_del_pdf: "https://www.nubefact.com/cpe/abc.pdf",
    enlace_del_xml: "https://www.nubefact.com/cpe/abc.xml",
    enlace_del_cdr: "https://www.nubefact.com/cpe/abc.cdr",
    cadena_para_codigo_qr:
      "20600695771 | 03 | B001 | 000015 | 9.14 | 59.90 | 27-11-2026 | 0 | 00000000 | xMLF= |",
    codigo_hash: "xMLFMnbgp1/bHEy572RKRTE9hPY=",
    ...cambios,
  };
}

describe("interpretarRespuestaEmision (regla 4.7)", () => {
  it("aceptada sin nota: aceptado, con hash, QR y enlaces", () => {
    expect(interpretarRespuestaEmision(respuesta())).toEqual({
      estado: "aceptado",
      codigoRespuesta: "0",
      descripcionRespuesta: "La Boleta numero B001-15, ha sido aceptada",
      hash: "xMLFMnbgp1/bHEy572RKRTE9hPY=",
      cadenaQr:
        "20600695771 | 03 | B001 | 000015 | 9.14 | 59.90 | 27-11-2026 | 0 | 00000000 | xMLF= |",
      enlaces: {
        pdf: "https://www.nubefact.com/cpe/abc.pdf",
        xml: "https://www.nubefact.com/cpe/abc.xml",
        cdr: "https://www.nubefact.com/cpe/abc.cdr",
      },
    });
  });

  it("aceptada con nota vacía: sigue siendo aceptado", () => {
    expect(interpretarRespuestaEmision(respuesta({ sunat_note: "" })).estado).toBe("aceptado");
  });

  it("aceptada con nota: observado, y la nota queda en la descripción", () => {
    const r = interpretarRespuestaEmision(
      respuesta({
        sunat_note: "4252 - La dirección no cumple el formato",
        sunat_responsecode: "4252",
      }),
    );
    expect(r.estado).toBe("observado");
    expect(r.descripcionRespuesta).toContain("4252 - La dirección no cumple el formato");
  });

  it("aceptada con código de observación (4000 o más) aunque la nota venga vacía: observado", () => {
    expect(
      interpretarRespuestaEmision(respuesta({ sunat_responsecode: "4000", sunat_note: null }))
        .estado,
    ).toBe("observado");
  });

  it("no aceptada con código de rechazo 2000–3999: rechazado", () => {
    for (const codigo of ["2000", "2017", "3999"]) {
      const r = interpretarRespuestaEmision(
        respuesta({
          aceptada_por_sunat: false,
          sunat_responsecode: codigo,
          sunat_description: "El número de RUC del receptor no existe",
        }),
      );
      expect(r.estado, codigo).toBe("rechazado");
      expect(r.codigoRespuesta).toBe(codigo);
    }
  });

  it("no aceptada sin código (boleta que espera el resumen diario): enviado", () => {
    const r = interpretarRespuestaEmision(
      respuesta({ aceptada_por_sunat: false, sunat_responsecode: null, sunat_description: null }),
    );
    expect(r.estado).toBe("enviado");
    // Nubefact ya generó el documento: el hash y el QR sirven para el ticket.
    expect(r.hash).toBe("xMLFMnbgp1/bHEy572RKRTE9hPY=");
  });

  it("no aceptada con excepción de SUNAT 0100–1999: enviado (se reconsulta, no se rechaza)", () => {
    for (const codigo of ["0100", "0109", "1999"]) {
      expect(
        interpretarRespuestaEmision(
          respuesta({ aceptada_por_sunat: false, sunat_responsecode: codigo }),
        ).estado,
        codigo,
      ).toBe("enviado");
    }
  });

  it("no aceptada con error SOAP y sin código: enviado, con el error en la descripción", () => {
    const r = interpretarRespuestaEmision(
      respuesta({
        aceptada_por_sunat: false,
        sunat_responsecode: null,
        sunat_soap_error: "Servicio de SUNAT no disponible",
      }),
    );
    expect(r.estado).toBe("enviado");
    expect(r.descripcionRespuesta).toContain("Servicio de SUNAT no disponible");
  });

  it("enlaces vacíos se guardan como null, no como texto vacío", () => {
    const r = interpretarRespuestaEmision(
      respuesta({ enlace_del_pdf: "", enlace_del_xml: "", enlace_del_cdr: "" }),
    );
    expect(r.enlaces).toEqual({ pdf: null, xml: null, cdr: null });
  });
});

describe("clasificarErrorNubefact (sección 6)", () => {
  it("red, timeout, HTTP 500 o código 40: reintentar", () => {
    expect(clasificarErrorNubefact({ tipo: "red" })).toBe("reintentar");
    expect(clasificarErrorNubefact({ tipo: "timeout" })).toBe("reintentar");
    expect(clasificarErrorNubefact({ tipo: "http", estado: 500 })).toBe("reintentar");
    expect(clasificarErrorNubefact({ tipo: "http", estado: 503 })).toBe("reintentar");
    expect(clasificarErrorNubefact({ tipo: "nubefact", codigo: 40 })).toBe("reintentar");
  });

  it("23 ya existe: consultar (no es error)", () => {
    expect(clasificarErrorNubefact({ tipo: "nubefact", codigo: 23 })).toBe("consultar");
  });

  it("24 no existe (al consultar): emitir de nuevo", () => {
    expect(clasificarErrorNubefact({ tipo: "nubefact", codigo: 24 })).toBe("emitir");
  });

  it("20 formato y 21 operación con mensaje: corregir (no se reintenta solo)", () => {
    expect(clasificarErrorNubefact({ tipo: "nubefact", codigo: 20 })).toBe("corregir");
    expect(clasificarErrorNubefact({ tipo: "nubefact", codigo: 21 })).toBe("corregir");
  });

  describe("21 por el estado del emisor: pausar la cola (revisión 2026-12-22, casos 1 a 6)", () => {
    const fallo = (codigo: number, detalle?: string) =>
      ({ tipo: "nubefact", codigo, ...(detalle === undefined ? {} : { detalle }) }) as const;

    it("1: «BAJA DE OFICIO» (el mensaje real del 2026-11-27) pausa la cola", () => {
      expect(
        clasificarErrorNubefact(
          fallo(21, "Su estado y condición en la SUNAT son 'BAJA DE OFICIO'"),
        ),
      ).toBe("pausar_cola");
    });

    it("2: «SUSPENSIÓN TEMPORAL» pausa la cola", () => {
      expect(
        clasificarErrorNubefact(
          fallo(21, "Su estado y condición en la SUNAT son 'SUSPENSIÓN TEMPORAL'"),
        ),
      ).toBe("pausar_cola");
    });

    it("3: sin tildes y en minúsculas también pausa la cola", () => {
      expect(
        clasificarErrorNubefact(
          fallo(21, "su estado y condicion en la sunat son 'baja de oficio'"),
        ),
      ).toBe("pausar_cola");
    });

    it("4: un 21 sobre el cliente se corrige", () => {
      expect(clasificarErrorNubefact(fallo(21, "El RUC del cliente no está activo"))).toBe(
        "corregir",
      );
    });

    it("5: un 21 sin mensaje se corrige, como antes", () => {
      expect(clasificarErrorNubefact(fallo(21))).toBe("corregir");
    });

    it("6: un 20 con ese mensaje se corrige (solo el 21 pausa)", () => {
      expect(
        clasificarErrorNubefact(
          fallo(20, "Su estado y condición en la SUNAT son 'BAJA DE OFICIO'"),
        ),
      ).toBe("corregir");
    });
  });

  it("22 fuera de plazo: fuera_de_plazo (decide admin con el contador)", () => {
    expect(clasificarErrorNubefact({ tipo: "nubefact", codigo: 22 })).toBe("fuera_de_plazo");
  });

  it("10 token, 11 ruta, 12 content-type, 50 y 51 cuenta: pausar la cola", () => {
    for (const codigo of [10, 11, 12, 50, 51]) {
      expect(clasificarErrorNubefact({ tipo: "nubefact", codigo }), String(codigo)).toBe(
        "pausar_cola",
      );
    }
  });

  it("HTTP 401 o 403 sin código: pausar la cola (credenciales)", () => {
    expect(clasificarErrorNubefact({ tipo: "http", estado: 401 })).toBe("pausar_cola");
    expect(clasificarErrorNubefact({ tipo: "http", estado: 403 })).toBe("pausar_cola");
  });

  it("código desconocido: reintentar (respuesta sin definir sigue pendiente)", () => {
    expect(clasificarErrorNubefact({ tipo: "nubefact", codigo: 99 })).toBe("reintentar");
  });
});

describe("rechazoPorLaCuenta: un rechazo de SUNAT por el emisor pausa la cola (revisión 2026-12-23)", () => {
  it("1: rechazado con 2010 (el contribuyente no está activo): pausa", () => {
    expect(rechazoPorLaCuenta("rechazado", "2010")).toBe(true);
  });

  it("2: rechazado con 2011 (el contribuyente no está habido): pausa", () => {
    expect(rechazoPorLaCuenta("rechazado", "2011")).toBe(true);
  });

  it("3: rechazado por un dato del documento (2017, RUC del cliente): no pausa", () => {
    expect(rechazoPorLaCuenta("rechazado", "2017")).toBe(false);
  });

  it("4: aceptado u observado: no pausa", () => {
    expect(rechazoPorLaCuenta("aceptado", "0")).toBe(false);
    expect(rechazoPorLaCuenta("observado", "4252")).toBe(false);
    // Una respuesta contradictoria (aceptada con 2010) queda «enviado» y se vuelve a consultar.
    expect(rechazoPorLaCuenta("enviado", "2010")).toBe(false);
  });
});

describe("esperaReintento (revisión 2026-11-27)", () => {
  it("empieza en 30 s y se duplica", () => {
    expect(esperaReintento(1)).toBe(30_000);
    expect(esperaReintento(2)).toBe(60_000);
    expect(esperaReintento(3)).toBe(120_000);
    expect(esperaReintento(6)).toBe(960_000);
  });

  it("no pasa de 30 minutos", () => {
    expect(ESPERA_MAXIMA_MS).toBe(1_800_000);
    expect(esperaReintento(7)).toBe(1_800_000);
    expect(esperaReintento(19)).toBe(1_800_000);
  });

  it("después del intento 20 ya no se reintenta (null): queda pendiente con alerta", () => {
    expect(INTENTOS_MAXIMOS).toBe(20);
    expect(esperaReintento(20)).toBe(1_800_000);
    expect(esperaReintento(21)).toBeNull();
  });

  it("intento menor que 1 o no entero: error de programación", () => {
    expect(() => esperaReintento(0)).toThrow(
      expect.objectContaining({ codigo: "INTENTO_INVALIDO" }),
    );
    expect(() => esperaReintento(1.5)).toThrow(
      expect.objectContaining({ codigo: "INTENTO_INVALIDO" }),
    );
  });
});

describe("esMismoDocumento: el error 23 (revisión 2026-11-27)", () => {
  const nuestro = {
    tipoDocumento: "03",
    serie: "B001",
    correlativo: 15,
    igv: "9.14",
    total: "59.90",
    fechaEmision: "2026-11-27",
    cliente: { tipoDocumento: "1", numeroDocumento: "45678912" },
  } as const;
  const QR =
    "20600695771 | 03 | B001 | 000015 | 9.14 | 59.90 | 27-11-2026 | 1 | 45678912 | xMLF= |";

  it("todo coincide (con espacios y ceros a la izquierda en el número): es el mismo", () => {
    expect(esMismoDocumento(QR, nuestro)).toBe(true);
  });

  it("acepta la fecha en formato AAAA-MM-DD y la cadena sin espacios", () => {
    expect(
      esMismoDocumento("20600695771|03|B001|15|9.14|59.90|2026-11-27|1|45678912|xMLF=|", nuestro),
    ).toBe(true);
  });

  it("montos con o sin ceros finales cuentan igual (59.9 = 59.90)", () => {
    expect(esMismoDocumento(QR.replace("59.90", "59.9"), nuestro)).toBe(true);
  });

  it("otro total (documento viejo de la demo con el mismo número): no es el mismo", () => {
    expect(esMismoDocumento(QR.replace("59.90", "119.70"), nuestro)).toBe(false);
  });

  it("otro IGV, otra fecha, otra serie, otro número u otro tipo: no es el mismo", () => {
    expect(esMismoDocumento(QR.replace("9.14", "9.15"), nuestro)).toBe(false);
    expect(esMismoDocumento(QR.replace("27-11-2026", "26-11-2026"), nuestro)).toBe(false);
    expect(esMismoDocumento(QR.replace("B001", "B002"), nuestro)).toBe(false);
    expect(esMismoDocumento(QR.replace("000015", "000016"), nuestro)).toBe(false);
    expect(esMismoDocumento(QR.replace("| 03 |", "| 01 |"), nuestro)).toBe(false);
  });

  it("otro documento del cliente: no es el mismo", () => {
    expect(esMismoDocumento(QR.replace("45678912", "45678913"), nuestro)).toBe(false);
  });

  it("VARIOS: no compara el número del cliente (Nubefact puede escribir - o 00000000)", () => {
    const varios = {
      ...nuestro,
      cliente: { tipoDocumento: "0", numeroDocumento: "00000000" },
    } as const;
    expect(
      esMismoDocumento(
        "20600695771 | 03 | B001 | 000015 | 9.14 | 59.90 | 27-11-2026 | - | - | xMLF= |",
        varios,
      ),
    ).toBe(true);
  });

  it("cadena nula, vacía o con menos campos: no se puede confirmar, no es el mismo", () => {
    expect(esMismoDocumento(null, nuestro)).toBe(false);
    expect(esMismoDocumento("", nuestro)).toBe(false);
    expect(esMismoDocumento("20600695771 | 03 | B001", nuestro)).toBe(false);
  });

  it("monto ilegible en la cadena: no es el mismo (no lanza)", () => {
    expect(esMismoDocumento(QR.replace("59.90", "59,90"), nuestro)).toBe(false);
  });
});

describe("armarAnulacion (comunicación de baja)", () => {
  const boleta = { tipoDocumento: "03", serie: "B001", correlativo: 15 } as const;

  it("arma la operación con el tipo de Nubefact y el motivo limpio", () => {
    expect(armarAnulacion(boleta, "  Venta anulada el mismo día  ")).toEqual({
      operacion: "generar_anulacion",
      tipo_de_comprobante: 2,
      serie: "B001",
      numero: 15,
      motivo: "Venta anulada el mismo día",
      codigo_unico: "",
    });
  });

  it("motivo de 100 caracteres: se acepta; de 101: MOTIVO_BAJA_INVALIDO", () => {
    expect(armarAnulacion(boleta, "x".repeat(100)).motivo).toHaveLength(100);
    expect(() => armarAnulacion(boleta, "x".repeat(101))).toThrow(
      expect.objectContaining({ codigo: "MOTIVO_BAJA_INVALIDO" }),
    );
  });

  it("motivo vacío: MOTIVO_BAJA_INVALIDO", () => {
    expect(() => armarAnulacion(boleta, "   ")).toThrow(
      expect.objectContaining({ codigo: "MOTIVO_BAJA_INVALIDO" }),
    );
  });

  it("factura y nota de crédito: tipos 1 y 3", () => {
    expect(
      armarAnulacion({ tipoDocumento: "01", serie: "F001", correlativo: 8 }, "Error")
        .tipo_de_comprobante,
    ).toBe(1);
    expect(
      armarAnulacion({ tipoDocumento: "07", serie: "B001", correlativo: 3 }, "Error")
        .tipo_de_comprobante,
    ).toBe(3);
  });
});

describe("interpretarRespuestaBaja", () => {
  const base = {
    sunat_ticket_numero: "1494358661332",
    aceptada_por_sunat: false,
    sunat_description: null,
    sunat_note: null,
    sunat_responsecode: null,
    sunat_soap_error: "",
  };

  it("con ticket y sin respuesta de SUNAT: en_proceso, guarda el ticket", () => {
    expect(interpretarRespuestaBaja(base)).toEqual({
      resultado: "en_proceso",
      ticket: "1494358661332",
      codigoRespuesta: null,
      descripcionRespuesta: null,
    });
  });

  it("aceptada: aceptada (el comprobante pasa a de_baja)", () => {
    expect(
      interpretarRespuestaBaja({
        ...base,
        aceptada_por_sunat: true,
        sunat_responsecode: "0",
        sunat_description: "La Comunicacion de baja RA-20261127-1, ha sido aceptada",
      }).resultado,
    ).toBe("aceptada");
  });

  it("no aceptada con código de rechazo: rechazada (el comprobante sigue como estaba)", () => {
    expect(
      interpretarRespuestaBaja({
        ...base,
        sunat_responsecode: "2105",
        sunat_description: "Rechazo",
      }).resultado,
    ).toBe("rechazada");
  });
});

describe("respuestas contradictorias y HTTP 408 (revisión de código del 2026-11-27)", () => {
  it("aceptada pero con código de rechazo: enviado (se reconsulta; nunca aceptado sin confirmar)", () => {
    expect(
      interpretarRespuestaEmision(
        respuesta({ aceptada_por_sunat: true, sunat_responsecode: "2335", sunat_note: null }),
      ).estado,
    ).toBe("enviado");
  });

  it("respuesta ilegible o de otro documento: reintentar (si se generó, volverá el 23)", () => {
    expect(clasificarErrorNubefact({ tipo: "respuesta_invalida" })).toBe("reintentar");
  });

  it("HTTP 408 (timeout del servidor): reintentar", () => {
    expect(clasificarErrorNubefact({ tipo: "http", estado: 408 })).toBe("reintentar");
  });
});

// Revisión 2026-12-23 (pasada contra la demo, casos 4 y 5): al dar de baja, Nubefact responde 21
// «Este documento ya fue anulado» cuando la baja ya la registró (por ejemplo, tras una respuesta
// que el ERP no pudo leer). No es un defecto: se consulta la baja para cerrarla.
describe("21 al dar de baja (revisión 2026-12-23, casos 4 y 5)", () => {
  it("caso 4: «Este documento ya fue anulado» es una baja ya registrada", () => {
    expect(
      bajaYaRegistrada({
        tipo: "nubefact",
        codigo: 21,
        detalle: "Voided document lines invoice Este documento ya fue anulado",
      }),
    ).toBe(true);
  });

  it("caso 5: otro 21 (por ejemplo, de la serie), un 21 sin texto u otro código no lo son", () => {
    expect(
      bajaYaRegistrada({
        tipo: "nubefact",
        codigo: 21,
        detalle: "Serie No puedes emitir comprobantes con esta serie'",
      }),
    ).toBe(false);
    expect(bajaYaRegistrada({ tipo: "nubefact", codigo: 21 })).toBe(false);
    expect(
      bajaYaRegistrada({ tipo: "nubefact", codigo: 20, detalle: "Este documento ya fue anulado" }),
    ).toBe(false);
    expect(bajaYaRegistrada({ tipo: "red" })).toBe(false);
  });
});

describe("esperaConsulta: boletas en el resumen diario (casos RB-01 a RB-05, 2026-12-30)", () => {
  const HORA = 3_600_000;
  const desde = new Date("2026-12-30T15:00:00Z");
  const alas = (horas: number) => new Date(desde.getTime() + horas * HORA);
  const boleta = { tipoDocumento: "03", serie: "B001" } as const;

  it("RB-01: las 20 primeras consultas esperan como siempre", () => {
    for (let intento = 1; intento <= 20; intento++) {
      expect(esperaConsulta(boleta, { intento, desde, ahora: alas(1) })).toBe(
        esperaReintento(intento),
      );
    }
  });

  it("RB-02: desde la 21, cada 2 horas; la última cae justo a las 72 h", () => {
    expect(esperaConsulta(boleta, { intento: 21, desde, ahora: alas(8) })).toBe(2 * HORA);
    expect(esperaConsulta(boleta, { intento: 50, desde, ahora: alas(70) })).toBe(2 * HORA);
    expect(esperaConsulta(boleta, { intento: 51, desde, ahora: alas(71) })).toBe(HORA);
  });

  it("RB-03: a las 72 h se detiene, no un milisegundo antes", () => {
    expect(esperaConsulta(boleta, { intento: 52, desde, ahora: alas(72) })).toBeNull();
    const casi = new Date(alas(72).getTime() - 1);
    expect(esperaConsulta(boleta, { intento: 52, desde, ahora: casi })).toBe(1);
  });

  it("la nota de crédito de una boleta sigue la misma regla", () => {
    const nota = { tipoDocumento: "07", serie: "B001" } as const;
    expect(esperaConsulta(nota, { intento: 21, desde, ahora: alas(8) })).toBe(2 * HORA);
  });

  it("RB-05: la factura y su nota se detienen tras 20 consultas", () => {
    for (const tipoDocumento of ["01", "07"] as const) {
      const doc = { tipoDocumento, serie: "F001" };
      expect(esperaConsulta(doc, { intento: 20, desde, ahora: alas(8) })).toBe(1_800_000);
      expect(esperaConsulta(doc, { intento: 21, desde, ahora: alas(8) })).toBeNull();
    }
  });
});
