import { describe, expect, it } from "vitest";
import {
  armarLote,
  debeEmitirDisponibilidad,
  disponibleWeb,
  nivelDeDisponible,
  planDeReintento,
  resultadoDeEnvio,
} from "./reglas";

// Reglas puras de la frontera con la tienda (docs/modulos/tienda.md, secciones 4.5 y 4.6).

describe("disponibleWeb (sección 4.6)", () => {
  const central = (disponible: number) => ({ tipo: "central" as const, disponible });
  const tienda = (disponible: number) => ({ tipo: "tienda" as const, disponible });

  it("ejemplo de la spec: central 0, tienda 1 con 2 pares y tienda 2 con 1 par → 1", () => {
    expect(disponibleWeb([central(0), tienda(2), tienda(1)], 1)).toBe(1);
  });

  it("una tienda con 1 par no ofrece nada (se guarda la unidad)", () => {
    expect(disponibleWeb([central(0), tienda(1)], 1)).toBe(0);
  });

  it("una tienda con 0 no resta nada", () => {
    expect(disponibleWeb([central(3), tienda(0)], 1)).toBe(3);
  });

  it("el central se ofrece completo y las tiendas dejan su unidad", () => {
    expect(disponibleWeb([central(5), tienda(3), tienda(4)], 1)).toBe(5 + 2 + 3);
  });

  it("la unidad guardada es un parámetro: con 2 una tienda con 3 ofrece 1", () => {
    expect(disponibleWeb([central(0), tienda(3)], 2)).toBe(1);
    expect(disponibleWeb([central(0), tienda(2)], 2)).toBe(0);
  });

  it("con unidad guardada 0 se ofrece todo", () => {
    expect(disponibleWeb([central(1), tienda(2)], 0)).toBe(3);
  });

  it("un disponible negativo (más reservas que existencias) cuenta como 0, no resta", () => {
    expect(disponibleWeb([central(-2), tienda(3)], 1)).toBe(2);
    expect(disponibleWeb([central(4), tienda(-1)], 1)).toBe(4);
  });

  it("sin almacenes es 0", () => {
    expect(disponibleWeb([], 1)).toBe(0);
  });

  it("rechaza cantidades no enteras y una unidad guardada inválida", () => {
    expect(() => disponibleWeb([central(1.5)], 1)).toThrow();
    expect(() => disponibleWeb([central(1)], -1)).toThrow();
    expect(() => disponibleWeb([central(1)], 0.5)).toThrow();
    expect(() => disponibleWeb([central(Number.NaN)], 1)).toThrow();
  });
});

describe("nivelDeDisponible (punto 6)", () => {
  it.each([
    [0, "agotado"],
    [1, "ultimas"],
    [2, "ultimas"],
    [3, "ultimas"],
    [4, "disponible"],
    [5, "disponible"],
    [500, "disponible"],
  ])("%i unidades → %s", (n, nivel) => {
    expect(nivelDeDisponible(n)).toBe(nivel);
  });

  it("un valor negativo se trata como agotado", () => {
    expect(nivelDeDisponible(-3)).toBe("agotado");
  });

  it("rechaza lo que no es un entero", () => {
    expect(() => nivelDeDisponible(2.5)).toThrow();
    expect(() => nivelDeDisponible(Number.NaN)).toThrow();
  });
});

describe("debeEmitirDisponibilidad (solo cuando cambia el nivel)", () => {
  it("la primera vez (sin nivel anterior) emite", () => {
    expect(debeEmitirDisponibilidad(null, "disponible")).toBe(true);
    expect(debeEmitirDisponibilidad(null, "agotado")).toBe(true);
  });

  it("un cambio de cantidad que no cambia el nivel no emite (10 → 7 unidades)", () => {
    const antes = nivelDeDisponible(10);
    const despues = nivelDeDisponible(7);
    expect(debeEmitirDisponibilidad(antes, despues)).toBe(false);
  });

  it.each([
    ["disponible", "ultimas"],
    ["ultimas", "agotado"],
    ["agotado", "disponible"],
    ["ultimas", "disponible"],
  ] as const)("de %s a %s emite", (antes, despues) => {
    expect(debeEmitirDisponibilidad(antes, despues)).toBe(true);
  });

  it("igual nivel no emite", () => {
    expect(debeEmitirDisponibilidad("ultimas", "ultimas")).toBe(false);
  });
});

describe("resultadoDeEnvio (sección 4.4 y 4.5)", () => {
  it.each([200, 201, 204])("%i → enviado", (estado) => {
    expect(resultadoDeEnvio(estado)).toBe("enviado");
  });

  it("422 (no pasó el esquema) → fallido sin reintentar", () => {
    expect(resultadoDeEnvio(422)).toBe("fallido");
  });

  it.each([500, 502, 503, 504])("%i → reintentar", (estado) => {
    expect(resultadoDeEnvio(estado)).toBe("reintentar");
  });

  it("sin respuesta (la tienda no contesta o se cortó la red) → reintentar", () => {
    expect(resultadoDeEnvio(null)).toBe("reintentar");
  });

  it.each([400, 401, 403, 404, 408, 429])(
    "%i → reintentar (puede arreglarse del lado de la tienda; a las 24 h queda fallido)",
    (estado) => {
      expect(resultadoDeEnvio(estado)).toBe("reintentar");
    },
  );
});

