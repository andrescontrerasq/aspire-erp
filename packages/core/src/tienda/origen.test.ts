// Reglas puras de la W1c2 (docs/modulos/tienda.md, secciones 4.6, 5.2, 5.3 y 8, y punto 5 de la
// sección 14): de qué almacén sale un pedido web y cómo se pagina la instantánea.
// Estas pruebas son la especificación: se aprueban antes de escribir el código.
import { describe, expect, it } from "vitest";
import {
  agruparLineas,
  decodificarCursor,
  elegirOrigenDelPedido,
  recojoPorTienda,
  type AlmacenParaPedido,
} from "./origen";

const A = "00000000-0000-4000-8000-0000000000a1"; // SKU a
const B = "00000000-0000-4000-8000-0000000000b2"; // SKU b

/** `disponible` = existencia − reservas activas, por SKU. */
function almacen(
  id: string,
  tipo: "central" | "tienda",
  disponible: Record<string, number>,
): AlmacenParaPedido {
  return { almacenId: id, tipo, disponiblePorSku: new Map(Object.entries(disponible)) };
}

const central = (d: Record<string, number>) => almacen("central", "central", d);
const tienda1 = (d: Record<string, number>) => almacen("t1", "tienda", d);
const tienda2 = (d: Record<string, number>) => almacen("t2", "tienda", d);

describe("elegirOrigenDelPedido (despacho)", () => {
  it("el central primero si tiene todo el pedido", () => {
    const r = elegirOrigenDelPedido(
      [{ skuId: A, cantidad: 2 }],
      [tienda1({ [A]: 50 }), central({ [A]: 2 })],
      1,
    );
    expect(r).toEqual({ ok: true, almacenId: "central" });
  });

  it("el central sin una línea y una tienda con todo → la tienda", () => {
    const r = elegirOrigenDelPedido(
      [
        { skuId: A, cantidad: 1 },
        { skuId: B, cantidad: 1 },
      ],
      [central({ [A]: 5, [B]: 0 }), tienda1({ [A]: 3, [B]: 3 })],
      1,
    );
    expect(r).toEqual({ ok: true, almacenId: "t1" });
  });

  it("dos tiendas que alcanzan → la que ofrece más unidades del pedido", () => {
    const r = elegirOrigenDelPedido(
      [
        { skuId: A, cantidad: 1 },
        { skuId: B, cantidad: 1 },
      ],
      [central({}), tienda1({ [A]: 3, [B]: 3 }), tienda2({ [A]: 5, [B]: 4 })],
      1,
    );
    expect(r).toEqual({ ok: true, almacenId: "t2" });
  });

  it("empate entre tiendas → la de menor id (resultado estable)", () => {
    const r = elegirOrigenDelPedido(
      [{ skuId: A, cantidad: 1 }],
      [tienda2({ [A]: 4 }), tienda1({ [A]: 4 })],
      1,
    );
    expect(r).toEqual({ ok: true, almacenId: "t1" });
  });

  it("nadie tiene todo pero entre todos alcanza → sin_almacen_unico", () => {
    const r = elegirOrigenDelPedido(
      [
        { skuId: A, cantidad: 1 },
        { skuId: B, cantidad: 1 },
      ],
      [central({ [A]: 2, [B]: 0 }), tienda1({ [A]: 0, [B]: 3 })],
      1,
    );
    expect(r).toEqual({ ok: false, motivo: "sin_almacen_unico" });
  });

  it("una línea que ningún almacén cubre → sin_stock", () => {
    const r = elegirOrigenDelPedido(
      [
        { skuId: A, cantidad: 1 },
        { skuId: B, cantidad: 9 },
      ],
      [central({ [A]: 2, [B]: 4 }), tienda1({ [A]: 0, [B]: 4 })],
      1,
    );
    expect(r).toEqual({ ok: false, motivo: "sin_stock" });
  });

  it("la unidad guardada de la tienda no se vende: con 1 y guardada 1 no alcanza", () => {
    const r = elegirOrigenDelPedido([{ skuId: A, cantidad: 1 }], [tienda1({ [A]: 1 })], 1);
    expect(r).toEqual({ ok: false, motivo: "sin_stock" });
  });

  it("la unidad guardada: con 2 y guardada 1 alcanza para 1 y no para 2", () => {
    const hay = (cantidad: number) =>
      elegirOrigenDelPedido([{ skuId: A, cantidad }], [tienda1({ [A]: 2 })], 1);
    expect(hay(1)).toEqual({ ok: true, almacenId: "t1" });
    expect(hay(2)).toEqual({ ok: false, motivo: "sin_stock" });
  });

  it("el central no guarda ninguna unidad", () => {
    const r = elegirOrigenDelPedido([{ skuId: A, cantidad: 1 }], [central({ [A]: 1 })], 1);
    expect(r).toEqual({ ok: true, almacenId: "central" });
  });

  it("el mismo SKU en dos líneas se suma", () => {
    const r = elegirOrigenDelPedido(
      [
        { skuId: A, cantidad: 2 },
        { skuId: A, cantidad: 2 },
      ],
      [central({ [A]: 3 }), tienda1({ [A]: 6 })],
      1,
    );
    expect(r).toEqual({ ok: true, almacenId: "t1" });
  });

  it("un disponible negativo cuenta como 0", () => {
    const r = elegirOrigenDelPedido([{ skuId: A, cantidad: 1 }], [central({ [A]: -2 })], 1);
    expect(r).toEqual({ ok: false, motivo: "sin_stock" });
  });

  it("un SKU que el almacén no tiene registrado cuenta como 0", () => {
    const r = elegirOrigenDelPedido([{ skuId: B, cantidad: 1 }], [central({ [A]: 9 })], 1);
    expect(r).toEqual({ ok: false, motivo: "sin_stock" });
  });

  it("sin líneas o con una cantidad que no es entera positiva es un error de programación", () => {
    expect(() => elegirOrigenDelPedido([], [central({})], 1)).toThrow();
    expect(() => elegirOrigenDelPedido([{ skuId: A, cantidad: 0 }], [central({})], 1)).toThrow();
    expect(() => elegirOrigenDelPedido([{ skuId: A, cantidad: 1.5 }], [central({})], 1)).toThrow();
  });
});

