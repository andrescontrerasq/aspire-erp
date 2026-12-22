// Casos aprobados de garantía (docs/modulos/garantias.md, secciones 5 a 9 y 13.3–13.5; aprobada
// 2026-12-19). Pulso X2 (Kova, 12 meses, costo 300.000000) y Runner Pro (Trotto, 6 meses, costo
// 140.000000). Solo la parte de regla pura: la nota de crédito, el kardex y los permisos de
// servidor se prueban en la integración de la 10.5c.
import { describe, expect, it } from "vitest";
import {
  costoDelCaso,
  costoSobreVenta,
  diasDeResolucion,
  dondeSeResuelve,
  efectoDeResolucion,
  efectoSobreUnidadEnGarantia,
  esProcedente,
  inicioDeGarantia,
  marcasARevisar,
  plazoDeGarantia,
  pocaMadurez,
  siguienteEstadoCaso,
  sinDatosDelCliente,
  sinRecoger,
  tasaDeFallas,
  tiemposDeResolucion,
  unidadOlvidada,
  validarAnulacionCaso,
  validarAperturaCaso,
  validarCantidadCaso,
  validarCierreCaso,
  validarPlazoMeses,
  vencimientoDeUnidad,
  venceGarantia,
  type CasoParaTasa,
} from "./reglas";

function codigoDe(f: () => unknown): string | undefined {
  try {
    f();
  } catch (e) {
    return (e as { codigo?: string }).codigo;
  }
  return undefined;
}

/** Un instante a la hora dada de Lima (UTC−5). */
const lima = (dia: string, hora = "12:00") => new Date(`${dia}T${hora}:00-05:00`);

