import { describe, expect, it } from "vitest";
import {
  COLUMNAS_IMPORTACION,
  COLUMNAS_OPCIONALES_IMPORTACION,
  leerHoja,
  validarImportacion,
  type Celda,
  type ColumnaImportacion,
  type ColumnaOpcional,
  type ContextoImportacion,
  type FilaImportacion,
} from ".";

// docs/modulos/catalogo.md, sección 7 (carga por Excel) y sección 12 (cambios del 2026-11-11).

// ── Lo que ya existe en la base ─────────────────────────────────────────────

const CONTEXTO: ContextoImportacion = {
  categorias: [
    {
      id: "cat-futbol",
      nombre: "Fútbol",
      activo: true,
      hijas: [
        { id: "cat-camisetas", nombre: "Camisetas", activo: true },
        { id: "cat-pelotas", nombre: "Pelotas", activo: true },
      ],
    },
    { id: "cat-accesorios", nombre: "Accesorios", activo: true, hijas: [] },
    { id: "cat-running", nombre: "Running", activo: false, hijas: [] },
  ],
  marcas: [
    { id: "marca-nike", nombre: "Nike", activo: true },
    { id: "marca-adidas", nombre: "Adidas", activo: true },
    { id: "marca-umbro", nombre: "Umbro", activo: false },
  ],
  grupos: [
    {
      id: "g-ropa",
      codigo: "ROPA",
      nombre: "Ropa",
      tallas: [
        { id: "t-ropa-xs", codigo: "XS", nombre: "XS", orden: 1, activo: false },
        { id: "t-ropa-s", codigo: "S", nombre: "S", orden: 2, activo: true },
        { id: "t-ropa-m", codigo: "M", nombre: "M", orden: 3, activo: true },
        { id: "t-ropa-l", codigo: "L", nombre: "L", orden: 4, activo: true },
      ],
    },
    {
      id: "g-acce",
      codigo: "ACCE",
      nombre: "Accesorios",
      tallas: [{ id: "t-acce-m", codigo: "M", nombre: "M", orden: 1, activo: true }],
    },
    {
      id: "g-calz",
      codigo: "CALZ",
      nombre: "Calzado",
      tallas: [
        { id: "t-calz-38", codigo: "38", nombre: "38", orden: 1, activo: true },
        { id: "t-calz-38.5", codigo: "38.5", nombre: "38.5", orden: 2, activo: true },
      ],
    },
    {
      id: "g-pelo",
      codigo: "PELO",
      nombre: "Pelota",
      tallas: [{ id: "t-pelo-5", codigo: "5", nombre: "N.° 5", orden: 1, activo: true }],
    },
    {
      id: "g-guan",
      codigo: "GUAN",
      nombre: "Guante de box",
      tallas: [{ id: "t-guan-10", codigo: "10OZ", nombre: "10 oz", orden: 1, activo: true }],
    },
  ],
  deportes: [
    { id: "dep-futbol", nombre: "Fútbol", activo: true },
    { id: "dep-running", nombre: "Running", activo: true },
    { id: "dep-tenis", nombre: "Tenis", activo: false },
  ],
  colores: [
    { id: "c-azul", nombre: "Azul", abreviatura: "AZU", activo: true },
    { id: "c-negro", nombre: "Negro", abreviatura: "NEG", activo: true },
    { id: "c-rojo", nombre: "Rojo", abreviatura: "ROJ", activo: true },
    { id: "c-verde", nombre: "Verde", abreviatura: "VER", activo: false },
  ],
  productos: [
    {
      id: "prod-cam014",
      codigo: "CAM014",
      nombre: "Camiseta Pro",
      categoriaId: "cat-camisetas",
      marcaId: "marca-nike",
      grupoTallaId: "g-ropa",
      publico: "hombre",
      deporteIds: ["dep-futbol"],
      skus: [
        { tallaId: "t-ropa-m", colorId: "c-azul", codigoSku: "CAM014-M-AZU" },
        { tallaId: "t-ropa-l", colorId: "c-azul", codigoSku: "CAM014-L-AZU" },
      ],
    },
  ],
  codigosBarras: new Set(["7751234567892"]),
  puedeCambiarPrecios: true,
};

// ── Ayudas ──────────────────────────────────────────────────────────────────

type Valores = Partial<Record<ColumnaImportacion | ColumnaOpcional, string | null>>;

const VACIA: Record<ColumnaImportacion | ColumnaOpcional, string | null> = {
  deportes: null,
  publico: null,
  publicar: null,
  enLiquidacion: null,
  codigoProducto: null,
  nombre: null,
  categoria: null,
  marca: null,
  grupoTallas: null,
  talla: null,
  color: null,
  codigoBarras: null,
  precio: null,
  desde2: null,
  precio2: null,
  desde3: null,
  precio3: null,
};

/** Polo Dry, talla M, negro, S/ 49.90: una fila válida de un producto nuevo. */
const POLO: Valores = {
  codigoProducto: "POL020",
  nombre: "Polo Dry",
  categoria: "Fútbol > Camisetas",
  marca: "Adidas",
  grupoTallas: "Ropa",
  talla: "M",
  color: "Negro",
  precio: "49.90",
};

