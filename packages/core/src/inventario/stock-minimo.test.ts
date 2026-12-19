import { describe, expect, it } from "vitest";
import { ErrorDeNegocio } from "../errores";
import { disponibleDeSku } from "../pedidos/reglas";
import {
  evaluarMinimo,
  skusSinMinimoConVentas,
  sugerirReposicion,
  unidadesEnCamino,
  validarAlmacenParaMinimo,
  validarMinimoMaximo,
  type AlmacenReposicion,
  type SkuReposicion,
} from "./stock-minimo";

// docs/modulos/inventario.md, sección 16.9 (casos aprobados el 2026-12-11). Salvo que se diga
// otra cosa: Tienda 1 con mínimo 5 y máximo 10, nada en camino, sin reservas, el central sin
// mínimo, la Tienda 2 sin mínimo y con 0, y última compra a «Mayorista A» a S/ 25.000000.

const PELOTA = "sku-pelota-5";
const MAYORISTA_A = "proveedor-mayorista-a";
const COMPRA = { proveedorId: MAYORISTA_A, costo: "25.000000" };
const AHORA = new Date("2026-12-13T15:00:00Z");

function central(cambios: Partial<AlmacenReposicion> = {}): AlmacenReposicion {
  return {
    almacenId: "almacen-central",
    nombre: "Almacén central",
    esCentral: true,
    minimo: null,
    maximo: null,
    disponible: 0,
    enCamino: 0,
    ...cambios,
  };
}
function tienda1(cambios: Partial<AlmacenReposicion> = {}): AlmacenReposicion {
  return {
    almacenId: "almacen-tienda-1",
    nombre: "Tienda 1",
    esCentral: false,
    minimo: 5,
    maximo: 10,
    disponible: 0,
    enCamino: 0,
    ...cambios,
  };
}
function tienda2(cambios: Partial<AlmacenReposicion> = {}): AlmacenReposicion {
  return {
    almacenId: "almacen-tienda-2",
    nombre: "Tienda 2",
    esCentral: false,
    minimo: null,
    maximo: null,
    disponible: 0,
    enCamino: 0,
    ...cambios,
  };
}
function pelota(
  almacenes: AlmacenReposicion[],
  cambios: Partial<SkuReposicion> = {},
): SkuReposicion {
  return { skuId: PELOTA, activo: true, almacenes, ultimaCompra: COMPRA, ...cambios };
}