describe("5. Plazo de garantía", () => {
  it("GS-23: vendido el 31/03/2026 con 12 meses vence el 31/03/2027", () => {
    expect(venceGarantia("2026-03-31", 12)).toBe("2027-03-31");
  });
  it("GS-23: el caso del 31/03/2027 a las 23:59 (Lima) se recibe", () => {
    expect(
      validarAperturaCaso({
        vence: "2027-03-31",
        ahora: lima("2027-03-31", "23:59"),
        casoAbierto: false,
        excepcion: null,
      }),
    ).toEqual({ porExcepcion: false, motivoExcepcion: null });
  });
  it("GS-24: venta del 31/01/2026 con 1 mes vence el 28/02/2026 (29 en bisiesto)", () => {
    expect(venceGarantia("2026-01-31", 1)).toBe("2026-02-28");
    expect(venceGarantia("2028-01-31", 1)).toBe("2028-02-29");
    expect(venceGarantia("2026-08-31", 1)).toBe("2026-09-30");
    expect(venceGarantia("2026-11-15", 3)).toBe("2027-02-15");
  });
  it("GS-25: Runner Pro con la marca en 6 meses y el producto en 3: manda el producto", () => {
    expect(plazoDeGarantia({ marcaMeses: 6, productoMeses: 3 })).toBe(3);
    expect(plazoDeGarantia({ marcaMeses: 6, productoMeses: null })).toBe(6);
    expect(plazoDeGarantia({ marcaMeses: null, productoMeses: 24 })).toBe(24);
  });
  it("GS-26: sin plazo en marca ni producto no hay garantía comercial", () => {
    expect(plazoDeGarantia({ marcaMeses: null, productoMeses: null })).toBeNull();
    expect(
      codigoDe(() =>
        validarAperturaCaso({
          vence: null,
          ahora: lima("2026-05-10"),
          casoAbierto: false,
          excepcion: null,
        }),
      ),
    ).toBe("GARANTIA_NO_APLICA");
  });
  it("GS-26: dentro de 15 días, la devolución por falla del POS sigue disponible", () => {
    expect(
      dondeSeResuelve({
        fechaVenta: lima("2026-05-01"),
        ahora: lima("2026-05-10"),
        controlaSerie: false,
        hayQueRevisarlo: false,
      }),
    ).toBe("pos");
  });
  it("GS-27: pedido por chat pagado el 10/01 y despachado el 12/01, 6 meses: vence el 12/07", () => {
    const desde = inicioDeGarantia({
      canal: "whatsapp",
      fechaVenta: lima("2026-01-10"),
      fechaEntrega: lima("2026-01-12", "21:30"),
    });
    expect(desde).toBe("2026-01-12");
    expect(venceGarantia(desde, 6)).toBe("2026-07-12");
  });
  it("en caja cuenta desde la fecha de la venta en Lima (no en UTC)", () => {
    expect(
      inicioDeGarantia({
        canal: "tienda",
        fechaVenta: lima("2026-03-31", "22:00"),
        fechaEntrega: null,
      }),
    ).toBe("2026-03-31");
  });
  it("un pedido por chat o web sin despacho no tiene desde cuándo contar", () => {
    expect(
      codigoDe(() =>
        inicioDeGarantia({ canal: "web", fechaVenta: lima("2026-01-10"), fechaEntrega: null }),
      ),
    ).toBe("PEDIDO_SIN_DESPACHAR");
  });
  it("GS-28: caso el 01/04/2027 de la venta del GS-23: GARANTIA_VENCIDA", () => {
    expect(
      codigoDe(() =>
        validarAperturaCaso({
          vence: "2027-03-31",
          ahora: lima("2027-04-01", "00:01"),
          casoAbierto: false,
          excepcion: null,
        }),
      ),
    ).toBe("GARANTIA_VENCIDA");
  });
  it("GS-28: el admin lo abre por excepción con motivo; sin motivo, no", () => {
    expect(
      validarAperturaCaso({
        vence: "2027-03-31",
        ahora: lima("2027-04-01"),
        casoAbierto: false,
        excepcion: { motivo: " Cliente frecuente, vencido hace 1 día " },
      }),
    ).toEqual({ porExcepcion: true, motivoExcepcion: "Cliente frecuente, vencido hace 1 día" });
    expect(
      codigoDe(() =>
        validarAperturaCaso({
          vence: "2027-03-31",
          ahora: lima("2027-04-01"),
          casoAbierto: false,
          excepcion: { motivo: "  " },
        }),
      ),
    ).toBe("MOTIVO_REQUERIDO");
  });
  it("GS-P10: un producto sin garantía también se abre por excepción", () => {
    expect(
      validarAperturaCaso({
        vence: null,
        ahora: lima("2027-04-01"),
        casoAbierto: false,
        excepcion: { motivo: "Falla de fábrica evidente" },
      }).porExcepcion,
    ).toBe(true);
  });
  it("una excepción dentro del plazo no se marca como excepción", () => {
    expect(
      validarAperturaCaso({
        vence: "2027-03-31",
        ahora: lima("2026-12-01"),
        casoAbierto: false,
        excepcion: { motivo: "por si acaso" },
      }),
    ).toEqual({ porExcepcion: false, motivoExcepcion: null });
  });
  it("GS-29: reloj cambiado el 31/01/2027 (venta 31/03/2026, 12 meses): la nueva vence el 31/03/2027", () => {
    const original = vencimientoDeUnidad({
      desde: "2026-03-31",
      meses: 12,
      venceDeLaOriginal: null,
    });
    expect(original).toBe("2027-03-31");
    expect(
      vencimientoDeUnidad({ desde: "2027-01-31", meses: 12, venceDeLaOriginal: original }),
    ).toBe("2027-03-31");
  });
  it("los plazos van de 1 a 60 meses", () => {
    expect(() => validarPlazoMeses(1)).not.toThrow();
    expect(() => validarPlazoMeses(60)).not.toThrow();
    expect(() => validarPlazoMeses(null)).not.toThrow();
    expect(codigoDe(() => validarPlazoMeses(0))).toBe("PLAZO_INVALIDO");
    expect(codigoDe(() => validarPlazoMeses(61))).toBe("PLAZO_INVALIDO");
    expect(codigoDe(() => validarPlazoMeses(1.5))).toBe("PLAZO_INVALIDO");
  });
});