function fila(numero: number, valores: Valores = {}, base: Valores = POLO): FilaImportacion {
  return { fila: numero, valores: { ...VACIA, ...base, ...valores } };
}

function validar(filas: FilaImportacion[], contexto: Partial<ContextoImportacion> = {}) {
  return validarImportacion(filas, { ...CONTEXTO, ...contexto });
}

/** Errores de la vista, para comparar. */
function errores(filas: FilaImportacion[], contexto: Partial<ContextoImportacion> = {}) {
  return validar(filas, contexto).errores;
}

const ENCABEZADOS = COLUMNAS_IMPORTACION.map((c) => c.encabezado);

/** Hoja con la fila de encabezados de la plantilla y las filas dadas (en orden de columna). */
function hoja(...filas: Partial<Record<ColumnaImportacion, Celda>>[]): Celda[][] {
  return [ENCABEZADOS, ...filas.map((f) => COLUMNAS_IMPORTACION.map((c) => f[c.clave] ?? null))];
}

// ── Lectura de la hoja ──────────────────────────────────────────────────────

describe("leerHoja", () => {
  it("lee una fila con el número de fila de Excel (la 1 son los encabezados)", () => {
    const { filas, errores: errs } = leerHoja(hoja({ codigoProducto: "POL020", nombre: "Polo" }));
    expect(errs).toEqual([]);
    expect(filas).toEqual([
      { fila: 2, valores: { ...VACIA, codigoProducto: "POL020", nombre: "Polo" } },
    ]);
  });

  it("reconoce los encabezados en otro orden, sin tildes y en mayúsculas o minúsculas", () => {
    const encabezados = [...ENCABEZADOS].reverse().map((e) =>
      e
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toUpperCase(),
    );
    const valores = COLUMNAS_IMPORTACION.map((c) => (c.clave === "talla" ? "M" : null)).reverse();
    const { filas, errores: errs } = leerHoja([encabezados, valores]);
    expect(errs).toEqual([]);
    expect(filas[0]?.valores.talla).toBe("M");
  });

  it("ignora columnas que no son de la plantilla", () => {
    const { filas, errores: errs } = leerHoja([
      [...ENCABEZADOS, "Notas"],
      [...COLUMNAS_IMPORTACION.map(() => null), "revisar"],
      [...COLUMNAS_IMPORTACION.map((c) => (c.clave === "nombre" ? "Polo" : null)), "x"],
    ]);
    expect(errs).toEqual([]);
    expect(filas).toEqual([{ fila: 3, valores: { ...VACIA, nombre: "Polo" } }]);
  });

  it("las columnas Deportes y Público pueden faltar, y se leen si están", () => {
    const con = leerHoja([
      [...ENCABEZADOS, "Deportes", "Público"],
      ["POL020", ...Array.from({ length: 12 }, () => null), "Running, Fútbol", "Mujer"],
    ]);
    expect(con.errores).toEqual([]);
    expect(con.filas[0]?.valores.deportes).toBe("Running, Fútbol");
    expect(con.filas[0]?.valores.publico).toBe("Mujer");
    const sin = leerHoja(hoja({ codigoProducto: "POL020", nombre: "Polo" }));
    expect(sin.errores).toEqual([]);
    expect(sin.filas[0]?.valores.deportes).toBeNull();
    expect(COLUMNAS_OPCIONALES_IMPORTACION.map((c) => c.encabezado)).toEqual([
      "Deportes",
      "Público",
      "Publicar",
      "En liquidación",
    ]);
  });

  it("avisa cada columna de la plantilla que falta", () => {
    const sinTallaNiColor = ENCABEZADOS.filter((e) => e !== "Talla" && e !== "Color");
    expect(leerHoja([sinTallaNiColor]).errores).toEqual([
      { fila: 1, mensaje: "Falta la columna «Talla»." },
      { fila: 1, mensaje: "Falta la columna «Color»." },
    ]);
  });

  it("rechaza una hoja vacía y una con solo encabezados", () => {
    expect(leerHoja([]).errores).toEqual([
      { fila: null, mensaje: "La primera fila debe tener los encabezados de la plantilla." },
    ]);
    expect(leerHoja(hoja()).errores).toEqual([
      { fila: null, mensaje: "El archivo no tiene filas para importar." },
    ]);
  });

  it("ignora las filas en blanco sin cambiar la numeración", () => {
    const { filas } = leerHoja(
      hoja({ nombre: "Uno" }, { nombre: "   ", talla: "" }, {}, { nombre: "Dos" }),
    );
    expect(filas.map((f) => [f.fila, f.valores.nombre])).toEqual([
      [2, "Uno"],
      [5, "Dos"],
    ]);
  });

  it("quita espacios y deja las celdas vacías como null", () => {
    const { filas } = leerHoja(hoja({ nombre: "  Polo Dry  ", marca: "" }));
    expect(filas[0]?.valores.nombre).toBe("Polo Dry");
    expect(filas[0]?.valores.marca).toBeNull();
  });

  it("acepta hasta 2 000 filas y rechaza 2 001", () => {
    const filas = (n: number) => Array.from({ length: n }, () => ({ nombre: "Polo" }));
    expect(leerHoja(hoja(...filas(2000))).errores).toEqual([]);
    expect(leerHoja(hoja(...filas(2001)))).toEqual({
      filas: [],
      errores: [{ fila: null, mensaje: "El archivo tiene 2001 filas; el máximo es 2000." }],
    });
  });

  describe("celdas numéricas de Excel", () => {
    it("convierte los números a texto sin perder exactitud", () => {
      const { filas } = leerHoja(
        hoja(
          { precio: 59.9, desde2: 6, precio2: 52 },
          { precio: 0.1 + 0.2 }, // 0.30000000000000004 en float: Excel muestra 0.3
          { codigoProducto: 14, talla: 38.5 },
        ),
      );
      expect(filas.map((f) => f.valores)).toEqual([
        { ...VACIA, precio: "59.9", desde2: "6", precio2: "52" },
        { ...VACIA, precio: "0.3" },
        { ...VACIA, codigoProducto: "14", talla: "38.5" },
      ]);
    });

    it("recupera los ceros iniciales de un EAN que Excel guardó como número", () => {
      // 0036000291452 se ve en Excel como 36000291452.
      const { filas } = leerHoja(
        hoja({ codigoBarras: 36000291452 }, { codigoBarras: 7751234567908 }),
      );
      expect(filas.map((f) => f.valores.codigoBarras)).toEqual(["0036000291452", "7751234567908"]);
    });

    it("no rellena con ceros un número que no forma un EAN-13 válido", () => {
      const { filas } = leerHoja(hoja({ codigoBarras: 12345 }));
      expect(filas[0]?.valores.codigoBarras).toBe("12345");
    });

    it("rechaza fechas y verdadero/falso", () => {
      const { errores: errs } = leerHoja(
        hoja({ precio: new Date("2026-11-11T00:00:00Z") }, { talla: true }),
      );
      expect(errs).toEqual([
        { fila: 2, mensaje: "«Precio» tiene un valor que no es texto ni número." },
        { fila: 3, mensaje: "«Talla» tiene un valor que no es texto ni número." },
      ]);
    });
  });
});

