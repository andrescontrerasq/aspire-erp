// Lectura y escritura de .xlsx: carga del catálogo (docs/modulos/catalogo.md, sección 7) y costos
// del inventario inicial (docs/modulos/inventario.md, sección 5).
// Solo servidor. Las reglas (encabezados, celdas, validación) viven en `core`.
import {
  COLUMNAS_IMPORTACION,
  COLUMNAS_OPCIONALES_IMPORTACION,
  ErrorDeNegocio,
  type CategoriaArbol,
  type Celda,
  type CeldaReporte,
  type CeldaCostos,
  type CeldaStockMinimo,
  type GrupoConTallas,
  type HojaReporte,
} from "@aspire/core";
import { readSheet } from "read-excel-file/universal";
import { verificarTamanoZip } from "./zip";
import writeExcelFile, { type Cell, type SheetData } from "write-excel-file/node";

export const HOJA_PRODUCTOS = "Productos";
/** Un archivo de 2 000 filas pesa unos 150 KB: 1 MB deja margen sin abrir la puerta a abusos. */
export const MAX_BYTES_EXCEL = 1024 * 1024;

const TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** La hoja con ese nombre (o la primera, si se le cambió el nombre), como celdas. */
export async function leerExcel(archivo: File, nombreHoja = HOJA_PRODUCTOS): Promise<Celda[][]> {
  if (archivo.size === 0) {
    throw new ErrorDeNegocio("EXCEL_VACIO", "Elige el archivo de Excel que vas a importar.");
  }
  if (archivo.size > MAX_BYTES_EXCEL) {
    throw new ErrorDeNegocio("EXCEL_GRANDE", "El archivo pesa más de 1 MB: divídelo en partes.");
  }
  if (!archivo.name.toLowerCase().endsWith(".xlsx")) {
    throw new ErrorDeNegocio(
      "EXCEL_FORMATO",
      "El archivo debe ser .xlsx: en Excel, usa Guardar como → Libro de Excel.",
    );
  }
  const contenido = await archivo.arrayBuffer();
  // Un .xlsx es un zip: se mira su tamaño descomprimido antes de abrirlo (bomba de zip).
  verificarTamanoZip(contenido);
  try {
    return await leerHojaLlamada(contenido, nombreHoja);
  } catch (error) {
    if (error instanceof ErrorDeNegocio) throw error;
    throw new ErrorDeNegocio(
      "EXCEL_INVALIDO",
      "No se pudo leer el archivo. Revisa que sea la plantilla de Aspire guardada como .xlsx.",
      { cause: error },
    );
  }
}

async function leerHojaLlamada(contenido: ArrayBuffer, nombreHoja: string) {
  try {
    return await readSheet(contenido, nombreHoja);
  } catch (error) {
    if (error instanceof Error && error.name === "SheetNotFoundError") {
      return readSheet(contenido, 1);
    }
    throw error;
  }
}

const negrita = { fontWeight: "bold", backgroundColor: "#e8eaf6" } as const;

/** Valores válidos de hoy, para que la plantilla sirva de guía. */
export interface ValoresPlantilla {
  categorias: readonly CategoriaArbol[];
  marcas: readonly { nombre: string; activo: boolean }[];
  deportes?: readonly { nombre: string; activo: boolean }[];
  grupos: readonly GrupoConTallas[];
  colores: readonly { nombre: string; abreviatura: string; activo: boolean }[];
}

/**
 * Plantilla: la hoja "Productos" solo con encabezados (así un ejemplo olvidado no se
 * importa) y una hoja de ayuda con un ejemplo y los valores válidos de hoy.
 */