describe("6.1 POS o caso de garantía (GS-P7)", () => {
  it("GS-30: Runner Pro vendida el 10/01 y fallada el 02/04: caso, no POS", () => {
    expect(
      dondeSeResuelve({
        fechaVenta: lima("2026-01-10"),
        ahora: lima("2026-04-02"),
        controlaSerie: false,
        hayQueRevisarlo: false,
      }),
    ).toBe("caso");
  });
  it("el día 15 a las 23:59 aún es del POS; el 16, caso", () => {
    const base = { fechaVenta: lima("2026-01-10"), controlaSerie: false, hayQueRevisarlo: false };
    expect(dondeSeResuelve({ ...base, ahora: lima("2026-01-25", "23:59") })).toBe("pos");
    expect(dondeSeResuelve({ ...base, ahora: lima("2026-01-26", "00:01") })).toBe("caso");
  });
  it("con serie, o si hay que revisarlo o enviarlo, siempre caso", () => {
    const base = { fechaVenta: lima("2026-01-10"), ahora: lima("2026-01-11") };
    expect(dondeSeResuelve({ ...base, controlaSerie: true, hayQueRevisarlo: false })).toBe("caso");
    expect(dondeSeResuelve({ ...base, controlaSerie: false, hayQueRevisarlo: true })).toBe("caso");
  });
});

describe("6.2 Estados del caso", () => {
  it("recibido → en_proveedor → respondido → cerrado", () => {
    expect(siguienteEstadoCaso("recibido", "enviar")).toBe("en_proveedor");
    expect(siguienteEstadoCaso("en_proveedor", "responder")).toBe("respondido");
    expect(siguienteEstadoCaso("respondido", "cerrar")).toBe("cerrado");
  });
  it("de recibido se cierra directo; solo en recibido se anula", () => {
    expect(siguienteEstadoCaso("recibido", "cerrar")).toBe("cerrado");
    expect(siguienteEstadoCaso("recibido", "anular")).toBe("anulado");
    expect(codigoDe(() => siguienteEstadoCaso("en_proveedor", "anular"))).toBe(
      "TRANSICION_INVALIDA",
    );
  });
  it("un caso cerrado o anulado no cambia; en_proveedor no se cierra sin respuesta", () => {
    expect(codigoDe(() => siguienteEstadoCaso("cerrado", "enviar"))).toBe("TRANSICION_INVALIDA");
    expect(codigoDe(() => siguienteEstadoCaso("anulado", "cerrar"))).toBe("TRANSICION_INVALIDA");
    expect(codigoDe(() => siguienteEstadoCaso("en_proveedor", "cerrar"))).toBe(
      "TRANSICION_INVALIDA",
    );
    expect(codigoDe(() => siguienteEstadoCaso("recibido", "responder"))).toBe(
      "TRANSICION_INVALIDA",
    );
  });
  it("GS-38: un segundo caso para SN-0001 con uno abierto: CASO_YA_ABIERTO", () => {
    expect(
      codigoDe(() =>
        validarAperturaCaso({
          vence: "2027-03-31",
          ahora: lima("2026-06-01"),
          casoAbierto: true,
          excepcion: null,
        }),
      ),
    ).toBe("CASO_YA_ABIERTO");
  });
  it("cerrar exige una resolución", () => {
    expect(codigoDe(() => validarCierreCaso({ estado: "respondido", resolucion: null }))).toBe(
      "RESOLUCION_REQUERIDA",
    );
    expect(() => validarCierreCaso({ estado: "respondido", resolucion: "reparado" })).not.toThrow();
    expect(
      codigoDe(() => validarCierreCaso({ estado: "en_proveedor", resolucion: "reparado" })),
    ).toBe("TRANSICION_INVALIDA");
  });
  it("anular: solo en recibido, con motivo, por el admin o la encargada que lo creó", () => {
    const base = { estado: "recibido" as const, motivo: "Se registró dos veces" };
    expect(() =>
      validarAnulacionCaso({ ...base, esAdmin: true, esQuienLoCreo: false }),
    ).not.toThrow();
    expect(() =>
      validarAnulacionCaso({ ...base, esAdmin: false, esQuienLoCreo: true }),
    ).not.toThrow();
    expect(
      codigoDe(() => validarAnulacionCaso({ ...base, esAdmin: false, esQuienLoCreo: false })),
    ).toBe("NO_AUTORIZADO");
    expect(
      codigoDe(() =>
        validarAnulacionCaso({ ...base, motivo: " ", esAdmin: true, esQuienLoCreo: false }),
      ),
    ).toBe("MOTIVO_REQUERIDO");
    expect(
      codigoDe(() =>
        validarAnulacionCaso({
          ...base,
          estado: "en_proveedor",
          esAdmin: true,
          esQuienLoCreo: false,
        }),
      ),
    ).toBe("TRANSICION_INVALIDA");
  });
  it("cantidad: de 1 a lo que queda de la línea; con serie, 1 por caso", () => {
    expect(() =>
      validarCantidadCaso({ cantidad: 1, disponible: 1, controlaSerie: true }),
    ).not.toThrow();
    expect(() =>
      validarCantidadCaso({ cantidad: 2, disponible: 2, controlaSerie: false }),
    ).not.toThrow();
    expect(
      codigoDe(() => validarCantidadCaso({ cantidad: 2, disponible: 2, controlaSerie: true })),
    ).toBe("CANTIDAD_INVALIDA");
    expect(
      codigoDe(() => validarCantidadCaso({ cantidad: 3, disponible: 2, controlaSerie: false })),
    ).toBe("CANTIDAD_EXCEDE");
    expect(
      codigoDe(() => validarCantidadCaso({ cantidad: 0, disponible: 2, controlaSerie: false })),
    ).toBe("CANTIDAD_INVALIDA");
  });
});

