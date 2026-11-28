import { describe, expect, it } from "vitest";
import {
  COLUMNAS_COSTOS_EXCEL,
  filasPlantillaCostos,
  leerCostosExcel,
  MAX_FILAS_COSTOS_EXCEL,
  type CeldaCostos,
  type ProductoParaPlantilla,
  type ProductoDeLaToma,
} from ".";

// docs/modulos/inventario.md, sección 5 («Costos por Excel»).

const PRODUCTOS: ProductoDeLaToma[] = [
  {
    productoId: "p-zap",
    codigo: "ZAP001",
    skus: [
      { skuId: "s-zap-41", codigoSku: "ZAP001-41-NEG" },
      { skuId: "s-zap-42", codigoSku: "ZAP001-42-NEG" },
    ],
  },
  {
    productoId: "p-pel",
    codigo: "PEL005",
    skus: [{ skuId: "s-pel-5", codigoSku: "PEL005-5-BLA" }],
  },
];

const ENCABEZADOS = COLUMNAS_COSTOS_EXCEL.map((c) => c.encabezado);

/** [código de producto, código de SKU, costo, estimado]; descripción y unidades de relleno. */
type Fila = [CeldaCostos, CeldaCostos, CeldaCostos, CeldaCostos];

function hoja(...filas: Fila[]): CeldaCostos[][] {
  return [
    ENCABEZADOS,
    ...filas.map(([producto, sku, costo, estimado]) => [
      producto,
      sku,
      "Descripción cualquiera",
      3,
      costo,
      estimado,
    ]),
  ];
}

function leer(...filas: Fila[]) {
  return leerCostosExcel(hoja(...filas), PRODUCTOS);
}

describe("leerCostosExcel: filas válidas", () => {
  it("una fila sin código de SKU es el costo del producto", () => {
    expect(leer(["ZAP001", null, "85.50", null])).toEqual({
      porProducto: [{ productoId: "p-zap", costo: "85.500000", estimado: false }],
      porSku: [],
      errores: [],
    });
  });

  it("una fila con código de SKU corrige ese SKU, con o sin código de producto", () => {
    const r = leer(
      ["ZAP001", null, "85.50", null],
      ["ZAP001", "ZAP001-42-NEG", "79", "sí"],
      [null, "PEL005-5-BLA", "40", null],
    );
    expect(r.errores).toEqual([]);
    expect(r.porProducto).toEqual([{ productoId: "p-zap", costo: "85.500000", estimado: false }]);
    expect(r.porSku).toEqual([
      { skuId: "s-zap-42", costo: "79.000000", estimado: true },
      { skuId: "s-pel-5", costo: "40.000000", estimado: false },
    ]);
  });

  it("los encabezados se reconocen sin importar mayúsculas, tildes ni el orden", () => {
    const r = leerCostosExcel(
      [
        ["estimado", "COSTO SIN IGV", "codigo de sku", "Codigo de Producto"],
        [null, 85.5, null, "ZAP001"],
      ],
      PRODUCTOS,
    );
    expect(r).toEqual({
      porProducto: [{ productoId: "p-zap", costo: "85.500000", estimado: false }],
      porSku: [],
      errores: [],
    });
  });

  it("los códigos se comparan sin importar mayúsculas ni espacios alrededor", () => {
    const r = leer([" zap001 ", null, "85.50", null], [null, "zap001-41-neg ", "80", null]);
    expect(r.errores).toEqual([]);
    expect(r.porProducto).toHaveLength(1);
    expect(r.porSku).toEqual([{ skuId: "s-zap-41", costo: "80.000000", estimado: false }]);
  });

  it("una fila sin costo ni «Estimado» se salta (plantilla a medias)", () => {
    expect(leer(["ZAP001", null, null, null], ["PEL005", null, "40", null])).toEqual({
      porProducto: [{ productoId: "p-pel", costo: "40.000000", estimado: false }],
      porSku: [],
      errores: [],
    });
  });

  it("las filas en blanco no cuentan", () => {
    const r = leerCostosExcel(
      [ENCABEZADOS, [null, null, null, null, null, null], ["PEL005", null, null, null, 40, null]],
      PRODUCTOS,
    );
    expect(r.errores).toEqual([]);
    expect(r.porProducto).toHaveLength(1);
  });
});

