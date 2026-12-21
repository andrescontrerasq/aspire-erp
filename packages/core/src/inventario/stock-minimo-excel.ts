// Stock mínimo por Excel (docs/modulos/inventario.md, sección 16.4). Funciones puras: leen la hoja
// ya abierta (celdas) y arman la plantilla. Abrir y escribir el .xlsx vive en el ERP (misma
// librería y límites que la carga del catálogo); guardar, en `guardarStockMinimos`.
import { esErrorDeNegocio } from "../errores";
import { validarAlmacenParaMinimo, validarMinimoMaximo } from "./stock-minimo";

/** Lo que entrega el lector de Excel por celda. */
export type CeldaStockMinimo = string | number | boolean | Date | null;

export const MAX_FILAS_STOCK_MINIMO_EXCEL = 2000;

/** Columnas de la plantilla, en orden. La descripción es solo de guía. */
export const COLUMNAS_STOCK_MINIMO_EXCEL = [
  { clave: "codigoSku", encabezado: "Código de SKU", obligatoria: true },
  { clave: "descripcion", encabezado: "Descripción", obligatoria: false },
  { clave: "almacen", encabezado: "Almacén", obligatoria: true },
  { clave: "minimo", encabezado: "Mínimo", obligatoria: true },
  { clave: "maximo", encabezado: "Máximo", obligatoria: true },
] as const;

type ColumnaLeida = "codigoSku" | "almacen" | "minimo" | "maximo";
const LEIDAS: readonly ColumnaLeida[] = ["codigoSku", "almacen", "minimo", "maximo"];

/** Los SKU y almacenes que existen, para reconocer los códigos del archivo. */
export interface ReferenciasStockMinimo {
  skus: readonly { skuId: string; codigoSku: string }[];
  /** Todos los almacenes activos, también el de tránsito (para decir por qué se rechaza). */
  almacenes: readonly {
    almacenId: string;
    /** Código del local (CEN, TDA1…); `null` en el de tránsito. */
    codigo: string | null;
    nombre: string;
    tipo: "normal" | "transito" | "personalizacion" | "garantia";
  }[];
}

/** Un cambio a guardar. `minimo = null` quita el mínimo (y el máximo). */
export interface CambioStockMinimo {
  skuId: string;
  almacenId: string;
  minimo: number | null;
  maximo: number | null;
}

/** `fila = null` cuando el problema es del archivo entero. */
export interface MensajeStockMinimoExcel {
  fila: number | null;
  mensaje: string;
}

export interface StockMinimoExcel {
  /** Si hay errores va vacía: todo o nada. */
  cambios: CambioStockMinimo[];
  errores: MensajeStockMinimoExcel[];
}

/** Minúsculas, sin tildes y con los espacios juntos. */
function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function vacia(celda: CeldaStockMinimo | undefined): boolean {
  return (
    celda === undefined || celda === null || (typeof celda === "string" && celda.trim() === "")
  );
}

function texto(celda: CeldaStockMinimo | undefined): string | null {
  if (vacia(celda)) return null;
  if (typeof celda === "string") return celda.trim();
  if (typeof celda === "number" && Number.isFinite(celda)) return String(celda);
  return null;
}

/** Entero escrito o numérico; `undefined` = vacía; `null` = no es un entero ≥ 0. */
function entero(celda: CeldaStockMinimo | undefined): number | null | undefined {
  if (vacia(celda)) return undefined;
  if (typeof celda === "number") return Number.isInteger(celda) && celda >= 0 ? celda : null;
  if (typeof celda === "string" && /^\d+$/.test(celda.trim())) return Number(celda.trim());
  return null;
}

