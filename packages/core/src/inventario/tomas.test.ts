import { describe, expect, it } from "vitest";
import {
  cerrarConteo,
  cerrarToma,
  estaEnAlcance,
  MAX_CANTIDAD_LECTURA,
  validarAperturaToma,
  validarLectura,
  type AlcanceToma,
  type PedidoLectura,
  type ResultadoConteo,
  type SkuEnToma,
} from ".";

// docs/modulos/inventario.md, sección 7.
const FUTBOL = "cat-futbol";
const PELOTAS = "cat-futbol-pelotas"; // hija de Fútbol
const BOX = "cat-box";
const NIKE = "marca-nike";
const EVERLAST = "marca-everlast";

const PELOTA: SkuEnToma = { id: "sku-pelota-t5", categoriaIds: [PELOTAS, FUTBOL], marcaId: NIKE };
const CANILLERA: SkuEnToma = { id: "sku-canillera-m", categoriaIds: [FUTBOL], marcaId: null };
const GUANTE: SkuEnToma = { id: "sku-guante-10oz", categoriaIds: [BOX], marcaId: EVERLAST };

const SOLO_FUTBOL: AlcanceToma = { categoriaIds: [FUTBOL], marcaIds: [] };

describe("validarAperturaToma", () => {
  it("limpia los nombres de las zonas", () => {
    expect(
      validarAperturaToma({
        tipo: "completa",
        alcance: null,
        zonas: ["  Pared fútbol ", "Vitrina", "Trastienda"],
        hayTomaAbierta: false,
      }),
    ).toEqual(["Pared fútbol", "Vitrina", "Trastienda"]);
  });

  it("un almacén tiene a lo más una toma abierta", () => {
    expect(() =>
      validarAperturaToma({
        tipo: "completa",
        alcance: null,
        zonas: ["Vitrina"],
        hayTomaAbierta: true,
      }),
    ).toThrow(expect.objectContaining({ codigo: "TOMA_ABIERTA" }));
  });

  it("la cíclica exige alcance; la completa y la inicial cuentan todo", () => {
    const base = { zonas: ["Vitrina"], hayTomaAbierta: false };
    expect(() => validarAperturaToma({ ...base, tipo: "ciclica", alcance: null })).toThrow(
      expect.objectContaining({ codigo: "ALCANCE_REQUERIDO" }),
    );
    expect(() =>
      validarAperturaToma({
        ...base,
        tipo: "ciclica",
        alcance: { categoriaIds: [], marcaIds: [] },
      }),
    ).toThrow(expect.objectContaining({ codigo: "ALCANCE_REQUERIDO" }));
    expect(() => validarAperturaToma({ ...base, tipo: "completa", alcance: SOLO_FUTBOL })).toThrow(
      expect.objectContaining({ codigo: "ALCANCE_NO_APLICA" }),
    );
    expect(() => validarAperturaToma({ ...base, tipo: "inicial", alcance: SOLO_FUTBOL })).toThrow(
      expect.objectContaining({ codigo: "ALCANCE_NO_APLICA" }),
    );
  });

  it("rechaza tomas sin zonas, zonas vacías, muy largas o repetidas", () => {
    const base = { tipo: "completa" as const, alcance: null, hayTomaAbierta: false };
    expect(() => validarAperturaToma({ ...base, zonas: [] })).toThrow(
      expect.objectContaining({ codigo: "SIN_ZONAS" }),
    );
    expect(() => validarAperturaToma({ ...base, zonas: ["  "] })).toThrow(
      expect.objectContaining({ codigo: "ZONA_INVALIDA" }),
    );
    expect(() => validarAperturaToma({ ...base, zonas: ["x".repeat(41)] })).toThrow(
      expect.objectContaining({ codigo: "ZONA_INVALIDA" }),
    );
    expect(() => validarAperturaToma({ ...base, zonas: ["Vitrina", " vitrina"] })).toThrow(
      expect.objectContaining({ codigo: "ZONA_REPETIDA" }),
    );
  });
});

describe("estaEnAlcance", () => {
  it("sin alcance entra todo", () => {
    expect(estaEnAlcance(GUANTE, null)).toBe(true);
  });

  it("la categoría padre incluye a sus hijas", () => {
    expect(estaEnAlcance(PELOTA, SOLO_FUTBOL)).toBe(true);
    expect(estaEnAlcance(CANILLERA, SOLO_FUTBOL)).toBe(true);
    expect(estaEnAlcance(GUANTE, SOLO_FUTBOL)).toBe(false);
  });

  it("entra si es de cualquiera de las categorías o de las marcas", () => {
    const alcance = { categoriaIds: [BOX], marcaIds: [NIKE] };
    expect(estaEnAlcance(GUANTE, alcance)).toBe(true);
    expect(estaEnAlcance(PELOTA, alcance)).toBe(true);
    expect(estaEnAlcance(CANILLERA, alcance)).toBe(false);
  });
});