describe("stock mínimo: alerta (16.2)", () => {
  it("caso 1: justo en el mínimo no alerta ni sugiere", () => {
    const t1 = tienda1({ disponible: 5 });
    expect(evaluarMinimo({ ...t1, activo: true })).toMatchObject({ bajoMinimo: false });
    expect(sugerirReposicion([pelota([central(), t1, tienda2()])])).toEqual({
      transferencias: [],
      compras: [],
    });
  });

  it("caso 2: una unidad debajo: faltante 6 y se compran 6 a «Mayorista A»", () => {
    const t1 = tienda1({ disponible: 4 });
    expect(evaluarMinimo({ ...t1, activo: true })).toEqual({
      bajoMinimo: true,
      agotado: false,
      objetivo: 10,
      faltante: 6,
      cubiertoEnCamino: false,
    });
    expect(sugerirReposicion([pelota([central(), t1, tienda2()])])).toEqual({
      transferencias: [],
      compras: [
        {
          proveedorId: MAYORISTA_A,
          lineas: [
            {
              skuId: PELOTA,
              almacenDestinoId: "almacen-tienda-1",
              cantidad: 6,
              costoReferencia: "25.000000",
            },
          ],
        },
      ],
    });
  });

  it("caso 3: con reserva activa, el disponible baja a 4 y alerta con faltante 6", () => {
    const disponible = disponibleDeSku(
      6,
      [{ cantidad: 2, estado: "activa", venceEn: new Date(AHORA.getTime() + 60_000) }],
      AHORA,
    );
    expect(disponible).toBe(4);
    expect(evaluarMinimo({ ...tienda1({ disponible }), activo: true })).toMatchObject({
      bajoMinimo: true,
      faltante: 6,
    });
  });

  it("caso 4: una reserva vencida (aún `activa`) no cuenta: disponible 6, sin alerta", () => {
    const disponible = disponibleDeSku(
      6,
      [{ cantidad: 2, estado: "activa", venceEn: new Date(AHORA.getTime() - 60_000) }],
      AHORA,
    );
    expect(disponible).toBe(6);
    expect(evaluarMinimo({ ...tienda1({ disponible }), activo: true })).toMatchObject({
      bajoMinimo: false,
    });
  });

  it("caso 5: lo enviado en tránsito cubre el faltante: «en camino», sin sugerencia", () => {
    const enCamino = unidadesEnCamino({ transferenciasEnviadas: [7], lineasDeOrden: [] });
    const t1 = tienda1({ disponible: 3, enCamino });
    expect(evaluarMinimo({ ...t1, activo: true })).toEqual({
      bajoMinimo: true,
      agotado: false,
      objetivo: 10,
      faltante: 0,
      cubiertoEnCamino: true,
    });
    expect(sugerirReposicion([pelota([central(), t1, tienda2()])])).toEqual({
      transferencias: [],
      compras: [],
    });
  });

  it("caso 6: lo que viene en camino no cubre: faltante 3 y se compran 3", () => {
    const t1 = tienda1({ disponible: 3, enCamino: 4 });
    expect(evaluarMinimo({ ...t1, activo: true })).toMatchObject({
      bajoMinimo: true,
      faltante: 3,
    });
    const { compras } = sugerirReposicion([pelota([central(), t1, tienda2()])]);
    expect(compras).toEqual([
      {
        proveedorId: MAYORISTA_A,
        lineas: [
          {
            skuId: PELOTA,
            almacenDestinoId: "almacen-tienda-1",
            cantidad: 3,
            costoReferencia: "25.000000",
          },
        ],
      },
    ]);
  });

  it("caso 7: una orden emitida con 10, recibidas 6: en camino 4 y faltante 4", () => {
    const enCamino = unidadesEnCamino({
      transferenciasEnviadas: [],
      lineasDeOrden: [{ cantidad: 10, cantidadRecibida: 6 }],
    });
    expect(enCamino).toBe(4);
    expect(evaluarMinimo({ ...tienda1({ disponible: 2, enCamino }), activo: true })).toMatchObject({
      bajoMinimo: true,
      faltante: 4,
    });
  });

  it("caso 14: sin mínimo no alerta, pero aparece en «sin mínimo con ventas»", () => {
    const t2 = tienda2({ disponible: 0 });
    expect(evaluarMinimo({ ...t2, activo: true })).toBeNull();
    expect(sugerirReposicion([pelota([central(), tienda1({ disponible: 5 }), t2])])).toEqual({
      transferencias: [],
      compras: [],
    });
    expect(
      skusSinMinimoConVentas(
        [{ skuId: PELOTA, almacenId: "almacen-tienda-2", unidades: 3 }],
        [{ skuId: PELOTA, almacenId: "almacen-tienda-1" }],
      ),
    ).toEqual([{ skuId: PELOTA, almacenId: "almacen-tienda-2", unidades: 3 }]);
  });

  it("caso 15: sin máximo, el objetivo es 2 × mínimo: faltante 6", () => {
    expect(
      evaluarMinimo({ ...tienda1({ maximo: null, disponible: 4 }), activo: true }),
    ).toMatchObject({ bajoMinimo: true, objetivo: 10, faltante: 6 });
  });

  it("caso 18: agotado: bajo mínimo, «agotado» y faltante 10", () => {
    expect(evaluarMinimo({ ...tienda1({ disponible: 0 }), activo: true })).toEqual({
      bajoMinimo: true,
      agotado: true,
      objetivo: 10,
      faltante: 10,
      cubiertoEnCamino: false,
    });
  });

  it("caso 19: un SKU inactivo no alerta aunque tenga mínimo", () => {
    const t1 = tienda1({ disponible: 0 });
    expect(evaluarMinimo({ ...t1, activo: false })).toBeNull();
    expect(sugerirReposicion([pelota([central(), t1, tienda2()], { activo: false })])).toEqual({
      transferencias: [],
      compras: [],
    });
  });
});