// ── Vista previa ────────────────────────────────────────────────────────────

describe("validarImportacion: fila válida", () => {
  it("crea el producto con su SKU, código de barras a generar y precio base", () => {
    expect(validar([fila(2)])).toEqual({
      productos: [
        {
          existenteId: null,
          codigo: "POL020",
          nombre: "Polo Dry",
          categoriaId: "cat-camisetas",
          marcaId: "marca-adidas",
          grupoTallaId: "g-ropa",
          publico: "unisex",
          deporteIds: [],
          publicar: false,
          enLiquidacion: false,
          skus: [
            {
              fila: 2,
              tallaId: "t-ropa-m",
              colorId: "c-negro",
              codigoSku: "POL020-M-NEG",
              codigoBarras: null,
              escalas: [{ cantidadMinima: 1, precio: "49.90" }],
            },
          ],
        },
      ],
      omitidos: [],
      avisos: [],
      errores: [],
    });
  });

  it("reconoce los nombres sin importar mayúsculas ni tildes", () => {
    const vista = validar([
      fila(2, {
        codigoProducto: "pol020",
        categoria: "futbol>CAMISETAS",
        marca: "ADIDAS",
        grupoTallas: "ropa",
        talla: "m",
        color: "negro",
      }),
    ]);
    expect(vista.errores).toEqual([]);
    expect(vista.productos[0]).toMatchObject({
      codigo: "POL020",
      categoriaId: "cat-camisetas",
      marcaId: "marca-adidas",
      grupoTallaId: "g-ropa",
      skus: [{ tallaId: "t-ropa-m", colorId: "c-negro", codigoSku: "POL020-M-NEG" }],
    });
  });

  it("reconoce el grupo por su código, la talla por código o nombre y el color por abreviatura", () => {
    const vista = validar([
      fila(2, { codigoProducto: "PEL001", grupoTallas: "PELO", talla: "N.° 5", color: "AZU" }),
      fila(3, { codigoProducto: "PEL002", grupoTallas: "Pelota", talla: "5", color: "Azul" }),
      fila(4, { codigoProducto: "GUA001", grupoTallas: "Guante de box", talla: "10oz" }),
      fila(5, { codigoProducto: "GUA002", grupoTallas: "GUAN", talla: "10 oz" }),
      fila(6, { codigoProducto: "ZAP001", grupoTallas: "Calzado", talla: "38,5" }),
    ]);
    expect(vista.errores).toEqual([]);
    expect(vista.productos.flatMap((p) => p.skus.map((s) => s.codigoSku))).toEqual([
      "PEL001-5-AZU",
      "PEL002-5-AZU",
      "GUA001-10OZ-NEG",
      "GUA002-10OZ-NEG",
      "ZAP001-38.5-NEG",
    ]);
  });

  it("crea un producto sin talla, sin color y sin marca", () => {
    const vista = validar([
      fila(2, {
        codigoProducto: "BOL01",
        categoria: "Accesorios",
        marca: null,
        grupoTallas: null,
        talla: null,
        color: null,
      }),
    ]);
    expect(vista.errores).toEqual([]);
    expect(vista.productos[0]).toMatchObject({
      categoriaId: "cat-accesorios",
      marcaId: null,
      grupoTallaId: null,
      skus: [{ tallaId: null, colorId: null, codigoSku: "BOL01" }],
    });
  });

  it("varias filas con el mismo código forman un solo producto", () => {
    const vista = validar([
      fila(2, { talla: "M", color: "Negro" }),
      fila(3, { talla: "L", color: "Negro" }),
      fila(4, { talla: "M", color: "Azul" }),
    ]);
    expect(vista.errores).toEqual([]);
    expect(vista.productos).toHaveLength(1);
    expect(vista.productos[0]?.skus.map((s) => s.codigoSku)).toEqual([
      "POL020-M-NEG",
      "POL020-L-NEG",
      "POL020-M-AZU",
    ]);
  });
});