export async function generarPlantilla(valores: ValoresPlantilla): Promise<Buffer> {
  const columnas = [...COLUMNAS_IMPORTACION, ...COLUMNAS_OPCIONALES_IMPORTACION];
  const encabezados: SheetData = [columnas.map((c) => ({ value: c.encabezado, ...negrita }))];

  const ejemplo: (string | number | null)[][] = [
    [
      "CAM014",
      "Camiseta Pro",
      "Fútbol > Camisetas",
      "Nike",
      "Ropa",
      "M",
      "Azul",
      null,
      59.9,
      6,
      52,
      12,
      47,
      "Fútbol, Running",
      "Hombre",
      "Sí",
      "No",
    ],
    [
      "CAM014",
      "Camiseta Pro",
      "Fútbol > Camisetas",
      "Nike",
      "Ropa",
      "L",
      "Azul",
      "7751234567908",
      59.9,
      6,
      52,
      12,
      47,
      "Fútbol, Running",
      "Hombre",
      "Sí",
      "No",
    ],
    [
      "PEL005",
      "Pelota Liga",
      "Fútbol > Pelotas",
      null,
      "Pelota",
      "5",
      "Blanco",
      null,
      89.9,
      null,
      null,
      null,
      null,
      "Fútbol",
      "Unisex",
      null,
      "Sí",
    ],
  ];

  const categorias = valores.categorias
    .filter((c) => c.activo)
    .flatMap((c) => {
      const hijas = c.hijas.filter((h) => h.activo);
      return hijas.length ? hijas.map((h) => `${c.nombre} > ${h.nombre}`) : [c.nombre];
    });
  const listas: [string, string[]][] = [
    ["Categorías", categorias],
    ["Marcas", valores.marcas.filter((m) => m.activo).map((m) => m.nombre)],
    ["Deportes", (valores.deportes ?? []).filter((d) => d.activo).map((d) => d.nombre)],
    ["Público", ["Hombre", "Mujer", "Niño", "Niña", "Unisex"]],
    ["Publicar", ["Sí", "No"]],
    ["En liquidación", ["Sí", "No"]],
    [
      "Grupos de tallas: tallas",
      valores.grupos.map(
        (g) =>
          `${g.nombre}: ${g.tallas
            .filter((t) => t.activo)
            .map((t) => t.nombre)
            .join(", ")}`,
      ),
    ],
    [
      "Colores (nombre o abreviatura)",
      valores.colores.filter((c) => c.activo).map((c) => `${c.nombre} (${c.abreviatura})`),
    ],
  ];

  const ayuda: SheetData = [
    [{ value: "Cómo llenar la hoja «Productos»", fontWeight: "bold" }],
    [
      "Una fila por SKU (modelo + talla + color). Las filas del mismo modelo repiten código, nombre, categoría, marca y grupo.",
    ],
    [
      "Código de barras vacío: el ERP genera uno interno. Si lo escribes, guarda la celda como texto para no perder ceros.",
    ],
    [
      "Precio con IGV, desde 1 unidad. «Desde 2» y «Precio 2» (y 3) son las escalas por volumen; pueden ir vacías.",
    ],
    ["Si el producto ya existe, solo se agregan las combinaciones nuevas; lo demás se omite."],
    [
      "«Deportes» (varios separados por coma) y «Público» son opcionales. Vacío: sin deportes y Unisex. Solo valen en productos nuevos.",
    ],
    [
      "«Publicar» (opcional): Sí publica el producto nuevo en la tienda web al cargarlo; vacío o No, no. Para publicar, cada fila del producto necesita precio. Un producto que ya existe se publica desde su ficha.",
    ],
    [
      "«En liquidación» (opcional): Sí marca el producto nuevo en liquidación (ningún cupón le aplica); vacío o No, no. No necesita precio. Un producto que ya existe se marca desde su ficha.",
    ],
    [null],
    [{ value: "Ejemplo", fontWeight: "bold" }],
    columnas.map((c) => ({ value: c.encabezado, ...negrita })),
    ...ejemplo.map((fila) => fila.map((v) => (v === null ? null : { value: v }))),
    [null],
    [{ value: "Valores válidos hoy", fontWeight: "bold" }],
    ...listas.flatMap(([titulo, items]) => [
      [{ value: titulo, ...negrita }],
      ...items.map((i) => [{ value: i }]),
    ]),
  ];

  const anchos = columnas.map((c) => ({
    width: Math.max(12, c.encabezado.length + 4),
  }));
  return writeExcelFile([
    { data: encabezados, sheet: HOJA_PRODUCTOS, columns: anchos, stickyRowsCount: 1 },
    { data: ayuda, sheet: "Ayuda", columns: [{ width: 22 }, ...anchos.slice(1)] },
  ]).toBuffer();
}