describe("6.3 Resoluciones: efecto en stock, dinero y serie", () => {
  it("GS-31: nota de crédito: ingreso_devolucion al almacén de garantía al costo de la venta, con la función del POS", () => {
    expect(efectoDeResolucion("nota_credito")).toEqual({
      kardex: [{ tipo: "ingreso_devolucion", almacen: "garantia", costo: "venta_original" }],
      notaCredito: true,
      ventaNueva: false,
      comprobante: false,
      serieDevuelta: "en_garantia",
      serieNueva: null,
    });
  });
  it("GS-32: cambio por otra unidad igual: sale la buena al promedio, entra la fallada al costo de la venta, sin comprobante", () => {
    expect(efectoDeResolucion("cambio_misma_unidad")).toEqual({
      kardex: [
        { tipo: "salida_garantia", almacen: "tienda", costo: "promedio" },
        { tipo: "ingreso_garantia", almacen: "garantia", costo: "venta_original" },
      ],
      notaCredito: false,
      ventaNueva: false,
      comprobante: false,
      serieDevuelta: "en_garantia",
      serieNueva: "vendida",
    });
  });
  it("cambio por otro producto: nota de crédito y venta nueva (como el cambio de talla)", () => {
    const e = efectoDeResolucion("cambio_otro_producto");
    expect(e.notaCredito).toBe(true);
    expect(e.ventaNueva).toBe(true);
    expect(e.kardex).toEqual([
      { tipo: "ingreso_devolucion", almacen: "garantia", costo: "venta_original" },
    ]);
  });
  it("GS-36 y GS-37: reparado y no procede: sin kardex, sin dinero, la serie sigue vendida", () => {
    for (const r of ["reparado", "no_procede"] as const) {
      expect(efectoDeResolucion(r)).toEqual({
        kardex: [],
        notaCredito: false,
        ventaNueva: false,
        comprobante: false,
        serieDevuelta: "vendida",
        serieNueva: null,
      });
    }
  });
});