describe("validarImportacion: datos del producto", () => {
  it.each([
    ["nombre", { nombre: "Polo Dry 2" }, "El producto POL020 tiene otro nombre en la fila 2."],
    [
      "categoría",
      { categoria: "Fútbol > Pelotas" },
      "El producto POL020 tiene otra categoría en la fila 2.",
    ],
    ["marca", { marca: "Nike" }, "El producto POL020 tiene otra marca en la fila 2."],
    [
      "grupo de tallas",
      { grupoTallas: "Accesorios" },
      "El producto POL020 tiene otro grupo de tallas en la fila 2.",
    ],
  ])("las filas del mismo producto deben tener el mismo %s", (_campo, cambio, mensaje) => {
    // M existe en Ropa y en Accesorios: el único error es la diferencia con la fila 2.
    expect(errores([fila(2), fila(3, { color: "Azul", ...cambio })])).toEqual([
      { fila: 3, mensaje },
    ]);
  });

  it("no mezcla filas con y sin talla, ni con y sin color, en un producto", () => {
    // Sin talla = sin grupo: lo detecta la regla del grupo.
    expect(errores([fila(2), fila(3, { grupoTallas: null, talla: null, color: "Azul" })])).toEqual([
      { fila: 3, mensaje: "El producto POL020 tiene otro grupo de tallas en la fila 2." },
    ]);
    expect(errores([fila(2), fila(3, { talla: "L", color: null })])).toEqual([
      { fila: 3, mensaje: "El producto POL020 tiene color en unas filas y en otras no." },
    ]);
  });

  it("valida el código y el nombre del producto", () => {
    expect(errores([fila(2, { codigoProducto: "POL-020" })])).toEqual([
      { fila: 2, mensaje: "El código de producto tiene de 2 a 12 letras o números (POL-020)." },
    ]);
    expect(errores([fila(2, { codigoProducto: null })])).toEqual([
      { fila: 2, mensaje: "Falta el código de producto." },
    ]);
    expect(errores([fila(2, { nombre: null })])).toEqual([
      { fila: 2, mensaje: "Falta el nombre del producto." },
    ]);
    expect(errores([fila(2, { nombre: "P" })])).toEqual([
      { fila: 2, mensaje: "El nombre del producto tiene de 2 a 120 letras." },
    ]);
  });

  it("valida la categoría", () => {
    expect(errores([fila(2, { categoria: null })])).toEqual([
      { fila: 2, mensaje: "Falta la categoría." },
    ]);
    expect(errores([fila(2, { categoria: "Básquet" })])).toEqual([
      { fila: 2, mensaje: "La categoría «Básquet» no existe." },
    ]);
    expect(errores([fila(2, { categoria: "Fútbol > Básquet" })])).toEqual([
      { fila: 2, mensaje: "La categoría «Fútbol > Básquet» no existe." },
    ]);
    expect(errores([fila(2, { categoria: "Fútbol" })])).toEqual([
      {
        fila: 2,
        mensaje:
          "La categoría Fútbol tiene subcategorías: escribe, por ejemplo, «Fútbol > Camisetas».",
      },
    ]);
    expect(errores([fila(2, { categoria: "Running" })])).toEqual([
      { fila: 2, mensaje: "La categoría «Running» está desactivada." },
    ]);
  });

  it("valida la marca", () => {
    expect(errores([fila(2, { marca: "Puma" })])).toEqual([
      { fila: 2, mensaje: "La marca «Puma» no existe." },
    ]);
    expect(errores([fila(2, { marca: "Umbro" })])).toEqual([
      { fila: 2, mensaje: "La marca «Umbro» está desactivada." },
    ]);
  });
});