describe("elegirOrigenDelPedido (recojo)", () => {
  it("sale del almacén del local elegido, aunque el central tenga todo", () => {
    const r = elegirOrigenDelPedido(
      [{ skuId: A, cantidad: 1 }],
      [central({ [A]: 9 }), tienda1({ [A]: 3 })],
      1,
      { soloAlmacenId: "t1" },
    );
    expect(r).toEqual({ ok: true, almacenId: "t1" });
  });

  it("respeta la unidad guardada de esa tienda", () => {
    const r = elegirOrigenDelPedido(
      [{ skuId: A, cantidad: 1 }],
      [central({ [A]: 9 }), tienda1({ [A]: 1 })],
      1,
      { soloAlmacenId: "t1" },
    );
    expect(r).toEqual({ ok: false, motivo: "sin_stock" });
  });

  it("si el almacén elegido no alcanza es sin_stock, nunca sin_almacen_unico", () => {
    const r = elegirOrigenDelPedido(
      [
        { skuId: A, cantidad: 1 },
        { skuId: B, cantidad: 1 },
      ],
      [central({ [A]: 5, [B]: 5 }), tienda1({ [A]: 5, [B]: 0 })],
      1,
      { soloAlmacenId: "t1" },
    );
    expect(r).toEqual({ ok: false, motivo: "sin_stock" });
  });

  it("un almacén que no está en la lista (local sin almacén vendible) es sin_stock", () => {
    const r = elegirOrigenDelPedido([{ skuId: A, cantidad: 1 }], [central({ [A]: 9 })], 1, {
      soloAlmacenId: "t9",
    });
    expect(r).toEqual({ ok: false, motivo: "sin_stock" });
  });
});

