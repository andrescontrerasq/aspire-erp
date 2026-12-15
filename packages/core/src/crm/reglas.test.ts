import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import {
  clienteEnAlcance,
  comprasDelCliente,
  enlaceWhatsapp,
  enPausaDeContacto,
  esEmpresa,
  indicadoresCliente,
  loQueSueleComprar,
  mensajeWhatsapp,
  ordenarParaContactar,
  PARAMETROS_CRM_POR_DEFECTO,
  parametrosVigentes,
  segmentoCliente,
  telefonoWhatsapp,
  validarParametrosCrm,
  validarResultadoContacto,
  type LineaHabito,
  type ParametrosCrm,
  type VentaCliente,
} from ".";

// docs/modulos/crm.md, sección 9 (aprobada por Andrés el 2026-12-15). Fecha de corte 2026-12-14.
const CORTE = new Date("2026-12-14T17:00:00Z"); // 12:00 en Lima
const DIA_MS = 24 * 60 * 60 * 1000;
const P = PARAMETROS_CRM_POR_DEFECTO;

/** Mediodía de Lima, `n` días antes del corte. */
function hace(n: number): Date {
  return new Date(CORTE.getTime() - n * DIA_MS);
}

function venta(datos: Partial<VentaCliente> & { fecha: Date }): VentaCliente {
  return {
    ventaId: `v-${String(datos.fecha.getTime())}`,
    canal: "tienda",
    localId: "san-miguel",
    total: "100.00",
    devuelto: "0.00",
    anulada: false,
    ...datos,
  };
}

function compras(...dias: number[]) {
  return comprasDelCliente(dias.map((d) => venta({ fecha: hace(d) })));
}

describe("compras e indicadores (CR-01 a CR-10)", () => {
  it("CR-01: dos compras en canales distintos", () => {
    const c = comprasDelCliente([
      venta({ fecha: new Date("2026-10-01T15:00:00Z"), total: "100.00" }),
      venta({ fecha: new Date("2026-11-15T15:00:00Z"), total: "59.90", canal: "whatsapp" }),
    ]);
    const i = indicadoresCliente(c, CORTE);
    expect(i.numeroCompras).toBe(2);
    expect(i.totalComprado).toBe("159.90");
    expect(i.ticketPromedio).toBe("79.95");
    expect(i.diasDesdeUltima).toBe(29);
    expect(i.primeraCompra?.toISOString()).toBe("2026-10-01T15:00:00.000Z");
  });

  it("CR-02: la nota de crédito parcial resta del total", () => {
    const c = comprasDelCliente([venta({ fecha: hace(10), total: "120.00", devuelto: "40.00" })]);
    const i = indicadoresCliente(c, CORTE);
    expect(i.numeroCompras).toBe(1);
    expect(i.totalComprado).toBe("80.00");
  });

  it("CR-03: una venta devuelta por completo no cuenta", () => {
    const c = comprasDelCliente([venta({ fecha: hace(10), total: "80.00", devuelto: "80.00" })]);
    expect(c).toHaveLength(0);
    expect(indicadoresCliente(c, CORTE).numeroCompras).toBe(0);
    expect(indicadoresCliente(c, CORTE).ticketPromedio).toBeNull();
    expect(segmentoCliente(c, CORTE, P, true)).toBe("sin_compras");
  });

  it("CR-04: una venta anulada no cuenta", () => {
    expect(comprasDelCliente([venta({ fecha: hace(10), anulada: true })])).toHaveLength(0);
  });

  it("CR-06: el envío pagado cuenta en el total", () => {
    const c = comprasDelCliente([venta({ fecha: hace(3), total: "99.90", canal: "web" })]);
    expect(indicadoresCliente(c, CORTE).totalComprado).toBe("99.90");
  });

  it("CR-07: tienda principal en empate: la de la compra más reciente", () => {
    const c = comprasDelCliente([
      venta({ fecha: hace(60), localId: "surco" }),
      venta({ fecha: hace(50), localId: "surco" }),
      venta({ fecha: hace(40), localId: "surco" }),
      venta({ fecha: hace(30), localId: "san-miguel" }),
      venta({ fecha: hace(20), localId: "san-miguel" }),
      venta({ fecha: hace(10), localId: "san-miguel" }),
    ]);
    expect(indicadoresCliente(c, CORTE).localPrincipal).toBe("san-miguel");
  });

  it("canal principal: el de más compras; los canales de mensaje van por separado", () => {
    const c = comprasDelCliente([
      venta({ fecha: hace(30), canal: "whatsapp" }),
      venta({ fecha: hace(20), canal: "whatsapp" }),
      venta({ fecha: hace(10), canal: "instagram" }),
    ]);
    expect(indicadoresCliente(c, CORTE).canalPrincipal).toBe("whatsapp");
  });

  it("CR-08: tallas por unidades netas; empate a la más reciente; neto 0 no aparece", () => {
    const l = (talla: string, unidades: number, dias: number): LineaHabito => ({
      fecha: hace(dias),
      categoria: "Polos",
      marca: "Nike",
      talla,
      unidadesNetas: unidades,
      esServicio: false,
    });
    const h = loQueSueleComprar(
      [l("M", 5, 40), l("L", 5, 5), l("S", 1, 20), l("XL", 0, 15)],
      CORTE,
    );
    expect(h.tallas).toEqual(["L", "M", "S"]);
    expect(h.categorias).toEqual(["Polos"]);
  });

  it("CR-09: lo comprado hace más de 24 meses no cuenta; el envío tampoco", () => {
    const h = loQueSueleComprar(
      [
        {
          fecha: hace(25 * 31),
          categoria: "Zapatillas",
          marca: "Adidas",
          talla: "42",
          unidadesNetas: 3,
          esServicio: false,
        },
        {
          fecha: hace(2),
          categoria: null,
          marca: null,
          talla: null,
          unidadesNetas: 1,
          esServicio: true,
        },
      ],
      CORTE,
    );
    expect(h).toEqual({ categorias: [], marcas: [], tallas: [] });
  });

  it("CR-10: ticket promedio a 2 decimales", () => {
    const c = comprasDelCliente([
      venta({ fecha: hace(30), total: "40.00" }),
      venta({ fecha: hace(20), total: "30.00" }),
      venta({ fecha: hace(10), total: "30.00" }),
    ]);
    expect(indicadoresCliente(c, CORTE).ticketPromedio).toBe("33.33");
  });
});

