import { describe, expect, it } from "vitest";
import { HOY } from "./guia-de-prueba";
import {
  apartadoPorGuias,
  disponibleConGuias,
  ESTADOS_GUIA,
  esGuiaViva,
  permiteEnviar,
  puedePasarA,
  validarBajaGuia,
  validarDescarteGuia,
  validarEmisionGuia,
  validarEnvioConGuia,
  validarGuiaDeSunat,
  validarSinGuiaViva,
  type EnvioConGuia,
  type EstadoGuia,
} from "./guia-envio";

// docs/modulos/facturacion.md, 13.4, 13.5, 13.8, 13.9 y 13.14 (GR-18 a GR-22 y GR-35 a GR-46).

const error = (codigo: string) => expect.objectContaining({ codigo }) as Error;
const LINEAS = [
  { skuId: "SKU-1", cantidad: 10 },
  { skuId: "SKU-2", cantidad: 5 },
];

describe("estados (13.8)", () => {
  it("vivas y las que permiten enviar", () => {
    expect(ESTADOS_GUIA.filter(esGuiaViva)).toEqual([
      "pendiente",
      "enviado",
      "aceptado",
      "observado",
    ]);
    expect(ESTADOS_GUIA.filter(permiteEnviar)).toEqual(["aceptado", "observado"]);
  });

  it("cada estado sigue solo a los de la tabla", () => {
    const destinos = (e: EstadoGuia) => ESTADOS_GUIA.filter((h) => puedePasarA(e, h));
    expect(destinos("pendiente")).toEqual([
      "enviado",
      "aceptado",
      "observado",
      "rechazado",
      "descartada",
      "sustituida",
    ]);
    // `pendiente` por GR-30: un 24 al consultar dice que Nubefact no la tiene.
    expect(destinos("enviado")).toEqual([
      "pendiente",
      "aceptado",
      "observado",
      "rechazado",
      "sustituida",
    ]);
    expect(destinos("aceptado")).toEqual(["de_baja"]);
    expect(destinos("observado")).toEqual(["de_baja"]);
    for (const final of ["rechazado", "descartada", "sustituida", "de_baja"] as const) {
      expect(destinos(final)).toEqual([]);
    }
  });
});

describe("validarEmisionGuia", () => {
  const T001 = { id: "s1", serie: "T001" };
  const base = {
    almacenOrigenId: "CEN",
    guias: [] as { estado: EstadoGuia }[],
    seriesActivas: [T001],
    colaPausada: false,
    lineas: LINEAS.map((l) => ({ ...l, controlaSerie: false })),
    disponible: new Map([
      ["SKU-1", 12],
      ["SKU-2", 5],
    ]),
  };

  it("devuelve la serie del local de partida", () => {
    expect(validarEmisionGuia(base)).toEqual(T001);
  });

  it("GR-18: con una guía viva no se emite otra; con una rechazada sí (GR-27)", () => {
    expect(() => validarEmisionGuia({ ...base, guias: [{ estado: "pendiente" }] })).toThrow(
      error("GUIA_YA_EXISTE"),
    );
    expect(validarEmisionGuia({ ...base, guias: [{ estado: "rechazado" }] })).toEqual(T001);
  });

  it("GR-19: sin serie activa o con dos", () => {
    expect(() => validarEmisionGuia({ ...base, seriesActivas: [] })).toThrow(
      error("GUIA_SIN_SERIE"),
    );
    expect(() =>
      validarEmisionGuia({ ...base, seriesActivas: [T001, { id: "s2", serie: "T009" }] }),
    ).toThrow(error("GUIA_SERIE_AMBIGUA"));
  });

  it("GR-20: 9 disponibles y se piden 10", () => {
    const disponible = new Map([
      ["SKU-1", 9],
      ["SKU-2", 5],
    ]);
    expect(() => validarEmisionGuia({ ...base, disponible })).toThrow(
      expect.objectContaining({
        codigo: "STOCK_INSUFICIENTE",
        faltantes: [{ skuId: "SKU-1", disponible: 9, solicitado: 10 }],
      }) as Error,
    );
  });

  it("GR-21: con la cola pausada", () => {
    expect(() => validarEmisionGuia({ ...base, colaPausada: true })).toThrow(error("COLA_PAUSADA"));
  });

  it("GR-22: con un SKU que controla serie", () => {
    const lineas = [{ skuId: "SKU-1", cantidad: 10, controlaSerie: true }];
    expect(() => validarEmisionGuia({ ...base, lineas })).toThrow(error("GUIA_CON_SERIE"));
  });
});