export const CABECERAS_PLANTILLA = {
  "Content-Type": TIPO_XLSX,
  "Content-Disposition": 'attachment; filename="plantilla-productos-aspire.xlsx"',
  "Cache-Control": "no-store",
} as const;

// ── Costos del inventario inicial ───────────────────────────────────────────

export const HOJA_COSTOS = "Costos";

/**
 * Plantilla de costos de una toma inicial: la hoja «Costos» con lo contado y los costos que
 * ya tiene, y una hoja de ayuda. Las filas las arma `core` (`filasPlantillaCostos`).
 */
export async function generarPlantillaCostos(filas: readonly CeldaCostos[][]): Promise<Buffer> {
  const [encabezados = [], ...resto] = filas;
  const datos: SheetData = [
    encabezados.map((v) => ({ value: String(v), ...negrita })),
    ...resto.map((fila) =>
      fila.map((v) => {
        if (v === null) return null;
        // La fila del producto (sin código de SKU) en negrita, como en la pantalla.
        const esProducto = fila[1] === null;
        // Los códigos como texto: Excel no debe convertir "001234" en 1234.
        const valor = typeof v === "number" || typeof v === "boolean" ? v : String(v);
        return esProducto ? { value: valor, fontWeight: "bold" as const } : { value: valor };
      }),
    ),
  ];
  const ayuda: SheetData = [
    [{ value: "Cómo llenar la hoja «Costos»", fontWeight: "bold" }],
    ["Costo unitario SIN IGV (si pagaste S/ 35.40 con IGV, son S/ 30.00)."],
    [
      "La fila del producto (sin código de SKU) vale para todas sus tallas y colores. Si una talla costó distinto, pon su costo en la fila de ese SKU.",
    ],
    ["Si no conoces el costo, pon uno aproximado y escribe «sí» en «Estimado»."],
    ["Las filas sin costo se dejan como están. «Descripción» y «Unidades» son solo de guía."],
    [
      "Al subir el archivo, los costos se copian a la pantalla: revísalos y pulsa «Guardar costos».",
    ],
  ];
  return writeExcelFile([
    {
      data: datos,
      sheet: HOJA_COSTOS,
      columns: [
        { width: 20 },
        { width: 22 },
        { width: 34 },
        { width: 10 },
        { width: 15 },
        { width: 10 },
      ],
      stickyRowsCount: 1,
    },
    { data: ayuda, sheet: "Ayuda", columns: [{ width: 110 }] },
  ]).toBuffer();
}

export function cabecerasPlantillaCostos(numeroToma: string) {
  const nombre = `costos-${numeroToma.replace(/[^\w-]/g, "")}.xlsx`;
  return {
    "Content-Type": TIPO_XLSX,
    "Content-Disposition": `attachment; filename="${nombre}"`,
    "Cache-Control": "no-store",
  } as const;
}

// ── Stock mínimo ────────────────────────────────────────────────────────────

export const HOJA_STOCK_MINIMO = "Stock mínimo";

/**
 * Plantilla de stock mínimo: la hoja «Stock mínimo» con una fila por SKU y los valores actuales,
 * y una hoja de ayuda. Las filas las arma `core` (`filasPlantillaStockMinimo`).
 */