describe("agruparLineas", () => {
  it("suma las cantidades del mismo SKU y conserva el orden de aparición", () => {
    expect(
      agruparLineas([
        { skuId: B, cantidad: 1 },
        { skuId: A, cantidad: 2 },
        { skuId: B, cantidad: 3 },
      ]),
    ).toEqual([
      { skuId: B, cantidad: 4 },
      { skuId: A, cantidad: 2 },
    ]);
  });
});

describe("cursor de la instantánea", () => {
  it("sin cursor se empieza desde el principio", () => {
    expect(decodificarCursor(undefined)).toBe("0");
    expect(decodificarCursor(null)).toBe("0");
  });

  it("acepta una versión (entero como texto)", () => {
    expect(decodificarCursor("18342")).toBe("18342");
  });

  it("rechaza lo que no es un entero sin signo", () => {
    for (const malo of ["", "abc", "-1", "1.5", "12 ", "1; drop table outbox"]) {
      expect(() => decodificarCursor(malo)).toThrow();
    }
  });
});

// docs/modulos/recojo-tienda.md, R2: en qué tiendas alcanza el carrito completo (sí o no).
describe("recojoPorTienda", () => {
  const tiendas = [
    { localId: "TDA1", almacenId: "t1" },
    { localId: "TDA2", almacenId: "t2" },
  ];
  const consultar = (
    lineas: { skuId: string; cantidad: number }[],
    almacenes: AlmacenParaPedido[],
    lista = tiendas,
  ) => recojoPorTienda(lineas, lista, almacenes, 1);

  it("RC-17: TDA1 con 2 alcanza para 1; TDA2 con 1 no (es la guardada)", () => {
    const r = consultar(
      [{ skuId: A, cantidad: 1 }],
      [central({ [A]: 9 }), tienda1({ [A]: 2 }), tienda2({ [A]: 1 })],
    );
    expect(r).toEqual([
      { localId: "TDA1", disponible: true },
      { localId: "TDA2", disponible: false },
    ]);
  });

  it("RC-18: pedir 2 con 2 en la tienda no alcanza", () => {
    const r = consultar([{ skuId: A, cantidad: 2 }], [tienda1({ [A]: 2 })]);
    expect(r[0]).toEqual({ localId: "TDA1", disponible: false });
  });

  it("RC-19: 2 en la tienda con 1 reservada (disponible 1) no alcanza", () => {
    const r = consultar([{ skuId: A, cantidad: 1 }], [tienda1({ [A]: 1 })]);
    expect(r[0]?.disponible).toBe(false);
  });

  it("RC-20: tiene una línea pero no la otra", () => {
    const lineas = [
      { skuId: A, cantidad: 1 },
      { skuId: B, cantidad: 1 },
    ];
    expect(consultar(lineas, [tienda1({ [A]: 5 })])[0]?.disponible).toBe(false);
    expect(consultar(lineas, [tienda1({ [A]: 5, [B]: 2 })])[0]?.disponible).toBe(true);
  });

  it("RC-21: solo salen las tiendas de la lista (las activas)", () => {
    const r = consultar(
      [{ skuId: A, cantidad: 1 }],
      [tienda1({ [A]: 5 }), tienda2({ [A]: 5 })],
      [{ localId: "TDA1", almacenId: "t1" }],
    );
    expect(r).toEqual([{ localId: "TDA1", disponible: true }]);
  });

  it("suma las líneas repetidas del mismo SKU", () => {
    const repetidas = [
      { skuId: A, cantidad: 1 },
      { skuId: A, cantidad: 1 },
    ];
    expect(consultar(repetidas, [tienda1({ [A]: 2 })])[0]?.disponible).toBe(false);
  });
});