describe("validarLectura", () => {
  const base: PedidoLectura = {
    sku: PELOTA,
    cantidad: 1,
    alcance: SOLO_FUTBOL,
    ronda: "conteo",
    skusEnRecuento: new Set(),
  };

  it("acepta un SKU del alcance, de 1 en 1 o con cantidad escrita", () => {
    expect(() => validarLectura(base)).not.toThrow();
    expect(() => validarLectura({ ...base, cantidad: 12 })).not.toThrow();
    expect(() => validarLectura({ ...base, cantidad: MAX_CANTIDAD_LECTURA })).not.toThrow();
  });

  it.each([
    ["código que no existe", { sku: null }, "CODIGO_DESCONOCIDO"],
    ["SKU fuera del alcance", { sku: GUANTE }, "FUERA_DE_ALCANCE"],
    ["cantidad cero", { cantidad: 0 }, "CANTIDAD_INVALIDA"],
    ["cantidad no entera", { cantidad: 1.5 }, "CANTIDAD_INVALIDA"],
    // Un EAN-13 escaneado por error en el campo de cantidad.
    ["cantidad absurda", { cantidad: MAX_CANTIDAD_LECTURA + 1 }, "CANTIDAD_INVALIDA"],
  ] as const)("rechaza %s", (_caso, cambio, codigo) => {
    expect(() => validarLectura({ ...base, ...cambio })).toThrow(
      expect.objectContaining({ codigo }),
    );
  });

  it("en el recuento solo se leen los SKUs que lo requieren", () => {
    const recuento = {
      ...base,
      ronda: "recuento" as const,
      skusEnRecuento: new Set([CANILLERA.id]),
    };
    expect(() => validarLectura({ ...recuento, sku: CANILLERA })).not.toThrow();
    expect(() => validarLectura({ ...recuento, sku: PELOTA })).toThrow(
      expect.objectContaining({ codigo: "NO_REQUIERE_RECUENTO" }),
    );
  });
});

describe("cerrarConteo", () => {
  const zonasContadas = [
    { nombre: "Pared fútbol", estado: "contada" as const },
    { nombre: "Trastienda", estado: "contada" as const },
  ];

  it("suma las zonas, cuenta como 0 lo no escaneado y manda a recuento lo que no cuadra", () => {
    expect(
      cerrarConteo({
        tipo: "completa",
        zonas: zonasContadas,
        sistema: new Map([
          [PELOTA.id, 8],
          [CANILLERA.id, 3],
          [GUANTE.id, 2],
        ]),
        lecturas: [
          // La pelota está en dos zonas: 5 en la pared y 3 en la trastienda.
          { skuId: PELOTA.id, cantidad: 5 },
          { skuId: GUANTE.id, cantidad: 1 },
          { skuId: PELOTA.id, cantidad: 3 },
          { skuId: GUANTE.id, cantidad: 1 },
          { skuId: GUANTE.id, cantidad: 1 },
          // Un SKU sin stock en el sistema que sí estaba en la tienda.
          { skuId: "sku-short-m", cantidad: 1 },
        ],
        movidos: new Set(),
      }),
    ).toEqual([
      { skuId: CANILLERA.id, sistema: 3, conteo: 0, movido: false, requiereRecuento: true },
      { skuId: GUANTE.id, sistema: 2, conteo: 3, movido: false, requiereRecuento: true },
      { skuId: PELOTA.id, sistema: 8, conteo: 8, movido: false, requiereRecuento: false },
      { skuId: "sku-short-m", sistema: 0, conteo: 1, movido: false, requiereRecuento: true },
    ]);
  });

  it("un SKU que se movió durante la toma va a recuento aunque cuadre", () => {
    const [resultado] = cerrarConteo({
      tipo: "ciclica",
      zonas: zonasContadas,
      sistema: new Map([[PELOTA.id, 8]]),
      lecturas: [{ skuId: PELOTA.id, cantidad: 8 }],
      movidos: new Set([PELOTA.id]),
    });
    expect(resultado).toEqual({
      skuId: PELOTA.id,
      sistema: 8,
      conteo: 8,
      movido: true,
      requiereRecuento: true,
    });
  });

  it("en la toma inicial no hay recuento: el sistema está vacío", () => {
    expect(
      cerrarConteo({
        tipo: "inicial",
        zonas: zonasContadas,
        sistema: new Map(),
        lecturas: [{ skuId: PELOTA.id, cantidad: 8 }],
        movidos: new Set(),
      }),
    ).toEqual([
      { skuId: PELOTA.id, sistema: 0, conteo: 8, movido: false, requiereRecuento: false },
    ]);
  });

  it("no se cierra con zonas sin contar: las nombra", () => {
    expect(() =>
      cerrarConteo({
        tipo: "completa",
        zonas: [...zonasContadas, { nombre: "Vitrina", estado: "pendiente" }],
        sistema: new Map(),
        lecturas: [],
        movidos: new Set(),
      }),
    ).toThrow(expect.objectContaining({ codigo: "ZONAS_PENDIENTES", zonas: ["Vitrina"] }));
  });
});