describe("validarImportacion: deportes y público (columnas opcionales, 2026-11-29)", () => {
  it("un producto nuevo sin esas columnas es unisex y sin deportes", () => {
    const [p] = validar([fila(2)]).productos;
    expect(p?.publico).toBe("unisex");
    expect(p?.deporteIds).toEqual([]);
  });

  it("lee deportes separados por coma y el público, sin importar mayúsculas ni tildes", () => {
    const v = validar([fila(2, { deportes: "fútbol, RUNNING", publico: "Niña" })]);
    expect(v.errores).toEqual([]);
    expect(v.productos[0]?.deporteIds).toEqual(["dep-futbol", "dep-running"]);
    expect(v.productos[0]?.publico).toBe("nina");
  });

  it("un deporte repetido se cuenta una sola vez", () => {
    const v = validar([fila(2, { deportes: "Running, running" })]);
    expect(v.productos[0]?.deporteIds).toEqual(["dep-running"]);
  });

  it("rechaza un deporte que no existe o está desactivado", () => {
    expect(errores([fila(2, { deportes: "Running, Golf" })])).toEqual([
      { fila: 2, mensaje: "El deporte «Golf» no existe." },
    ]);
    expect(errores([fila(2, { deportes: "Tenis" })])).toEqual([
      { fila: 2, mensaje: "El deporte «Tenis» está desactivado." },
    ]);
  });

  it("rechaza un público que no es de la lista", () => {
    expect(errores([fila(2, { publico: "todos" })])).toEqual([
      {
        fila: 2,
        mensaje: "El público «todos» no es válido: usa Hombre, Mujer, Niño, Niña o Unisex.",
      },
    ]);
  });

  it("las filas de un mismo producto deben coincidir en público y deportes", () => {
    const e = errores([
      fila(2, { deportes: "Running", publico: "Mujer" }),
      fila(3, { talla: "L", deportes: "Fútbol", publico: "Hombre" }),
    ]).map((x) => x.mensaje);
    expect(e).toContain("El producto POL020 tiene otro público en la fila 2.");
    expect(e).toContain("El producto POL020 tiene otros deportes en la fila 2.");
  });

  it("en un producto que ya existe se avisa y se mantiene lo del ERP", () => {
    const v = validar([
      fila(2, { codigoProducto: "CAM014", talla: "S", color: "Rojo", publico: "Mujer" }),
    ]);
    expect(v.errores).toEqual([]);
    expect(v.avisos.map((a) => a.mensaje).join(" ")).toContain("público y sus deportes del ERP");
    expect(v.productos[0]?.publico).toBe("hombre");
    expect(v.productos[0]?.deporteIds).toEqual(["dep-futbol"]);
  });
});

describe("validarImportacion: columna «Publicar» (entrega 1.4)", () => {
  it("la columna puede faltar, y se lee si está", () => {
    const con = leerHoja([
      [...ENCABEZADOS, "Publicar"],
      ["POL020", ...Array.from({ length: 12 }, () => null), "Sí"],
    ]);
    expect(con.errores).toEqual([]);
    expect(con.filas[0]?.valores.publicar).toBe("Sí");
    expect(leerHoja(hoja({ codigoProducto: "POL020" })).filas[0]?.valores.publicar).toBeNull();
  });

  it("vacío o No: el producto nuevo no se publica", () => {
    expect(validar([fila(2)]).productos[0]?.publicar).toBe(false);
    expect(validar([fila(2, { publicar: "NO" })]).productos[0]?.publicar).toBe(false);
  });

  it("Sí, sin importar mayúsculas ni tilde: el producto nuevo se publica", () => {
    for (const texto of ["Sí", "si", "SI"]) {
      const v = validar([fila(2, { publicar: texto })]);
      expect(v.errores).toEqual([]);
      expect(v.productos[0]?.publicar).toBe(true);
    }
  });

  it("rechaza otro valor", () => {
    expect(errores([fila(2, { publicar: "x" })])).toEqual([
      { fila: 2, mensaje: "«Publicar» dice «x»: escribe Sí o No (vacío = No)." },
    ]);
  });

  it("para publicar, cada fila del producto necesita precio", () => {
    expect(
      errores([fila(2, { publicar: "Sí" }), fila(3, { talla: "L", publicar: "Sí", precio: null })]),
    ).toEqual([{ fila: 3, mensaje: "Para publicar el producto en la web, escribe su «Precio»." }]);
  });

  it("quien no puede poner precios no puede publicar desde el Excel", () => {
    expect(
      errores([fila(2, { publicar: "Sí", precio: null })], { puedeCambiarPrecios: false }),
    ).toEqual([
      {
        fila: 2,
        mensaje:
          "No puedes publicar en la web desde el Excel: el producto necesita precio y no puedes ponerlo. Deja «Publicar» vacío.",
      },
    ]);
    // Con «No» o vacío, sí carga.
    const v = validar([fila(2, { publicar: "No", precio: null })], { puedeCambiarPrecios: false });
    expect(v.errores).toEqual([]);
  });

  it("las filas de un mismo producto deben coincidir en «Publicar»", () => {
    expect(errores([fila(2, { publicar: "Sí" }), fila(3, { talla: "L" })])).toEqual([
      { fila: 3, mensaje: "El producto POL020 tiene otro valor en «Publicar» en la fila 2." },
    ]);
  });

  it("en un producto que ya existe no cambia nada: se avisa y se publica desde su ficha", () => {
    const v = validar([
      fila(2, { codigoProducto: "CAM014", talla: "S", color: "Rojo", publicar: "Sí" }),
    ]);
    expect(v.errores).toEqual([]);
    expect(v.productos[0]?.publicar).toBe(false);
    expect(v.avisos).toContainEqual({
      fila: 2,
      mensaje:
        "CAM014 ya existe y «Publicar» no lo cambia: publícalo o retíralo de la web desde el producto.",
    });
  });
});