describe("validarEnvioConGuia", () => {
  const envio = (cambios: Partial<EnvioConGuia> = {}): EnvioConGuia => ({
    obligatoriaDesde: "2027-01-01",
    hoy: HOY,
    localOrigenId: "CEN",
    localDestinoId: "TDA1",
    lineas: LINEAS,
    guia: { id: "g1", estado: "aceptado", fechaTraslado: HOY, lineas: LINEAS },
    ...cambios,
  });
  const conEstado = (estado: EstadoGuia) =>
    envio({ guia: { id: "g1", estado, fechaTraslado: HOY, lineas: LINEAS } });

  it("GR-36: sin guía, o con una que no está aceptada", () => {
    expect(() => validarEnvioConGuia(envio({ guia: null }))).toThrow(error("GUIA_NO_ACEPTADA"));
    for (const estado of ESTADOS_GUIA.filter((e) => !permiteEnviar(e))) {
      expect(() => validarEnvioConGuia(conEstado(estado))).toThrow(error("GUIA_NO_ACEPTADA"));
    }
  });

  it("GR-37: aceptada u observada, el día del traslado: sale con esa guía", () => {
    expect(validarEnvioConGuia(envio())).toEqual({ guiaId: "g1" });
    expect(validarEnvioConGuia(conEstado("observado"))).toEqual({ guiaId: "g1" });
  });

  it("GR-38: ni un día antes ni un día después", () => {
    for (const hoy of ["2027-01-14", "2027-01-16"]) {
      expect(() => validarEnvioConGuia(envio({ hoy }))).toThrow(error("GUIA_FUERA_DE_FECHA"));
    }
  });

  it("las líneas deben ser las de la guía, en cualquier orden (13.4, paso 5)", () => {
    expect(validarEnvioConGuia(envio({ lineas: [...LINEAS].reverse() }))).toEqual({ guiaId: "g1" });
    for (const lineas of [
      LINEAS.slice(0, 1),
      [...LINEAS, { skuId: "SKU-3", cantidad: 1 }],
      [
        { skuId: "SKU-1", cantidad: 9 },
        { skuId: "SKU-2", cantidad: 5 },
      ],
    ]) {
      expect(() => validarEnvioConGuia(envio({ lineas }))).toThrow(error("GUIA_LINEAS_DISTINTAS"));
    }
  });

  it("GR-42: sin fecha de activación, o antes de ella, se envía sin guía", () => {
    for (const obligatoriaDesde of [undefined, "", "2027-01-16"]) {
      expect(validarEnvioConGuia(envio({ obligatoriaDesde, guia: null }))).toEqual({
        guiaId: null,
      });
    }
    expect(() =>
      validarEnvioConGuia(envio({ obligatoriaDesde: "2027-01-15", guia: null })),
    ).toThrow(error("GUIA_NO_ACEPTADA"));
  });

  it("una fecha de activación mal escrita bloquea el envío (13.4)", () => {
    for (const obligatoriaDesde of ["01-01-2027", "2027-02-30"]) {
      expect(() => validarEnvioConGuia(envio({ obligatoriaDesde }))).toThrow(
        error("GUIA_CONFIGURACION"),
      );
    }
  });

  it("GR-43: entre almacenes del mismo local se envía sin guía", () => {
    expect(validarEnvioConGuia(envio({ localDestinoId: "CEN", guia: null }))).toEqual({
      guiaId: null,
    });
  });
});

describe("stock apartado (13.5)", () => {
  const trA = (
    estado: EstadoGuia,
    estadoTransferencia: "borrador" | "enviada" | "anulada" = "borrador",
  ) => ({
    transferenciaId: "TR-A",
    estadoTransferencia,
    almacenOrigenId: "CEN",
    estado,
    lineas: LINEAS,
  });
  const disponible = (guias: Parameters<typeof apartadoPorGuias>[0]) =>
    disponibleConGuias({
      existencia: 12,
      reservado: 0,
      apartado: apartadoPorGuias(guias).get("CEN:SKU-1") ?? 0,
    });

  it("GR-39: con la guía viva quedan 2 de 12", () => {
    for (const estado of ESTADOS_GUIA.filter(esGuiaViva)) {
      expect(disponible([trA(estado)])).toBe(2);
    }
  });

  it("GR-26, GR-35 y GR-40: la guía muerta libera las 12", () => {
    for (const estado of ESTADOS_GUIA.filter((e) => !esGuiaViva(e))) {
      expect(disponible([trA(estado)])).toBe(12);
    }
  });

  it("al enviar deja de apartar: el stock ya salió", () => {
    expect(disponible([trA("aceptado", "enviada")])).toBe(12);
  });

  it("la guía sustituida no cuenta dos veces con la hecha en SUNAT (GR-46)", () => {
    expect(disponible([trA("sustituida"), trA("aceptado")])).toBe(2);
  });

  it("suma las de varias transferencias y no cuenta la propia al enviarla", () => {
    const trB = {
      ...trA("enviado"),
      transferenciaId: "TR-B",
      lineas: [{ skuId: "SKU-1", cantidad: 1 }],
    };
    expect(apartadoPorGuias([trA("aceptado"), trB]).get("CEN:SKU-1")).toBe(11);
    expect(apartadoPorGuias([trA("aceptado"), trB], "TR-A").get("CEN:SKU-1")).toBe(1);
  });

  it("resta también las reservas y nunca baja de 0", () => {
    expect(disponibleConGuias({ existencia: 12, reservado: 1, apartado: 10 })).toBe(1);
    expect(disponibleConGuias({ existencia: 12, reservado: 5, apartado: 10 })).toBe(0);
  });
});