describe("leerCostosExcel: costo", () => {
  it.each<[CeldaCostos, string]>([
    ["30.50", "30.500000"],
    ["30,50", "30.500000"],
    ["S/ 30.50", "30.500000"],
    ["S/30,5", "30.500000"],
    [30.5, "30.500000"],
    [0.1 + 0.2, "0.300000"], // 0.30000000000000004 en float: Excel muestra 0.3
    // Un costo calculado en Excel (=35/1.18) se redondea a 6 decimales, como en la pantalla.
    [35 / 1.18, "29.661017"],
    ["29.6610169", "29.661017"],
  ])("lee %s como %s", (escrito, leido) => {
    const r = leer(["PEL005", null, escrito, null]);
    expect(r.errores).toEqual([]);
    expect(r.porProducto).toEqual([{ productoId: "p-pel", costo: leido, estimado: false }]);
  });

  it.each<[CeldaCostos, string]>([
    ["0", "El costo debe ser mayor que cero. Si no lo conoces, pon uno estimado."],
    [0, "El costo debe ser mayor que cero. Si no lo conoces, pon uno estimado."],
    ["0.0000001", "El costo debe ser mayor que cero. Si no lo conoces, pon uno estimado."],
    ["-10", "«Costo sin IGV» no es un monto válido (-10)."],
    ["abc", "«Costo sin IGV» no es un monto válido (abc)."],
    ["1.059,90", "«Costo sin IGV» no es un monto válido (1.059,90)."],
    ["1,059.90", "«Costo sin IGV» no es un monto válido (1,059.90)."],
  ])("rechaza el costo %s", (escrito, mensaje) => {
    expect(leer(["PEL005", null, escrito, null]).errores).toEqual([{ fila: 2, mensaje }]);
  });

  it("«Estimado» sin costo es un error: no hay qué estimar", () => {
    expect(leer(["PEL005", null, null, "sí"]).errores).toEqual([
      { fila: 2, mensaje: "Marcaste «Estimado» pero falta el costo." },
    ]);
  });
});

describe("leerCostosExcel: «Estimado»", () => {
  it.each<[CeldaCostos, boolean]>([
    ["sí", true],
    ["Si", true],
    ["SÍ", true],
    [true, true],
    ["no", false],
    ["No", false],
    [false, false],
    [null, false],
    ["", false],
  ])("lee %s como %s", (escrito, estimado) => {
    expect(leer(["PEL005", null, "40", escrito]).porProducto).toEqual([
      { productoId: "p-pel", costo: "40.000000", estimado },
    ]);
  });

  it.each<CeldaCostos>(["x", "1", 1, "tal vez"])("rechaza %s", (escrito) => {
    expect(leer(["PEL005", null, "40", escrito]).errores).toEqual([
      { fila: 2, mensaje: "En «Estimado» escribe sí, no o déjalo vacío." },
    ]);
  });
});

describe("leerCostosExcel: códigos", () => {
  it("un producto que no está en esta toma", () => {
    expect(leer(["CAM014", null, "40", null]).errores).toEqual([
      { fila: 2, mensaje: "El producto CAM014 no se contó en esta toma." },
    ]);
  });

  it("un SKU que no está en esta toma", () => {
    expect(leer([null, "ZAP001-43-NEG", "40", null]).errores).toEqual([
      { fila: 2, mensaje: "El SKU ZAP001-43-NEG no se contó en esta toma." },
    ]);
  });

  it("un SKU con el código de otro producto", () => {
    expect(leer(["PEL005", "ZAP001-42-NEG", "40", null]).errores).toEqual([
      {
        fila: 2,
        mensaje: "El SKU ZAP001-42-NEG es del producto ZAP001, no de PEL005.",
      },
    ]);
  });

  it("una fila con costo pero sin códigos", () => {
    expect(leer([null, null, "40", null]).errores).toEqual([
      { fila: 2, mensaje: "Falta el código de producto o de SKU." },
    ]);
  });

  it("el mismo producto dos veces", () => {
    expect(leer(["PEL005", null, "40", null], ["pel005", null, "41", null]).errores).toEqual([
      { fila: 3, mensaje: "El producto PEL005 ya está en la fila 2." },
    ]);
  });

  it("el mismo SKU dos veces", () => {
    expect(
      leer([null, "PEL005-5-BLA", "40", null], ["PEL005", "PEL005-5-BLA", "41", null]).errores,
    ).toEqual([{ fila: 3, mensaje: "El SKU PEL005-5-BLA ya está en la fila 2." }]);
  });

  it("una celda que no es texto, número ni sí/no (por ejemplo, una fecha)", () => {
    expect(leer([new Date("2026-11-28T00:00:00Z"), null, "40", null]).errores).toEqual([
      { fila: 2, mensaje: "«Código de producto» tiene un valor que no es texto ni número." },
    ]);
  });
});