describe("segmentos en el límite (CR-11 a CR-25)", () => {
  const casos: [string, number[], string][] = [
    ["CR-11", [59], "nuevo"],
    ["CR-12", [60], "ocasional"],
    ["CR-13", [40, 20, 5], "nuevo"],
    ["CR-14", [200, 150, 89], "frecuente"],
    ["CR-15", [200, 150, 90], "en_riesgo"],
    ["CR-16", [300, 250, 180], "en_riesgo"],
    ["CR-17", [300, 250, 181], "dormido"],
    ["CR-18", [400, 181], "dormido"],
    ["CR-19", [181], "ocasional"],
    ["CR-20", [500, 200, 120], "ocasional"],
    ["CR-21", [100, 30], "ocasional"],
  ];
  for (const [n, dias, esperado] of casos) {
    it(`${n}: compras hace ${dias.join(", ")} días → ${esperado}`, () => {
      expect(segmentoCliente(compras(...dias), CORTE, P, true)).toBe(esperado);
    });
  }

  it("CR-22: ficha activa sin compras", () => {
    expect(segmentoCliente([], CORTE, P, true)).toBe("sin_compras");
  });

  it("CR-23: ficha desactivada no se segmenta", () => {
    expect(segmentoCliente(compras(30, 20, 10, 5, 1), CORTE, P, false)).toBeNull();
  });

  it("CR-24: usa el parámetro vigente a la fecha de corte", () => {
    const historial = [
      { ...P, vigenteDesde: new Date("2026-01-01T05:00:00Z") },
      { ...P, nuevoDias: 90, vigenteDesde: new Date("2026-12-01T05:00:00Z") },
    ];
    const c = compras(70);
    expect(segmentoCliente(c, CORTE, parametrosVigentes(historial, CORTE), true)).toBe("nuevo");
    const corteAnterior = new Date("2026-11-30T17:00:00Z");
    const c2 = comprasDelCliente([
      venta({ fecha: new Date(corteAnterior.getTime() - 70 * DIA_MS) }),
    ]);
    expect(
      segmentoCliente(c2, corteAnterior, parametrosVigentes(historial, corteAnterior), true),
    ).toBe("ocasional");
  });

  it("CR-25: parámetros inválidos no se guardan", () => {
    const malo: ParametrosCrm = { ...P, nuevoDias: 120 };
    expect(() => validarParametrosCrm(malo)).toThrow(ErrorDeNegocio);
    expect(() => validarParametrosCrm({ ...P, riesgoMinCompras: 1 })).toThrow(ErrorDeNegocio);
    expect(() => validarParametrosCrm({ ...P, dormidoDias: 400 })).toThrow(ErrorDeNegocio);
    expect(() => validarParametrosCrm({ ...P, contactoPausaDias: 0 })).toThrow(ErrorDeNegocio);
    expect(() => validarParametrosCrm({ ...P, nuevoDias: 1.5 })).toThrow(ErrorDeNegocio);
    expect(() => validarParametrosCrm(P)).not.toThrow();
  });
});

