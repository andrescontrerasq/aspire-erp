import { describe, expect, it } from "vitest";
import {
  filasPlantillaStockMinimo,
  leerStockMinimoExcel,
  MAX_FILAS_STOCK_MINIMO_EXCEL,
  type CeldaStockMinimo,
  type ReferenciasStockMinimo,
} from "./stock-minimo-excel";

// docs/modulos/inventario.md, sección 16.4 (Excel todo o nada) y caso 20 de 16.9.
const REFERENCIAS: ReferenciasStockMinimo = {
  skus: [
    { skuId: "sku-pelota-5", codigoSku: "PEL-5" },
    { skuId: "sku-pelota-4", codigoSku: "PEL-4" },
  ],
  almacenes: [
    { almacenId: "alm-cen", codigo: "CEN", nombre: "Almacén central", tipo: "normal" },
    { almacenId: "alm-tda1", codigo: "TDA1", nombre: "Tienda 1", tipo: "normal" },
    { almacenId: "alm-transito", codigo: null, nombre: "En tránsito", tipo: "transito" },
  ],
};
const ENCABEZADOS = ["Código de SKU", "Descripción", "Almacén", "Mínimo", "Máximo"];

function leer(...filas: CeldaStockMinimo[][]) {
  return leerStockMinimoExcel([ENCABEZADOS, ...filas], REFERENCIAS);
}

describe("leerStockMinimoExcel", () => {
  it("lee altas, cambios y bajas; mínimo vacío es sin cambio; máximo vacío es sin máximo", () => {
    expect(
      leer(
        ["PEL-5", "Pelota talla 5", "TDA1", 5, 10],
        ["pel-5", null, "cen", "4", null],
        ["PEL-4", null, "TDA1", 0, 8],
        ["PEL-4", null, "CEN", null, null],
      ),
    ).toEqual({
      cambios: [
        { skuId: "sku-pelota-5", almacenId: "alm-tda1", minimo: 5, maximo: 10 },
        { skuId: "sku-pelota-5", almacenId: "alm-cen", minimo: 4, maximo: null },
        { skuId: "sku-pelota-4", almacenId: "alm-tda1", minimo: null, maximo: null },
      ],
      errores: [],
    });
  });

  it("caso 20: mínimo −1 o 2,5, máximo menor que el mínimo y el almacén de tránsito, por fila y todo o nada", () => {
    const r = leer(
      ["PEL-5", null, "TDA1", 5, 10],
      ["PEL-5", null, "CEN", -1, null],
      ["PEL-4", null, "CEN", 2.5, null],
      ["PEL-4", null, "TDA1", 5, 4],
      ["PEL-4", null, "En tránsito", 5, null],
    );
    expect(r.cambios).toEqual([]);
    expect(r.errores.map((e) => e.fila)).toEqual([3, 4, 5, 6]);
    expect(r.errores[2]?.mensaje).toBe("El máximo no puede ser menor que el mínimo.");
    expect(r.errores[3]?.mensaje).toBe("El almacén de tránsito no lleva stock mínimo.");
  });

  it("rechaza un SKU o un almacén desconocido y una fila repetida", () => {
    const r = leer(
      ["NO-EXISTE", null, "TDA1", 5, null],
      ["PEL-5", null, "TDA9", 5, null],
      ["PEL-5", null, "TDA1", 5, null],
      ["PEL-5", null, "tda1", 6, null],
    );
    expect(r.cambios).toEqual([]);
    expect(r.errores).toEqual([
      { fila: 2, mensaje: "El SKU NO-EXISTE no existe." },
      { fila: 3, mensaje: "El almacén TDA9 no existe." },
      { fila: 5, mensaje: "El SKU PEL-5 en tda1 ya está en la fila 4." },
    ]);
  });

  it("el código de la tienda es su almacén normal aunque tenga uno de personalización", () => {
    // El almacén «Personalización» se crea solo con el primer pedido de personalización de la
    // tienda (personalizacion.md, PZ-P4) y comparte el código del local: no lleva mínimo.
    const r = leerStockMinimoExcel([ENCABEZADOS, ["PEL-5", null, "TDA1", 3, 6]], {
      ...REFERENCIAS,
      almacenes: [
        ...REFERENCIAS.almacenes,
        {
          almacenId: "alm-tda1-perso",
          codigo: "TDA1",
          nombre: "Personalización",
          tipo: "personalizacion",
        },
      ],
    });
    expect(r).toEqual({
      cambios: [{ skuId: "sku-pelota-5", almacenId: "alm-tda1", minimo: 3, maximo: 6 }],
      errores: [],
    });
  });

  it("dos almacenes normales con el mismo código siguen pidiendo el nombre", () => {
    const r = leerStockMinimoExcel([ENCABEZADOS, ["PEL-5", null, "TDA1", 3, 6]], {
      ...REFERENCIAS,
      almacenes: [
        ...REFERENCIAS.almacenes,
        { almacenId: "alm-tda1-b", codigo: "TDA1", nombre: "Trastienda", tipo: "normal" },
      ],
    });
    expect(r.errores).toEqual([
      { fila: 2, mensaje: "TDA1 corresponde a varios almacenes: escribe el nombre del almacén." },
    ]);
  });

  it("un máximo sin mínimo no se adivina", () => {
    expect(leer(["PEL-5", null, "TDA1", null, 8]).errores).toEqual([
      { fila: 2, mensaje: "Para poner un máximo escribe también el mínimo." },
    ]);
  });

  it("exige las columnas, algún cambio y el tope de filas", () => {
    expect(leerStockMinimoExcel([["Código de SKU", "Almacén"]], REFERENCIAS).errores).toEqual([
      { fila: 1, mensaje: "Falta la columna «Mínimo»." },
      { fila: 1, mensaje: "Falta la columna «Máximo»." },
    ]);
    expect(leer(["PEL-5", null, "TDA1", null, null]).errores).toEqual([
      { fila: null, mensaje: "El archivo no trae ningún mínimo." },
    ]);
    const muchas = Array.from({ length: MAX_FILAS_STOCK_MINIMO_EXCEL + 1 }, () => [
      "PEL-5",
      null,
      "TDA1",
      5,
      null,
    ]);
    expect(leer(...muchas).errores[0]?.fila).toBeNull();
  });

  it("la plantilla se vuelve a leer igual", () => {
    const hoja = filasPlantillaStockMinimo([
      { codigoSku: "PEL-5", descripcion: "Pelota · 5", almacen: "TDA1", minimo: 5, maximo: 10 },
      {
        codigoSku: "PEL-4",
        descripcion: "Pelota · 4",
        almacen: "TDA1",
        minimo: null,
        maximo: null,
      },
    ]);
    expect(leerStockMinimoExcel(hoja, REFERENCIAS).cambios).toEqual([
      { skuId: "sku-pelota-5", almacenId: "alm-tda1", minimo: 5, maximo: 10 },
    ]);
  });
});