describe("validarImportacion: columna «En liquidación» (cupones.md P1)", () => {
  it("la columna puede faltar, y se lee si está", () => {
    const con = leerHoja([
      [...ENCABEZADOS, "En liquidación"],
      ["POL020", ...Array.from({ length: 12 }, () => null), "Sí"],
    ]);
    expect(con.errores).toEqual([]);
    expect(con.filas[0]?.valores.enLiquidacion).toBe("Sí");
    const sinTilde = leerHoja([
      [...ENCABEZADOS, "EN LIQUIDACION"],
      ["POL020", ...Array.from({ length: 12 }, () => null), "No"],
    ]);
    expect(sinTilde.filas[0]?.valores.enLiquidacion).toBe("No");
    expect(
      leerHoja(hoja({ codigoProducto: "POL020" })).filas[0]?.valores.enLiquidacion,
    ).toBeNull();
  });

  it("vacío o No: el producto nuevo no queda en liquidación", () => {
    expect(validar([fila(2)]).productos[0]?.enLiquidacion).toBe(false);
    expect(validar([fila(2, { enLiquidacion: "NO" })]).productos[0]?.enLiquidacion).toBe(false);
  });

  it("Sí, sin importar mayúsculas ni tilde: el producto nuevo queda en liquidación", () => {
    for (const texto of ["Sí", "si", "SI"]) {
      const v = validar([fila(2, { enLiquidacion: texto })]);
      expect(v.errores).toEqual([]);
      expect(v.productos[0]?.enLiquidacion).toBe(true);
    }
  });

  it("no necesita precio ni permiso de precios", () => {
    const v = validar([fila(2, { enLiquidacion: "Sí", precio: null })], {
      puedeCambiarPrecios: false,
    });
    expect(v.errores).toEqual([]);
    expect(v.productos[0]?.enLiquidacion).toBe(true);
  });

  it("rechaza otro valor", () => {
    expect(errores([fila(2, { enLiquidacion: "x" })])).toEqual([
      { fila: 2, mensaje: "«En liquidación» dice «x»: escribe Sí o No (vacío = No)." },
    ]);
  });

  it("las filas de un mismo producto deben coincidir en «En liquidación»", () => {
    expect(errores([fila(2, { enLiquidacion: "Sí" }), fila(3, { talla: "L" })])).toEqual([
      { fila: 3, mensaje: "El producto POL020 tiene otro valor en «En liquidación» en la fila 2." },
    ]);
  });

  it("en un producto que ya existe no cambia nada: se avisa y se marca desde su ficha", () => {
    const v = validar([
      fila(2, { codigoProducto: "CAM014", talla: "S", color: "Rojo", enLiquidacion: "Sí" }),
    ]);
    expect(v.errores).toEqual([]);
    expect(v.productos[0]?.enLiquidacion).toBe(false);
    expect(v.avisos).toContainEqual({
      fila: 2,
      mensaje:
        "CAM014 ya existe y «En liquidación» no lo cambia: márcalo o desmárcalo desde el producto.",
    });
  });
});

describe("validarImportacion: tallas y colores", () => {
  it("avisa la talla que no existe en el grupo (ejemplo de la spec)", () => {
    expect(errores([fila(14, { talla: "XXXL" })])).toEqual([
      { fila: 14, mensaje: "La talla XXXL no existe en el grupo Ropa." },
    ]);
  });

  it("no confunde la M de Ropa con la M de Accesorios", () => {
    const vista = validar([fila(2, { codigoProducto: "ROD01", grupoTallas: "Accesorios" })]);
    expect(vista.productos[0]?.skus[0]?.tallaId).toBe("t-acce-m");
  });

  it("rechaza la talla desactivada", () => {
    expect(errores([fila(2, { talla: "XS" })])).toEqual([
      { fila: 2, mensaje: "La talla XS del grupo Ropa está desactivada." },
    ]);
  });

  it("pide el grupo cuando hay talla y la talla cuando hay grupo", () => {
    expect(errores([fila(2, { grupoTallas: null })])).toEqual([
      { fila: 2, mensaje: "Escribe el grupo de tallas de la talla M." },
    ]);
    expect(errores([fila(2, { talla: null })])).toEqual([
      { fila: 2, mensaje: "Falta la talla del grupo Ropa." },
    ]);
  });

  it("rechaza el grupo que no existe", () => {
    expect(errores([fila(2, { grupoTallas: "Medias" })])).toEqual([
      { fila: 2, mensaje: "El grupo de tallas «Medias» no existe." },
    ]);
  });

  it("rechaza el color que no existe y el desactivado", () => {
    expect(errores([fila(2, { color: "Fucsia" })])).toEqual([
      { fila: 2, mensaje: "El color «Fucsia» no existe." },
    ]);
    expect(errores([fila(2, { color: "Verde" })])).toEqual([
      { fila: 2, mensaje: "El color «Verde» está desactivado." },
    ]);
  });

  it("rechaza la misma combinación dos veces en el archivo", () => {
    expect(errores([fila(2), fila(3, { codigoBarras: null })])).toEqual([
      { fila: 3, mensaje: "La combinación POL020-M-NEG ya está en la fila 2." },
    ]);
  });

  it("junta todos los errores de una fila", () => {
    expect(errores([fila(2, { marca: "Puma", color: "Fucsia" })])).toEqual([
      { fila: 2, mensaje: "La marca «Puma» no existe." },
      { fila: 2, mensaje: "El color «Fucsia» no existe." },
    ]);
  });
});