describe("6.4 La unidad fallada en el almacén de garantía", () => {
  it("GS-33: el proveedor repone: sale la fallada (devuelta_proveedor) y entra la nueva al mismo costo", () => {
    expect(efectoSobreUnidadEnGarantia("repone")).toEqual({
      kardex: [
        { tipo: "salida_garantia_proveedor", almacen: "garantia", costo: "promedio" },
        { tipo: "ingreso_garantia_proveedor", almacen: "elegido", costo: "unidad_fallada" },
      ],
      ajusteDanado: false,
      serieFallada: "devuelta_proveedor",
      serieNueva: { estado: "en_stock", origen: "reposicion_proveedor" },
    });
  });
  it("GS-35: nota de crédito del proveedor: sale la fallada", () => {
    expect(efectoSobreUnidadEnGarantia("nota_credito")).toEqual({
      kardex: [{ tipo: "salida_garantia_proveedor", almacen: "garantia", costo: "promedio" }],
      ajusteDanado: false,
      serieFallada: "devuelta_proveedor",
      serieNueva: null,
    });
  });
  it("GS-34: no la cubre: ajuste dañado del almacén de garantía", () => {
    expect(efectoSobreUnidadEnGarantia("no_cubre")).toEqual({
      kardex: [],
      ajusteDanado: true,
      serieFallada: "baja",
      serieNueva: null,
    });
  });
});

describe("7. Costo de la garantía", () => {
  const sn0001 = { costoUnitario: "300.000000", cantidad: 1 };
  it("GS-33: unidad repuesta por el proveedor: costo 0.00", () => {
    expect(costoDelCaso({ ...sn0001, unidad: { destino: "repuesta" }, reparacion: null })).toEqual({
      costoUnidades: "0.00",
      costoReparacion: "0.00",
      costoTotal: "0.00",
      enRiesgo: "0.00",
    });
  });
  it("GS-34: el proveedor no la cubre: costo de unidades 300.00", () => {
    expect(costoDelCaso({ ...sn0001, unidad: { destino: "danado" }, reparacion: null })).toEqual({
      costoUnidades: "300.00",
      costoReparacion: "0.00",
      costoTotal: "300.00",
      enRiesgo: "0.00",
    });
  });
  it("GS-35: nota del proveedor de 250.00 por SN-0001: costo de unidades 50.00", () => {
    expect(
      costoDelCaso({
        ...sn0001,
        unidad: { destino: "nota_credito_proveedor", montoNota: "250.00" },
        reparacion: null,
      }).costoUnidades,
    ).toBe("50.00");
  });
  it("GS-41: nota del proveedor de 320.00 por SN-0001 (costo 300.00): costo 0.00, nunca negativo", () => {
    for (const montoNota of ["300.00", "320.00"]) {
      expect(
        costoDelCaso({
          ...sn0001,
          unidad: { destino: "nota_credito_proveedor", montoNota },
          reparacion: null,
        }),
      ).toEqual({
        costoUnidades: "0.00",
        costoReparacion: "0.00",
        costoTotal: "0.00",
        enRiesgo: "0.00",
      });
    }
  });
  it("GS-36: reparado; la empresa paga S/ 45.00: costo de reparación 45.00, sin unidades", () => {
    expect(
      costoDelCaso({
        ...sn0001,
        unidad: { destino: "con_el_cliente" },
        reparacion: { monto: "45.00", paga: "empresa" },
      }),
    ).toEqual({
      costoUnidades: "0.00",
      costoReparacion: "45.00",
      costoTotal: "45.00",
      enRiesgo: "0.00",
    });
  });
  it("la reparación que paga el proveedor no es costo de la empresa", () => {
    expect(
      costoDelCaso({
        ...sn0001,
        unidad: { destino: "con_el_cliente" },
        reparacion: { monto: "45.00", paga: "proveedor" },
      }).costoTotal,
    ).toBe("0.00");
  });
  it("mientras la unidad sigue en el almacén de garantía su costo va «en riesgo», aparte", () => {
    expect(
      costoDelCaso({
        costoUnitario: "140.000000",
        cantidad: 2,
        unidad: { destino: "en_garantia" },
        reparacion: null,
      }),
    ).toEqual({
      costoUnidades: "0.00",
      costoReparacion: "0.00",
      costoTotal: "0.00",
      enRiesgo: "280.00",
    });
  });
  it("redondea una sola vez al final (3 × 33.333333 = 100.00)", () => {
    expect(
      costoDelCaso({
        costoUnitario: "33.333333",
        cantidad: 3,
        unidad: { destino: "danado" },
        reparacion: null,
      }).costoUnidades,
    ).toBe("100.00");
  });
});