describe("planDeReintento (sección 4.5)", () => {
  const creado = new Date("2026-12-01T10:00:00.000Z");
  const minutos = (n: number) => n * 60_000;
  const en = (ahora: Date, ms: number) => new Date(ahora.getTime() + ms);

  it.each([
    [1, 1],
    [2, 5],
    [3, 15],
    [4, 60],
    [5, 360],
    [6, 360],
    [9, 360],
  ])("tras el intento %i espera %i minutos", (intentos, espera) => {
    const ahora = en(creado, minutos(10));
    expect(planDeReintento({ intentos, creadoEn: creado, ahora })).toEqual({
      accion: "reintentar",
      proximoEn: en(ahora, minutos(espera)),
    });
  });

  it("el último reintento posible cae justo a las 24 h de creado el evento", () => {
    const ahora = en(creado, minutos(18 * 60)); // +6 h = 24 h exactas
    expect(planDeReintento({ intentos: 7, creadoEn: creado, ahora })).toEqual({
      accion: "reintentar",
      proximoEn: en(creado, minutos(24 * 60)),
    });
  });

  it("si el próximo intento pasaría de las 24 h, queda fallido", () => {
    const ahora = en(creado, minutos(18 * 60 + 1)); // +6 h = 24 h y 1 min
    expect(planDeReintento({ intentos: 7, creadoEn: creado, ahora })).toEqual({
      accion: "fallido",
    });
  });

  it("pasadas las 24 h queda fallido aunque sea un intento temprano", () => {
    const ahora = en(creado, minutos(25 * 60));
    expect(planDeReintento({ intentos: 1, creadoEn: creado, ahora })).toEqual({
      accion: "fallido",
    });
  });

  it("rechaza un número de intentos que no es un entero positivo", () => {
    expect(() => planDeReintento({ intentos: 0, creadoEn: creado, ahora: creado })).toThrow();
    expect(() => planDeReintento({ intentos: 1.5, creadoEn: creado, ahora: creado })).toThrow();
  });
});

describe("armarLote (sección 4.5)", () => {
  const ev = (id: string, tipo: string, entidadId: string, version: string) => ({
    id,
    tipo,
    entidadId,
    version,
  });

  it("envía en orden de version, comparando como número y no como texto", () => {
    const lote = armarLote([
      ev("a", "precio", "s1", "10"),
      ev("b", "precio", "s2", "9"),
      ev("c", "marca", "m1", "100"),
    ]);
    expect(lote.enviar.map((e) => e.id)).toEqual(["b", "a", "c"]);
    expect(lote.reemplazar).toEqual([]);
  });

  it("de varios cambios de la misma entidad solo envía el de mayor version", () => {
    const lote = armarLote([
      ev("a", "precio", "s1", "9"),
      ev("b", "precio", "s1", "10"),
      ev("c", "precio", "s1", "11"),
    ]);
    expect(lote.enviar.map((e) => e.id)).toEqual(["c"]);
    expect([...lote.reemplazar].sort()).toEqual(["a", "b"]);
  });

  it("'9' y '10': el de version 10 es el último, aunque como texto '9' sea mayor", () => {
    const lote = armarLote([ev("a", "precio", "s1", "9"), ev("b", "precio", "s1", "10")]);
    expect(lote.enviar.map((e) => e.id)).toEqual(["b"]);
    expect(lote.reemplazar).toEqual(["a"]);
  });

  it("entidades distintas no se reemplazan entre sí", () => {
    const lote = armarLote([ev("a", "precio", "s1", "1"), ev("b", "precio", "s2", "2")]);
    expect(lote.enviar).toHaveLength(2);
    expect(lote.reemplazar).toEqual([]);
  });

  it("el mismo id con otro tipo (precio y disponibilidad del mismo SKU) no se reemplazan", () => {
    const lote = armarLote([ev("a", "precio", "s1", "1"), ev("b", "disponibilidad", "s1", "2")]);
    expect(lote.enviar.map((e) => e.id)).toEqual(["a", "b"]);
    expect(lote.reemplazar).toEqual([]);
  });

  it("un lote tiene como máximo 100 eventos (el resto queda para el siguiente), los más antiguos primero", () => {
    const muchos = Array.from({ length: 150 }, (_, i) =>
      ev(`e${String(i)}`, "precio", `s${String(i)}`, String(i + 1)),
    );
    const lote = armarLote(muchos);
    expect(lote.enviar).toHaveLength(100);
    expect(lote.enviar[0]?.id).toBe("e0");
    expect(lote.enviar[99]?.id).toBe("e99");
  });

  it("el límite del lote se puede cambiar", () => {
    const muchos = Array.from({ length: 5 }, (_, i) =>
      ev(`e${String(i)}`, "precio", `s${String(i)}`, String(i + 1)),
    );
    expect(armarLote(muchos, 2).enviar).toHaveLength(2);
  });

  it("un reemplazado no cuenta para el límite del lote", () => {
    const lote = armarLote(
      [ev("a", "precio", "s1", "1"), ev("b", "precio", "s1", "2"), ev("c", "precio", "s2", "3")],
      2,
    );
    expect(lote.enviar.map((e) => e.id)).toEqual(["b", "c"]);
    expect(lote.reemplazar).toEqual(["a"]);
  });

  it("sin pendientes no hay nada que enviar", () => {
    expect(armarLote([])).toEqual({ enviar: [], reemplazar: [] });
  });

  it("rechaza una version que no es un entero como texto", () => {
    expect(() => armarLote([ev("a", "precio", "s1", "1x")])).toThrow();
  });
});