describe("validarImportacion: códigos de barras", () => {
  it("acepta un EAN-13 de fábrica válido y un código propio", () => {
    const vista = validar([
      fila(2, { codigoBarras: "7751234567908" }),
      fila(3, { talla: "L", codigoBarras: "INT-POL-L" }),
    ]);
    expect(vista.errores).toEqual([]);
    expect(vista.productos[0]?.skus.map((s) => s.codigoBarras)).toEqual([
      "7751234567908",
      "INT-POL-L",
    ]);
  });

  it("rechaza el código repetido dentro del archivo", () => {
    expect(
      errores([
        fila(2, { codigoBarras: "7751234567908" }),
        fila(5, { talla: "L", codigoBarras: "7751234567908" }),
      ]),
    ).toEqual([{ fila: 5, mensaje: "El código de barras 7751234567908 ya está en la fila 2." }]);
  });

  it("rechaza el código que ya está en la base", () => {
    expect(errores([fila(2, { codigoBarras: "7751234567892" })])).toEqual([
      { fila: 2, mensaje: "El código de barras 7751234567892 ya está en otro SKU." },
    ]);
  });

  it("rechaza un EAN-13 con mal el dígito de control", () => {
    expect(errores([fila(2, { codigoBarras: "7751234567890" })])).toEqual([
      {
        fila: 2,
        mensaje:
          "El código de barras 7751234567890 tiene mal el dígito de control: revisa que esté bien escrito.",
      },
    ]);
  });

  it("rechaza los códigos internos 29…, que solo los genera el ERP", () => {
    expect(errores([fila(2, { codigoBarras: "2900000000018" })])).toEqual([
      {
        fila: 2,
        mensaje: "Los códigos que empiezan con 29 los genera el ERP: deja la celda vacía.",
      },
    ]);
  });

  it("rechaza un código con formato inválido", () => {
    expect(errores([fila(2, { codigoBarras: "ab" })])).toEqual([
      { fila: 2, mensaje: "El código de barras tiene de 4 a 32 letras, números o guiones (ab)." },
    ]);
  });
});

describe("validarImportacion: precios", () => {
  function escalas(valores: Valores) {
    const vista = validar([fila(2, valores)]);
    expect(vista.errores).toEqual([]);
    return vista.productos[0]?.skus[0]?.escalas;
  }

  it.each([
    ["59,90", "59.90"],
    ["59.9", "59.90"],
    ["60", "60.00"],
    ["S/ 59.90", "59.90"],
    ["S/59,9", "59.90"],
  ])("lee el precio %s como %s", (escrito, leido) => {
    expect(escalas({ precio: escrito })).toEqual([{ cantidadMinima: 1, precio: leido }]);
  });

  it("lee las dos escalas", () => {
    expect(
      escalas({ precio: "59.90", desde2: "6", precio2: "52", desde3: "12", precio3: "47,00" }),
    ).toEqual([
      { cantidadMinima: 1, precio: "59.90" },
      { cantidadMinima: 6, precio: "52.00" },
      { cantidadMinima: 12, precio: "47.00" },
    ]);
  });

  it("sin precio, el SKU se crea sin precio", () => {
    expect(escalas({ precio: null })).toEqual([]);
  });

  it.each([
    ["59.905", "«Precio» tiene más de 2 decimales (59.905)."],
    // catalogo.md, punto 13: la carga por Excel usa la misma validación que la pantalla
    ["59.95", "El precio desde 1 unidades (S/ 59.95) debe ser múltiplo de S/ 0.10."],
    ["abc", "«Precio» no es un monto válido (abc)."],
    ["1.059,90", "«Precio» no es un monto válido (1.059,90)."],
    ["-10", "«Precio» no es un monto válido (-10)."],
    ["0", "«Precio» debe ser mayor que cero."],
    ["0,00", "«Precio» debe ser mayor que cero."],
  ])("rechaza el precio %s", (escrito, mensaje) => {
    expect(errores([fila(2, { precio: escrito })])).toEqual([{ fila: 2, mensaje }]);
  });

  it("rechaza una escala más cara que la anterior", () => {
    expect(errores([fila(2, { precio: "59.90", desde2: "6", precio2: "65" })])).toEqual([
      {
        fila: 2,
        mensaje: "Desde 6 unidades el precio (S/ 65.00) no puede ser mayor que desde 1 (S/ 59.90).",
      },
    ]);
  });

  it("pide las dos mitades de cada escala", () => {
    expect(errores([fila(2, { desde2: "6" })])).toEqual([
      { fila: 2, mensaje: "Escribe «Precio 2» para «Desde 2»." },
    ]);
    expect(errores([fila(2, { precio3: "47" })])).toEqual([
      { fila: 2, mensaje: "Escribe «Desde 3» para «Precio 3»." },
    ]);
  });

  it("pide el precio desde 1 unidad cuando hay escalas", () => {
    expect(errores([fila(2, { precio: null, desde2: "6", precio2: "52" })])).toEqual([
      { fila: 2, mensaje: "Escribe «Precio»: las escalas necesitan el precio desde 1 unidad." },
    ]);
  });

  it.each(["1", "0", "6.5", "seis"])("rechaza «Desde 2» = %s", (desde) => {
    expect(errores([fila(2, { desde2: desde, precio2: "52" })])).toEqual([
      { fila: 2, mensaje: `«Desde 2» debe ser un número entero mayor que 1 (${desde}).` },
    ]);
  });

  it("rechaza dos escalas con la misma cantidad", () => {
    expect(
      errores([
        fila(2, { precio: "59.90", desde2: "6", precio2: "52", desde3: "6", precio3: "47" }),
      ]),
    ).toEqual([{ fila: 2, mensaje: "La cantidad 6 está repetida." }]);
  });

  it("quien no puede cambiar precios no sube filas con precio", () => {
    const sinPermiso = { puedeCambiarPrecios: false };
    expect(errores([fila(2)], sinPermiso)).toEqual([
      { fila: 2, mensaje: "No puedes poner precios: deja vacías las columnas de precio." },
    ]);
    expect(errores([fila(2, { precio: null, desde2: "6", precio2: "52" })], sinPermiso)).toEqual([
      { fila: 2, mensaje: "No puedes poner precios: deja vacías las columnas de precio." },
    ]);
    const vista = validar([fila(2, { precio: null })], sinPermiso);
    expect(vista.errores).toEqual([]);
    expect(vista.productos[0]?.skus[0]?.escalas).toEqual([]);
  });
});

