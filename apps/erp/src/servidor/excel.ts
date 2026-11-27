// Lectura y escritura de .xlsx para la carga del catálogo (docs/modulos/catalogo.md, sección 7).
// Solo servidor. Las reglas (encabezados, celdas, validación) viven en `core`.
import {
  COLUMNAS_IMPORTACION,
  ErrorDeNegocio,
  type CategoriaArbol,
  type Celda,
  type GrupoConTallas,
} from "@aspire/core";
import { readSheet } from "read-excel-file/universal";
import { verificarTamanoZip } from "./zip";
import writeExcelFile, { type SheetData } from "write-excel-file/node";

export const HOJA_PRODUCTOS = "Productos";
/** Un archivo de 2 000 filas pesa unos 150 KB: 1 MB deja margen sin abrir la puerta a abusos. */
export const MAX_BYTES_EXCEL = 1024 * 1024;

const TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Primera hoja llamada "Productos" (o la primera, si se le cambió el nombre), como celdas. */
export async function leerExcel(archivo: File): Promise<Celda[][]> {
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
    return (await leerHojaProductos(contenido)) as Celda[][];
  } catch (error) {
    if (error instanceof ErrorDeNegocio) throw error;
    throw new ErrorDeNegocio(
      "EXCEL_INVALIDO",
      "No se pudo leer el archivo. Revisa que sea la plantilla de Aspire guardada como .xlsx.",
      { cause: error },
    );
  }
}

async function leerHojaProductos(contenido: ArrayBuffer) {
  try {
    return await readSheet(contenido, HOJA_PRODUCTOS);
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
  grupos: readonly GrupoConTallas[];
  colores: readonly { nombre: string; abreviatura: string; activo: boolean }[];
}

/**
 * Plantilla: la hoja "Productos" solo con encabezados (así un ejemplo olvidado no se
 * importa) y una hoja de ayuda con un ejemplo y los valores válidos de hoy.
 */
export async function generarPlantilla(valores: ValoresPlantilla): Promise<Buffer> {
  const encabezados: SheetData = [
    COLUMNAS_IMPORTACION.map((c) => ({ value: c.encabezado, ...negrita })),
  ];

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
    [null],
    [{ value: "Ejemplo", fontWeight: "bold" }],
    COLUMNAS_IMPORTACION.map((c) => ({ value: c.encabezado, ...negrita })),
    ...ejemplo.map((fila) => fila.map((v) => (v === null ? null : { value: v }))),
    [null],
    [{ value: "Valores válidos hoy", fontWeight: "bold" }],
    ...listas.flatMap(([titulo, items]) => [
      [{ value: titulo, ...negrita }],
      ...items.map((i) => [{ value: i }]),
    ]),
  ];

  const anchos = COLUMNAS_IMPORTACION.map((c) => ({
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