/** Lee la hoja de mínimos y la cruza con los SKU y almacenes que existen. */
export function leerStockMinimoExcel(
  hoja: readonly (readonly CeldaStockMinimo[])[],
  referencias: ReferenciasStockMinimo,
): StockMinimoExcel {
  const conError = (errores: MensajeStockMinimoExcel[]): StockMinimoExcel => ({
    cambios: [],
    errores,
  });

  const [encabezados, ...resto] = hoja;
  if (!encabezados || encabezados.every((c) => vacia(c))) {
    return conError([
      { fila: null, mensaje: "La primera fila debe tener los encabezados de la plantilla." },
    ]);
  }
  const indice = new Map<string, number>();
  encabezados.forEach((celda, i) => {
    if (typeof celda !== "string") return;
    const columna = COLUMNAS_STOCK_MINIMO_EXCEL.find(
      (c) => normalizar(c.encabezado) === normalizar(celda),
    );
    if (columna && !indice.has(columna.clave)) indice.set(columna.clave, i);
  });
  const faltan = COLUMNAS_STOCK_MINIMO_EXCEL.filter((c) => c.obligatoria && !indice.has(c.clave));
  if (faltan.length > 0) {
    return conError(
      faltan.map((c) => ({ fila: 1, mensaje: `Falta la columna «${c.encabezado}».` })),
    );
  }

  const filas: { fila: number; celdas: Record<ColumnaLeida, CeldaStockMinimo | undefined> }[] = [];
  resto.forEach((celdas, i) => {
    if (celdas.every((c) => vacia(c))) return;
    const leidas = {} as Record<ColumnaLeida, CeldaStockMinimo | undefined>;
    for (const clave of LEIDAS) leidas[clave] = celdas[indice.get(clave) ?? -1];
    filas.push({ fila: i + 2, celdas: leidas });
  });
  if (filas.length > MAX_FILAS_STOCK_MINIMO_EXCEL) {
    return conError([
      {
        fila: null,
        mensaje: `El archivo tiene ${String(filas.length)} filas; el máximo es ${String(MAX_FILAS_STOCK_MINIMO_EXCEL)}.`,
      },
    ]);
  }

  const skuPorCodigo = new Map(referencias.skus.map((s) => [normalizar(s.codigoSku), s]));
  const almacenesPorClave = new Map<string, ReferenciasStockMinimo["almacenes"][number][]>();
  for (const a of referencias.almacenes) {
    for (const clave of new Set([a.codigo, a.nombre].filter((c) => c !== null))) {
      const lista = almacenesPorClave.get(normalizar(clave)) ?? [];
      lista.push(a);
      almacenesPorClave.set(normalizar(clave), lista);
    }
  }

  const errores: MensajeStockMinimoExcel[] = [];
  const cambios: CambioStockMinimo[] = [];
  const filaDe = new Map<string, number>();

  for (const { fila, celdas } of filas) {
    const error = (mensaje: string) => errores.push({ fila, mensaje });

    const codigoSku = texto(celdas.codigoSku);
    const codigoAlmacen = texto(celdas.almacen);
    if (codigoSku === null) {
      error("Falta el código de SKU.");
      continue;
    }
    if (codigoAlmacen === null) {
      error("Falta el almacén (código del local, por ejemplo TDA1).");
      continue;
    }
    const sku = skuPorCodigo.get(normalizar(codigoSku));
    if (!sku) {
      error(`El SKU ${codigoSku} no existe.`);
      continue;
    }
    const todos = almacenesPorClave.get(normalizar(codigoAlmacen)) ?? [];
    // El código del local también nombra su almacén de personalización (se crea solo con el
    // primer pedido; PZ-P4), que no lleva mínimo: si hay alguno normal, cuentan solo los normales.
    const normales = todos.filter((a) => a.tipo === "normal");
    const candidatos = normales.length > 0 ? normales : todos;
    const [almacen] = candidatos;
    if (!almacen) {
      error(`El almacén ${codigoAlmacen} no existe.`);
      continue;
    }
    if (candidatos.length > 1) {
      error(`${codigoAlmacen} corresponde a varios almacenes: escribe el nombre del almacén.`);
      continue;
    }
    try {
      validarAlmacenParaMinimo(almacen);
    } catch (e) {
      if (!esErrorDeNegocio(e)) throw e;
      error(e.message);
      continue;
    }
    const clave = `${almacen.almacenId}:${sku.skuId}`;
    const anterior = filaDe.get(clave);
    if (anterior !== undefined) {
      error(`El SKU ${sku.codigoSku} en ${codigoAlmacen} ya está en la fila ${String(anterior)}.`);
      continue;
    }
    filaDe.set(clave, fila);

    const minimo = entero(celdas.minimo);
    const maximo = entero(celdas.maximo);
    if (minimo === null) {
      error("«Mínimo» debe ser un número entero, 0 o mayor (0 quita el mínimo).");
      continue;
    }
    if (maximo === null) {
      error("«Máximo» debe ser un número entero mayor que 0, o quedar vacío.");
      continue;
    }
    if (minimo === undefined) {
      if (maximo !== undefined) error("Para poner un máximo escribe también el mínimo.");
      continue; // Sin cambio.
    }
    if (minimo === 0) {
      cambios.push({ skuId: sku.skuId, almacenId: almacen.almacenId, minimo: null, maximo: null });
      continue;
    }
    try {
      validarMinimoMaximo({ minimo, maximo: maximo ?? null });
    } catch (e) {
      if (!esErrorDeNegocio(e)) throw e;
      error(e.message);
      continue;
    }
    cambios.push({
      skuId: sku.skuId,
      almacenId: almacen.almacenId,
      minimo,
      maximo: maximo ?? null,
    });
  }

  if (errores.length > 0) return conError(errores);
  if (cambios.length === 0) {
    return conError([{ fila: null, mensaje: "El archivo no trae ningún mínimo." }]);
  }
  return { cambios, errores: [] };
}

// ── Plantilla ───────────────────────────────────────────────────────────────

export interface FilaPlantillaStockMinimo {
  codigoSku: string;
  descripcion: string;
  /** Código del local del almacén. */
  almacen: string;
  minimo: number | null;
  maximo: number | null;
}

/** Encabezados y una fila por SKU y almacén, con los valores actuales. */
export function filasPlantillaStockMinimo(
  filas: readonly FilaPlantillaStockMinimo[],
): CeldaStockMinimo[][] {
  return [
    COLUMNAS_STOCK_MINIMO_EXCEL.map((c) => c.encabezado),
    ...filas.map((f) => [f.codigoSku, f.descripcion, f.almacen, f.minimo, f.maximo]),
  ];
}