describe("6.4 y 6.5 Avisos", () => {
  it("GS-P11: una unidad 60 días en el almacén de garantía sin caso con el proveedor se avisa", () => {
    const ingreso = lima("2026-01-01");
    expect(unidadOlvidada({ ingreso, ahora: lima("2026-03-01"), conCasoEnProveedor: false })).toBe(
      false,
    );
    expect(unidadOlvidada({ ingreso, ahora: lima("2026-03-02"), conCasoEnProveedor: false })).toBe(
      true,
    );
    expect(unidadOlvidada({ ingreso, ahora: lima("2026-06-01"), conCasoEnProveedor: true })).toBe(
      false,
    );
  });
  it("GS-P12: reparado o no procede sin recoger a los 90 días pasa a «Sin recoger»", () => {
    const respondido = lima("2026-01-01");
    expect(
      sinRecoger({
        estado: "respondido",
        respuesta: "reparado",
        respondido,
        ahora: lima("2026-03-31"),
      }),
    ).toBe(false);
    expect(
      sinRecoger({
        estado: "respondido",
        respuesta: "reparado",
        respondido,
        ahora: lima("2026-04-01"),
      }),
    ).toBe(true);
    expect(
      sinRecoger({
        estado: "respondido",
        respuesta: "no_procede",
        respondido,
        ahora: lima("2026-04-01"),
      }),
    ).toBe(true);
    expect(
      sinRecoger({
        estado: "respondido",
        respuesta: "reponer",
        respondido,
        ahora: lima("2026-06-01"),
      }),
    ).toBe(false);
    expect(
      sinRecoger({
        estado: "cerrado",
        respuesta: "reparado",
        respondido,
        ahora: lima("2026-06-01"),
      }),
    ).toBe(false);
  });
});