describe("lista para contactar (CR-26 a CR-34)", () => {
  it("CR-26: enlace de WhatsApp con el primer nombre y la tienda", () => {
    const texto = mensajeWhatsapp(P.plantillas, "en_riesgo", {
      nombre: "ROSA MARIA QUISPE",
      tienda: "San Miguel",
    });
    expect(texto.startsWith("Hola Rosa, te saludamos de Aspire.")).toBe(true);
    expect(texto).toContain("San Miguel");
    const enlace = enlaceWhatsapp("987 654 321", texto);
    expect(enlace).toBe(`https://wa.me/51987654321?text=${encodeURIComponent(texto)}`);
  });

  it("CR-28: teléfono con +, paréntesis y guiones", () => {
    expect(telefonoWhatsapp("+51 (987) 654-321")).toBe("51987654321");
    expect(telefonoWhatsapp("51987654321")).toBe("51987654321");
  });

  it("CR-29: un fijo o un número incompleto no sirve", () => {
    expect(telefonoWhatsapp("01 4567890")).toBeNull();
    expect(telefonoWhatsapp("98765432")).toBeNull();
    expect(telefonoWhatsapp(null)).toBeNull();
    expect(enlaceWhatsapp("01 4567890", "hola")).toBeNull();
  });

  it("CR-30: pausa de 30 días desde el último contacto", () => {
    expect(enPausaDeContacto(hace(29), CORTE, 30)).toBe(true);
    expect(enPausaDeContacto(hace(30), CORTE, 30)).toBe(false);
    expect(enPausaDeContacto(null, CORTE, 30)).toBe(false);
  });

  it("CR-33: la nota pasa de 300 caracteres", () => {
    expect(() =>
      validarResultadoContacto({ resultado: "respondio", nota: "a".repeat(301) }),
    ).toThrow(ErrorDeNegocio);
    expect(validarResultadoContacto({ resultado: "respondio", nota: "  " })).toEqual({
      resultado: "respondio",
      nota: null,
    });
    expect(() => validarResultadoContacto({ resultado: "otro" as never, nota: null })).toThrow(
      ErrorDeNegocio,
    );
  });

  it("CR-34: orden por segmento y luego por total comprado", () => {
    const filas = [
      { id: "dormido", segmento: "dormido" as const, totalComprado: "2000.00" },
      { id: "riesgo-300", segmento: "en_riesgo" as const, totalComprado: "300.00" },
      { id: "riesgo-900", segmento: "en_riesgo" as const, totalComprado: "900.00" },
    ];
    expect(ordenarParaContactar(filas).map((f) => f.id)).toEqual([
      "riesgo-900",
      "riesgo-300",
      "dormido",
    ]);
  });
});

describe("alcance de la encargada (CR-P1) y empresas (regla 16)", () => {
  it("CR-35: tienda principal suya, o compró en su tienda en 365 días", () => {
    const soloSurco = comprasDelCliente([
      venta({ fecha: hace(100), localId: "surco" }),
      venta({ fecha: hace(50), localId: "surco" }),
    ]);
    expect(clienteEnAlcance(soloSurco, ["san-miguel"], CORTE)).toBe(false);
    expect(clienteEnAlcance(soloSurco, ["surco"], CORTE)).toBe(true);
    expect(clienteEnAlcance(soloSurco, "todos", CORTE)).toBe(true);
    const mixta = comprasDelCliente([
      ...[90, 80, 70].map((d) => venta({ fecha: hace(d), localId: "surco" })),
      venta({ fecha: hace(365), localId: "san-miguel" }),
    ]);
    expect(clienteEnAlcance(mixta, ["san-miguel"], CORTE)).toBe(true);
    const vieja = comprasDelCliente([
      ...[90, 80, 70].map((d) => venta({ fecha: hace(d), localId: "surco" })),
      venta({ fecha: hace(366), localId: "san-miguel" }),
    ]);
    expect(clienteEnAlcance(vieja, ["san-miguel"], CORTE)).toBe(false);
  });

  it("RUC 20 es empresa; RUC 10 y DNI son personas", () => {
    expect(esEmpresa("6", "20123456789")).toBe(true);
    expect(esEmpresa("6", "10456789012")).toBe(false);
    expect(esEmpresa("1", "20123456")).toBe(false);
  });
});