describe("stock mínimo: sugerencia de reposición (16.3)", () => {
  it("caso 8: transfiere antes de comprar: 6 del central y compra 2", () => {
    expect(
      sugerirReposicion([
        pelota([central({ disponible: 6 }), tienda1({ disponible: 2 }), tienda2()]),
      ]),
    ).toEqual({
      transferencias: [
        {
          origenAlmacenId: "almacen-central",
          destinoAlmacenId: "almacen-tienda-1",
          lineas: [{ skuId: PELOTA, cantidad: 6 }],
        },
      ],
      compras: [
        {
          proveedorId: MAYORISTA_A,
          lineas: [
            {
              skuId: PELOTA,
              almacenDestinoId: "almacen-tienda-1",
              cantidad: 2,
              costoReferencia: "25.000000",
            },
          ],
        },
      ],
    });
  });

  it("caso 9: el central con mínimo 4 dona solo 2 y se compran 6", () => {
    const s = sugerirReposicion([
      pelota([central({ disponible: 6, minimo: 4 }), tienda1({ disponible: 2 }), tienda2()]),
    ]);
    expect(s.transferencias).toEqual([
      {
        origenAlmacenId: "almacen-central",
        destinoAlmacenId: "almacen-tienda-1",
        lineas: [{ skuId: PELOTA, cantidad: 2 }],
      },
    ]);
    expect(s.compras[0]?.lineas).toEqual([
      {
        skuId: PELOTA,
        almacenDestinoId: "almacen-tienda-1",
        cantidad: 6,
        costoReferencia: "25.000000",
      },
    ]);
  });

  it("caso 10: el central con 6 en existencia y 6 reservadas no dona: se compran 8", () => {
    const disponibleCentral = disponibleDeSku(
      6,
      [{ cantidad: 6, estado: "activa", venceEn: new Date(AHORA.getTime() + 60_000) }],
      AHORA,
    );
    const s = sugerirReposicion([
      pelota([central({ disponible: disponibleCentral }), tienda1({ disponible: 2 }), tienda2()]),
    ]);
    expect(s.transferencias).toEqual([]);
    expect(s.compras[0]?.lineas).toEqual([
      {
        skuId: PELOTA,
        almacenDestinoId: "almacen-tienda-1",
        cantidad: 8,
        costoReferencia: "25.000000",
      },
    ]);
  });

  it("caso 11: la Tienda 2 (mínimo 5, disponible 9) dona 4 y se compran 4", () => {
    const s = sugerirReposicion([
      pelota([central(), tienda1({ disponible: 2 }), tienda2({ minimo: 5, disponible: 9 })]),
    ]);
    expect(s.transferencias).toEqual([
      {
        origenAlmacenId: "almacen-tienda-2",
        destinoAlmacenId: "almacen-tienda-1",
        lineas: [{ skuId: PELOTA, cantidad: 4 }],
      },
    ]);
    expect(s.compras[0]?.lineas).toEqual([
      {
        skuId: PELOTA,
        almacenDestinoId: "almacen-tienda-1",
        cantidad: 4,
        costoReferencia: "25.000000",
      },
    ]);
  });

  it("caso 12: primero el central (5) y luego la Tienda 2 (3); no se compra", () => {
    const s = sugerirReposicion([
      pelota([
        central({ disponible: 5 }),
        tienda1({ disponible: 2 }),
        tienda2({ minimo: 5, disponible: 9 }),
      ]),
    ]);
    expect(s.transferencias).toEqual([
      {
        origenAlmacenId: "almacen-central",
        destinoAlmacenId: "almacen-tienda-1",
        lineas: [{ skuId: PELOTA, cantidad: 5 }],
      },
      {
        origenAlmacenId: "almacen-tienda-2",
        destinoAlmacenId: "almacen-tienda-1",
        lineas: [{ skuId: PELOTA, cantidad: 3 }],
      },
    ]);
    expect(s.compras).toEqual([]);
  });

  it("caso 13: poco sobrante: va primero a la tienda más vacía y se compra el resto en una orden", () => {
    const s = sugerirReposicion([
      pelota([
        central({ disponible: 5 }),
        tienda1({ minimo: 5, maximo: 8, disponible: 4 }),
        tienda2({ minimo: 5, maximo: 8, disponible: 1 }),
      ]),
    ]);
    expect(s.transferencias).toEqual([
      {
        origenAlmacenId: "almacen-central",
        destinoAlmacenId: "almacen-tienda-2",
        lineas: [{ skuId: PELOTA, cantidad: 5 }],
      },
    ]);
    expect(s.compras).toEqual([
      {
        proveedorId: MAYORISTA_A,
        lineas: [
          {
            skuId: PELOTA,
            almacenDestinoId: "almacen-tienda-2",
            cantidad: 2,
            costoReferencia: "25.000000",
          },
          {
            skuId: PELOTA,
            almacenDestinoId: "almacen-tienda-1",
            cantidad: 4,
            costoReferencia: "25.000000",
          },
        ],
      },
    ]);
  });

  it("caso 16: un SKU nunca comprado sale «sin proveedor»", () => {
    const s = sugerirReposicion([
      pelota([central(), tienda1({ disponible: 4 }), tienda2()], { ultimaCompra: null }),
    ]);
    expect(s.compras).toEqual([
      {
        proveedorId: null,
        lineas: [
          {
            skuId: PELOTA,
            almacenDestinoId: "almacen-tienda-1",
            cantidad: 6,
            costoReferencia: null,
          },
        ],
      },
    ]);
  });

  it("caso 17: las tiendas no reponen al central: se compran 17 para el central", () => {
    const s = sugerirReposicion([
      pelota([central({ minimo: 10, disponible: 3 }), tienda1({ disponible: 9 }), tienda2()]),
    ]);
    expect(s.transferencias).toEqual([]);
    expect(s.compras).toEqual([
      {
        proveedorId: MAYORISTA_A,
        lineas: [
          {
            skuId: PELOTA,
            almacenDestinoId: "almacen-central",
            cantidad: 17,
            costoReferencia: "25.000000",
          },
        ],
      },
    ]);
  });
});

describe("stock mínimo: validación (16.2 y 16.4)", () => {
  it.each([
    [0, null],
    [-1, null],
    [2.5, null],
    [5, 4],
  ])("caso 20: mínimo %s y máximo %s se rechazan con error de negocio", (minimo, maximo) => {
    expect(() => validarMinimoMaximo({ minimo, maximo })).toThrow(ErrorDeNegocio);
  });

  it("caso 20: un mínimo en el almacén de tránsito se rechaza", () => {
    expect(() => validarAlmacenParaMinimo({ tipo: "transito" })).toThrow(ErrorDeNegocio);
    expect(() => validarAlmacenParaMinimo({ tipo: "personalizacion" })).toThrow(ErrorDeNegocio);
    expect(() => validarAlmacenParaMinimo({ tipo: "normal" })).not.toThrow();
  });

  it("acepta un mínimo entero y un máximo igual o mayor, o sin máximo", () => {
    expect(() => validarMinimoMaximo({ minimo: 5, maximo: 5 })).not.toThrow();
    expect(() => validarMinimoMaximo({ minimo: 5, maximo: null })).not.toThrow();
  });
});