describe("9. Análisis → Garantías", () => {
  const caso = (c: Partial<CasoParaTasa>): CasoParaTasa => ({
    estado: "cerrado",
    resolucion: "nota_credito",
    respuesta: null,
    ...c,
  });

  it("GS-37: «no procede» no cuenta en la tasa; los anulados tampoco; los abiertos sí", () => {
    expect(esProcedente(caso({ resolucion: "no_procede" }))).toBe(false);
    expect(esProcedente(caso({ estado: "anulado", resolucion: null }))).toBe(false);
    expect(esProcedente(caso({ estado: "en_proveedor", resolucion: null }))).toBe(true);
    expect(esProcedente(caso({ resolucion: "reparado" }))).toBe(true);
    expect(esProcedente(caso({ resolucion: "cambio_misma_unidad" }))).toBe(true);
    expect(
      esProcedente(caso({ estado: "respondido", resolucion: null, respuesta: "no_procede" })),
    ).toBe(false);
  });
  it("GS-39: Kova ene–jun: 40 vendidos, 2 devueltos sin falla, 3 procedentes y 1 no procede: 7.9 %", () => {
    const casos = [
      caso({}),
      caso({ resolucion: "reparado" }),
      caso({ estado: "recibido", resolucion: null }),
      caso({ resolucion: "no_procede" }),
    ];
    expect(tasaDeFallas({ vendidas: 40, devueltasSinFalla: 2, casos })).toEqual({
      unidades: 38,
      procedentes: 3,
      tasa: "7.9",
      pocosDatos: false,
    });
  });
  it("GS-39 y GS-P14: con 15 vendidos se muestra con «pocos datos»; con 20, no", () => {
    expect(tasaDeFallas({ vendidas: 15, devueltasSinFalla: 0, casos: [caso({})] })).toEqual({
      unidades: 15,
      procedentes: 1,
      tasa: "6.7",
      pocosDatos: true,
    });
    expect(tasaDeFallas({ vendidas: 20, devueltasSinFalla: 0, casos: [] }).pocosDatos).toBe(false);
    expect(tasaDeFallas({ vendidas: 21, devueltasSinFalla: 2, casos: [] }).pocosDatos).toBe(true);
  });
  it("GS-42: las unidades de una devolución por falla que fueron a garantía cuentan como fallas", () => {
    // 40 vendidas, 2 devueltas sin falla, 3 casos procedentes y 2 unidades devueltas por falla
    // al almacén de garantía (sin caso): 5 fallas sobre 38 unidades.
    const casos = [caso({}), caso({}), caso({})];
    expect(tasaDeFallas({ vendidas: 40, devueltasSinFalla: 2, casos, fallasSinCaso: 2 })).toEqual({
      unidades: 38,
      procedentes: 5,
      tasa: "13.2",
      pocosDatos: false,
    });
  });
  it("sin unidades vendidas no hay tasa", () => {
    expect(tasaDeFallas({ vendidas: 0, devueltasSinFalla: 0, casos: [] }).tasa).toBeNull();
  });
  it("poca madurez si aún no pasa la mitad del plazo desde el fin del período", () => {
    // Período que termina el 30/06/2026, garantía de 12 meses: la mitad se cumple ~30/12/2026.
    expect(
      pocaMadurez({ finPeriodo: "2026-06-30", hoy: lima("2026-10-01"), mesesGarantia: 12 }),
    ).toBe(true);
    expect(
      pocaMadurez({ finPeriodo: "2026-06-30", hoy: lima("2027-01-15"), mesesGarantia: 12 }),
    ).toBe(false);
    expect(
      pocaMadurez({ finPeriodo: "2026-06-30", hoy: lima("2027-01-15"), mesesGarantia: null }),
    ).toBe(false);
  });
  it("tiempo de resolución en días de Lima: de recibido a cerrado", () => {
    expect(diasDeResolucion(lima("2026-03-01", "18:00"), lima("2026-03-11", "09:00"))).toBe(10);
    expect(diasDeResolucion(lima("2026-03-01", "23:30"), lima("2026-03-02", "00:30"))).toBe(1);
  });
  it("mediana y el 90 % de los casos", () => {
    expect(tiemposDeResolucion([10, 2, 30, 4])).toEqual({ casos: 4, mediana: "7.0", p90: 30 });
    expect(tiemposDeResolucion([5, 1, 9])).toEqual({ casos: 3, mediana: "5.0", p90: 9 });
    expect(tiemposDeResolucion([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toEqual({
      casos: 10,
      mediana: "5.5",
      p90: 9,
    });
    expect(tiemposDeResolucion([])).toEqual({ casos: 0, mediana: null, p90: null });
  });
  it("costo de las garantías como % de la venta sin IGV, con un decimal", () => {
    expect(costoSobreVenta("345.00", "11980.00")).toBe("2.9");
    expect(costoSobreVenta("0.00", "0.00")).toBeNull();
  });
  it("marcas a revisar: las que superan el doble de la tasa promedio de su categoría", () => {
    const r = marcasARevisar([
      { clave: "Kova", categoria: "relojes", unidades: 40, procedentes: 8 },
      { clave: "Tempo", categoria: "relojes", unidades: 160, procedentes: 2 },
      { clave: "Trotto", categoria: "calzado", unidades: 100, procedentes: 3 },
    ]);
    // Promedio de relojes: 10 ÷ 200 = 5 %; Kova 20 % > 10 %. Calzado solo: 3 % no supera 6 %.
    expect(r).toEqual([
      { clave: "Kova", categoria: "relojes", tasa: "20.0", promedioCategoria: "5.0" },
    ]);
  });
});

describe("11.3 Datos personales", () => {
  it("GS-40: operaciones ve el caso sin nombre ni teléfono del cliente", () => {
    const caso = {
      numero: "GR-000001",
      falla: "No enciende",
      clienteNombre: "Rosa Quispe",
      clienteTelefono: "987654321",
    };
    expect(sinDatosDelCliente(caso)).toEqual({
      numero: "GR-000001",
      falla: "No enciende",
      clienteNombre: null,
      clienteTelefono: null,
    });
  });
});