describe("cerrarToma", () => {
  function resultado(extra: Partial<ResultadoConteo> & { skuId: string }): ResultadoConteo {
    return { sistema: 0, conteo: 0, movido: false, requiereRecuento: false, ...extra };
  }

  const resultados = [
    resultado({ skuId: CANILLERA.id, sistema: 3, conteo: 0, requiereRecuento: true }),
    resultado({ skuId: GUANTE.id, sistema: 2, conteo: 3, requiereRecuento: true }),
    resultado({ skuId: PELOTA.id, sistema: 8, conteo: 8 }),
  ];

  it("manda el recuento; lo que no se reescaneó cuenta como 0", () => {
    const cierre = cerrarToma({
      tipo: "completa",
      resultados,
      // Las canilleras estaban en otra repisa; los guantes se volvieron a contar y son 2.
      lecturasRecuento: [
        { skuId: CANILLERA.id, cantidad: 3 },
        { skuId: GUANTE.id, cantidad: 2 },
      ],
      recuentoTerminado: true,
    });
    expect(cierre.resultados.map((r) => [r.skuId, r.recuento, r.final])).toEqual([
      [CANILLERA.id, 3, 3],
      [GUANTE.id, 2, 2],
      [PELOTA.id, null, 8],
    ]);
    // Todo cuadró tras el recuento: no hace falta ajuste.
    expect(cierre.lineasConteo).toEqual([]);
  });

  it("arma el ajuste con lo que no cuadra tras el recuento", () => {
    const cierre = cerrarToma({
      tipo: "completa",
      resultados,
      lecturasRecuento: [{ skuId: GUANTE.id, cantidad: 3 }],
      recuentoTerminado: true,
    });
    expect(cierre.lineasConteo).toEqual([
      { skuId: CANILLERA.id, cantidadContada: 0 },
      { skuId: GUANTE.id, cantidadContada: 3 },
    ]);
    expect(cierre.lineasInicial).toEqual([]);
  });

  it("un SKU que se movió va al ajuste aunque cuadre: se compara al aprobar", () => {
    const cierre = cerrarToma({
      tipo: "ciclica",
      resultados: [
        resultado({
          skuId: PELOTA.id,
          sistema: 8,
          conteo: 8,
          movido: true,
          requiereRecuento: true,
        }),
      ],
      lecturasRecuento: [{ skuId: PELOTA.id, cantidad: 8 }],
      recuentoTerminado: true,
    });
    expect(cierre.lineasConteo).toEqual([{ skuId: PELOTA.id, cantidadContada: 8 }]);
  });

  it("no se cierra con el recuento pendiente", () => {
    expect(() =>
      cerrarToma({ tipo: "completa", resultados, lecturasRecuento: [], recuentoTerminado: false }),
    ).toThrow(expect.objectContaining({ codigo: "RECUENTO_PENDIENTE" }));
  });

  it("sin nada que recontar se cierra directo", () => {
    expect(
      cerrarToma({
        tipo: "completa",
        resultados: [resultado({ skuId: PELOTA.id, sistema: 8, conteo: 8 })],
        lecturasRecuento: [],
        recuentoTerminado: false,
      }).lineasConteo,
    ).toEqual([]);
  });

  it("la toma inicial arma el inventario inicial con lo contado, sin los ceros", () => {
    const cierre = cerrarToma({
      tipo: "inicial",
      resultados: [
        resultado({ skuId: PELOTA.id, conteo: 8 }),
        resultado({ skuId: GUANTE.id, conteo: 0 }),
      ],
      lecturasRecuento: [],
      recuentoTerminado: false,
    });
    expect(cierre.lineasInicial).toEqual([{ skuId: PELOTA.id, cantidad: 8 }]);
    expect(cierre.lineasConteo).toEqual([]);
  });
});