describe("leerCostosExcel: el archivo entero", () => {
  it("todo o nada: con un error no se aplica ninguna fila", () => {
    const r = leer(["ZAP001", null, "85.50", null], ["CAM014", null, "40", null]);
    expect(r.porProducto).toEqual([]);
    expect(r.porSku).toEqual([]);
    expect(r.errores).toHaveLength(1);
  });

  it("lista todos los errores, no solo el primero", () => {
    expect(leer(["CAM014", null, "40", null], ["PEL005", null, "abc", null]).errores).toEqual([
      { fila: 2, mensaje: "El producto CAM014 no se contó en esta toma." },
      { fila: 3, mensaje: "«Costo sin IGV» no es un monto válido (abc)." },
    ]);
  });

  it("faltan columnas obligatorias (descripción y unidades no lo son)", () => {
    expect(
      leerCostosExcel(
        [
          ["Código de producto", "Descripción"],
          ["PEL005", "x"],
        ],
        PRODUCTOS,
      ).errores,
    ).toEqual([
      { fila: 1, mensaje: "Falta la columna «Código de SKU»." },
      { fila: 1, mensaje: "Falta la columna «Costo sin IGV»." },
      { fila: 1, mensaje: "Falta la columna «Estimado»." },
    ]);
  });

  it("sin encabezados", () => {
    expect(leerCostosExcel([], PRODUCTOS).errores).toEqual([
      { fila: null, mensaje: "La primera fila debe tener los encabezados de la plantilla." },
    ]);
  });

  it("sin filas con costo", () => {
    expect(leer(["PEL005", null, null, null]).errores).toEqual([
      { fila: null, mensaje: "El archivo no trae ningún costo." },
    ]);
  });

  it(`más de ${String(MAX_FILAS_COSTOS_EXCEL)} filas con datos`, () => {
    const filas = Array.from({ length: MAX_FILAS_COSTOS_EXCEL + 1 }, (): Fila => [
      "PEL005",
      null,
      null,
      null,
    ]);
    expect(leer(...filas).errores).toEqual([
      {
        fila: null,
        mensaje: `El archivo tiene ${String(MAX_FILAS_COSTOS_EXCEL + 1)} filas; el máximo es ${String(MAX_FILAS_COSTOS_EXCEL)}.`,
      },
    ]);
  });
});

describe("filasPlantillaCostos", () => {
  const conCostos: ProductoParaPlantilla[] = [
    {
      codigo: "ZAP001",
      nombre: "Zapatilla Runner",
      unidades: 5,
      skus: [
        {
          codigoSku: "ZAP001-41-NEG",
          detalle: "41 · Negro",
          cantidad: 2,
          costo: "85.500000",
          estimado: false,
        },
        {
          codigoSku: "ZAP001-42-NEG",
          detalle: "42 · Negro",
          cantidad: 3,
          costo: "85.500000",
          estimado: false,
        },
      ],
    },
    {
      codigo: "PEL005",
      nombre: "Pelota Liga",
      unidades: 4,
      skus: [
        {
          codigoSku: "PEL005-4-BLA",
          detalle: "4 · Blanco",
          cantidad: 1,
          costo: "40.000000",
          estimado: true,
        },
        {
          codigoSku: "PEL005-5-BLA",
          detalle: "5 · Blanco",
          cantidad: 3,
          costo: null,
          estimado: false,
        },
      ],
    },
  ];

  it("encabezados, una fila por producto y una por SKU, con los costos que ya tienen", () => {
    expect(filasPlantillaCostos(conCostos)).toEqual([
      ENCABEZADOS,
      // Mismo costo en todas sus tallas: va en la fila del producto y los SKUs quedan vacíos.
      ["ZAP001", null, "Zapatilla Runner", 5, 85.5, null],
      ["ZAP001", "ZAP001-41-NEG", "41 · Negro", 2, null, null],
      ["ZAP001", "ZAP001-42-NEG", "42 · Negro", 3, null, null],
      // Costos distintos (o alguno sin costo): el producto vacío y cada SKU con el suyo.
      ["PEL005", null, "Pelota Liga", 4, null, null],
      ["PEL005", "PEL005-4-BLA", "4 · Blanco", 1, 40, "sí"],
      ["PEL005", "PEL005-5-BLA", "5 · Blanco", 3, null, null],
    ]);
  });

  it("lo que genera la plantilla se vuelve a leer igual (ida y vuelta)", () => {
    const productos: ProductoDeLaToma[] = [
      {
        productoId: "p-zap",
        codigo: "ZAP001",
        skus: [
          { skuId: "s-41", codigoSku: "ZAP001-41-NEG" },
          { skuId: "s-42", codigoSku: "ZAP001-42-NEG" },
        ],
      },
      {
        productoId: "p-pel",
        codigo: "PEL005",
        skus: [
          { skuId: "s-4", codigoSku: "PEL005-4-BLA" },
          { skuId: "s-5", codigoSku: "PEL005-5-BLA" },
        ],
      },
    ];
    expect(leerCostosExcel(filasPlantillaCostos(conCostos), productos)).toEqual({
      porProducto: [{ productoId: "p-zap", costo: "85.500000", estimado: false }],
      porSku: [{ skuId: "s-4", costo: "40.000000", estimado: true }],
      errores: [],
    });
  });
});