export async function generarPlantillaStockMinimo(
  filas: readonly CeldaStockMinimo[][],
): Promise<Buffer> {
  const [encabezados = [], ...resto] = filas;
  const datos: SheetData = [
    encabezados.map((v) => ({ value: String(v), ...negrita })),
    ...resto.map((fila) =>
      fila.map((v) => {
        if (v === null) return null;
        // Los códigos como texto: Excel no debe convertir "001234" en 1234.
        return typeof v === "number" ? { value: v, type: Number } : { value: String(v) };
      }),
    ),
  ];
  const ayuda: SheetData = [
    [{ value: "Cómo llenar la hoja «Stock mínimo»", fontWeight: "bold" }],
    [
      "Mínimo: cuando lo disponible queda por debajo, hay que reponer. Un número entero mayor que 0.",
    ],
    ["Máximo (opcional): hasta dónde se repone. Vacío = el doble del mínimo."],
    ["Mínimo vacío = sin cambio. Mínimo 0 = quitar el mínimo (y el máximo)."],
    ["«Descripción» es solo de guía. «Almacén» es el código del local (por ejemplo TDA1)."],
    [
      "Si una fila tiene un error, no se carga nada. Al subir el archivo, los valores se copian a la pantalla: revísalos y pulsa «Guardar».",
    ],
  ];
  return writeExcelFile([
    {
      data: datos,
      sheet: HOJA_STOCK_MINIMO,
      columns: [{ width: 20 }, { width: 44 }, { width: 12 }, { width: 10 }, { width: 10 }],
      stickyRowsCount: 1,
    },
    { data: ayuda, sheet: "Ayuda", columns: [{ width: 110 }] },
  ]).toBuffer();
}

export function cabecerasPlantillaStockMinimo(codigoLocal: string) {
  const nombre = `stock-minimo-${codigoLocal.replace(/[^\w-]/g, "")}.xlsx`;
  return {
    "Content-Type": TIPO_XLSX,
    "Content-Disposition": `attachment; filename="${nombre}"`,
    "Cache-Control": "no-store",
  } as const;
}

// ── Reportes de Análisis ────────────────────────────────────────────────────

const fechaLima = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** Una celda de reporte de `core` como celda de Excel: soles y % como número con formato. */
function celdaDeReporte(c: CeldaReporte, encabezado: boolean): Cell {
  if (c === null) return null;
  if (typeof c === "string") return encabezado ? { value: c, ...negrita } : { value: c };
  if (typeof c === "number") return { value: c, type: Number };
  // El texto decimal de `core` pasa a número solo para que Excel pueda sumar y ordenar.
  if ("soles" in c) return { value: Number(c.soles), type: Number, format: "#,##0.00" };
  if ("pct" in c)
    return c.pct === null ? null : { value: Number(c.pct), type: Number, format: "0.0" };
  return c.fecha ? { value: fechaLima.format(c.fecha) } : null;
}

/** El Excel de un reporte, con los mismos números que la pantalla (analisis.md, sección 3). */
export async function generarReporteExcel(hojas: readonly HojaReporte[]): Promise<Buffer> {
  return writeExcelFile(
    hojas.map((h) => {
      // La primera fila que tiene más de una celda de texto es el encabezado.
      const indiceEncabezado = h.filas.findIndex(
        (f) => f.length > 2 && f.every((c) => typeof c === "string"),
      );
      const columnas = Math.max(...h.filas.map((f) => f.length), 1);
      return {
        sheet: h.nombre,
        data: h.filas.map((f, i) =>
          f.length === 0 ? [null] : f.map((c) => celdaDeReporte(c, i === indiceEncabezado)),
        ),
        columns: Array.from({ length: columnas }, (_, i) => ({ width: i === 0 ? 34 : 16 })),
      };
    }),
  ).toBuffer();
}

export function cabecerasReporte(nombre: string) {
  return {
    "Content-Type": TIPO_XLSX,
    "Content-Disposition": `attachment; filename="${nombre.replace(/[^\w-]/g, "")}.xlsx"`,
    "Cache-Control": "no-store",
  } as const;
}