describe("validarImportacion: productos que ya existen", () => {
  const CAMISETA: Valores = {
    codigoProducto: "CAM014",
    nombre: "Camiseta Pro",
    categoria: "Fútbol > Camisetas",
    marca: "Nike",
    grupoTallas: "Ropa",
    talla: "M",
    color: "Azul",
    precio: "59.90",
  };
  const camiseta = (numero: number, valores: Valores = {}) => fila(numero, valores, CAMISETA);

  it("omite el SKU que ya existe y lo avisa, sin error", () => {
    expect(validar([camiseta(2)])).toEqual({
      productos: [],
      omitidos: [
        {
          fila: 2,
          codigoSku: "CAM014-M-AZU",
          mensaje: "Ya existe: se omite (no cambia su precio ni sus códigos).",
        },
      ],
      avisos: [],
      errores: [],
    });
  });

  it("reconoce el producto aunque el código venga en minúsculas", () => {
    expect(validar([camiseta(2, { codigoProducto: "cam014" })]).omitidos).toHaveLength(1);
  });

  it("agrega la combinación nueva (un color nuevo) al producto existente", () => {
    const vista = validar([camiseta(2), camiseta(3, { talla: "S", color: "Rojo" })]);
    expect(vista.errores).toEqual([]);
    expect(vista.omitidos.map((o) => o.codigoSku)).toEqual(["CAM014-M-AZU"]);
    expect(vista.productos).toEqual([
      {
        existenteId: "prod-cam014",
        codigo: "CAM014",
        nombre: "Camiseta Pro",
        categoriaId: "cat-camisetas",
        marcaId: "marca-nike",
        grupoTallaId: "g-ropa",
        publico: "hombre",
        deporteIds: ["dep-futbol"],
        publicar: false,
        enLiquidacion: false,
        skus: [
          {
            fila: 3,
            tallaId: "t-ropa-s",
            colorId: "c-rojo",
            codigoSku: "CAM014-S-ROJ",
            codigoBarras: null,
            escalas: [{ cantidadMinima: 1, precio: "59.90" }],
          },
        ],
      },
    ]);
  });

  it.each([
    [
      "nombre",
      { nombre: "Camiseta Pro 2026" },
      "CAM014 ya existe con el nombre «Camiseta Pro»: se mantiene el del ERP.",
    ],
    [
      "categoría",
      { categoria: "Fútbol > Pelotas" },
      "CAM014 ya existe en la categoría «Fútbol > Camisetas»: se mantiene la del ERP.",
    ],
    ["marca", { marca: "Adidas" }, "CAM014 ya existe con la marca «Nike»: se mantiene la del ERP."],
    ["sin marca", { marca: null }, "CAM014 ya existe con la marca «Nike»: se mantiene la del ERP."],
  ])("si el %s no coincide con el del ERP, avisa y mantiene el del ERP", (_c, cambio, mensaje) => {
    const vista = validar([camiseta(2, { talla: "S", ...cambio })]);
    expect(vista.errores).toEqual([]);
    expect(vista.avisos).toEqual([{ fila: 2, mensaje }]);
    expect(vista.productos[0]).toMatchObject({
      nombre: "Camiseta Pro",
      categoriaId: "cat-camisetas",
      marcaId: "marca-nike",
    });
  });

  it("busca la talla en el grupo del producto del ERP, no en el del archivo", () => {
    expect(errores([camiseta(2, { grupoTallas: "Calzado", talla: "38" })])).toEqual([
      { fila: 2, mensaje: "La talla 38 no existe en el grupo Ropa de CAM014." },
    ]);
  });

  it("avisa una sola vez por producto aunque tenga varias filas", () => {
    const vista = validar([
      camiseta(2, { nombre: "Otra", talla: "S" }),
      camiseta(3, { nombre: "Otra", talla: "S", color: "Rojo" }),
    ]);
    expect(vista.avisos).toHaveLength(1);
  });

  it("el SKU omitido no exige permiso de precios", () => {
    const vista = validar([camiseta(2)], { puedeCambiarPrecios: false });
    expect(vista.errores).toEqual([]);
    expect(vista.omitidos).toHaveLength(1);
  });
});