describe("editar, descartar, dar de baja y registrar", () => {
  it("GR-41: con guía viva no se edita ni se anula", () => {
    expect(() => {
      validarSinGuiaViva([{ estado: "rechazado" }, { estado: "aceptado" }]);
    }).toThrow(error("TRANSFERENCIA_CON_GUIA"));
    expect(() => {
      validarSinGuiaViva([{ estado: "rechazado" }, { estado: "de_baja" }]);
    }).not.toThrow();
  });

  describe("GR-35: descartar", () => {
    const descartar = (cambios: Partial<Parameters<typeof validarDescarteGuia>[0]>) => () => {
      validarDescarteGuia({
        estado: "pendiente",
        ultimoFallo: { tipo: "timeout" },
        algunIntentoPudoLlegar: true,
        consultaAhora: null,
        ...cambios,
      });
    };
    const codigo = (n: number) => ({ tipo: "nubefact", codigo: n }) as const;

    it("se permite con 24 confirmado ahora", () => {
      expect(descartar({ consultaAhora: codigo(24) })).not.toThrow();
    });

    it("se permite si Nubefact la rechazó con 20, 21 o 22", () => {
      for (const n of [20, 21, 22]) {
        expect(descartar({ ultimoFallo: codigo(n), algunIntentoPudoLlegar: false })).not.toThrow();
      }
    });

    it("no se permite con timeout, tampoco si después llegó un 21", () => {
      expect(descartar({})).toThrow(error("GUIA_SIN_CONFIRMAR"));
      expect(descartar({ consultaAhora: { tipo: "timeout" } })).toThrow(
        error("GUIA_SIN_CONFIRMAR"),
      );
      expect(descartar({ ultimoFallo: codigo(21) })).toThrow(error("GUIA_SIN_CONFIRMAR"));
    });

    it("GR-53: se permite si el número ya era de otra guía (23 en el primer intento)", () => {
      expect(descartar({ ultimoFallo: codigo(23), algunIntentoPudoLlegar: false })).not.toThrow();
      expect(descartar({ ultimoFallo: codigo(23), algunIntentoPudoLlegar: true })).toThrow(
        error("GUIA_SIN_CONFIRMAR"),
      );
    });

    it("no se descarta una guía aceptada", () => {
      expect(descartar({ estado: "aceptado", consultaAhora: codigo(24) })).toThrow(
        error("GUIA_ESTADO_INVALIDO"),
      );
    });
  });

  describe("baja", () => {
    const base = {
      estado: "aceptado",
      estadoTransferencia: "borrador",
      fechaEmision: "2027-01-14",
      fechaBaja: HOY,
      hoy: HOY,
      motivo: "  Se malogró la camioneta ",
    } as const;

    it("GR-44: aceptada y sin enviar, con motivo", () => {
      expect(validarBajaGuia(base)).toEqual({ motivo: "Se malogró la camioneta" });
    });

    it("GR-45: con la transferencia ya enviada", () => {
      expect(() => validarBajaGuia({ ...base, estadoTransferencia: "enviada" })).toThrow(
        error("GUIA_YA_VIAJO"),
      );
    });

    it("pide motivo, una fecha posible y una guía aceptada", () => {
      expect(() => validarBajaGuia({ ...base, motivo: " " })).toThrow(
        error("GUIA_MOTIVO_REQUERIDO"),
      );
      for (const fechaBaja of ["2027-01-13", "2027-01-16", "ayer"]) {
        expect(() => validarBajaGuia({ ...base, fechaBaja })).toThrow(error("GUIA_FECHA_INVALIDA"));
      }
      expect(() => validarBajaGuia({ ...base, estado: "enviado" })).toThrow(
        error("GUIA_ESTADO_INVALIDO"),
      );
    });
  });

  describe("guía hecha en SUNAT", () => {
    const base = {
      serie: "eg07",
      correlativo: 25,
      confirmaAceptada: true,
      guias: [{ id: "g1", estado: "pendiente" as EstadoGuia }],
    };

    it("GR-46: reemplaza a la guía del ERP sin respuesta", () => {
      expect(validarGuiaDeSunat(base)).toEqual({
        serie: "EG07",
        correlativo: 25,
        estado: "aceptado",
        sustituyeA: "g1",
      });
    });

    it("sin guía viva no reemplaza ninguna", () => {
      expect(
        validarGuiaDeSunat({ ...base, guias: [{ id: "g0", estado: "rechazado" }] }).sustituyeA,
      ).toBeNull();
    });

    it("no reemplaza a una aceptada, y exige confirmar que SUNAT la muestra aceptada", () => {
      expect(() =>
        validarGuiaDeSunat({ ...base, guias: [{ id: "g1", estado: "aceptado" }] }),
      ).toThrow(error("GUIA_YA_EXISTE"));
      expect(() => validarGuiaDeSunat({ ...base, confirmaAceptada: false })).toThrow(
        error("GUIA_SIN_CONFIRMAR"),
      );
      for (const malo of [{ serie: "EG7" }, { correlativo: 0 }]) {
        expect(() => validarGuiaDeSunat({ ...base, ...malo })).toThrow(
          error("GUIA_NUMERO_INVALIDO"),
        );
      }
    });
  });
});
