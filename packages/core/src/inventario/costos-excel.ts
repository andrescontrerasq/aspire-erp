// Costos del inventario inicial por Excel (docs/modulos/inventario.md, sección 5).
// Funciones puras: leen la hoja ya abierta (celdas) y arman la plantilla. Abrir y escribir
// el .xlsx vive en el ERP; guardar, en `guardarCostosIniciales`.
import { aTexto, comparar, monto, redondear } from "../dinero";
import { DECIMALES_COSTO } from "./kardex";

/** Lo que entrega el lector de Excel por celda. */
export type CeldaCostos = string | number | boolean | Date | null;

export const MAX_FILAS_COSTOS_EXCEL = 2000;

/** Columnas de la plantilla, en orden. Descripción y unidades son solo de guía. */
export const COLUMNAS_COSTOS_EXCEL = [
  { clave: "codigoProducto", encabezado: "Código de producto", obligatoria: true },
  { clave: "codigoSku", encabezado: "Código de SKU", obligatoria: true },
  { clave: "descripcion", encabezado: "Descripción", obligatoria: false },
  { clave: "unidades", encabezado: "Unidades", obligatoria: false },
  { clave: "costo", encabezado: "Costo sin IGV", obligatoria: true },
  { clave: "estimado", encabezado: "Estimado", obligatoria: true },
] as const;

type ColumnaLeida = "codigoProducto" | "codigoSku" | "costo" | "estimado";
const LEIDAS: readonly ColumnaLeida[] = ["codigoProducto", "codigoSku", "costo", "estimado"];
const ENCABEZADO: Record<ColumnaLeida, string> = {
  codigoProducto: "Código de producto",
  codigoSku: "Código de SKU",
  costo: "Costo sin IGV",
  estimado: "Estimado",
};

/** Lo contado en la toma, para reconocer los códigos del archivo. */
export interface ProductoDeLaToma {
  productoId: string;
  codigo: string;
  skus: readonly { skuId: string; codigoSku: string }[];
}

/** `fila = null` cuando el problema es del archivo entero. */
export interface MensajeCostosExcel {
  fila: number | null;
  mensaje: string;
}

export interface CostosExcel {
  /** Costos sin IGV con 6 decimales, listos para `guardarCostosIniciales`. */
  porProducto: { productoId: string; costo: string; estimado: boolean }[];
  porSku: { skuId: string; costo: string; estimado: boolean }[];
  /** Si hay alguno, las listas de arriba van vacías: todo o nada. */
  errores: MensajeCostosExcel[];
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

/** Excel guarda 15 cifras significativas: lo que pase de ahí es ruido del `float`. */
function numeroATexto(n: number): string {
  return String(Number(n.toPrecision(15)));
}

type Leida = { valor: string | null } | { booleano: boolean } | { invalida: true };

function leerCelda(celda: CeldaCostos | undefined): Leida {
  if (celda === undefined || celda === null) return { valor: null };
  if (typeof celda === "string") {
    const texto = celda.trim();
    return { valor: texto === "" ? null : texto };
  }
  if (typeof celda === "number" && Number.isFinite(celda)) return { valor: numeroATexto(celda) };
  if (typeof celda === "boolean") return { booleano: celda };
  return { invalida: true };
}

type Resultado<T> = { ok: T } | { error: string };

/** Costo escrito por la gente: "30,50", "30.5", "S/ 30". Con 6 decimales, mayor que cero. */
function leerCostoEscrito(texto: string): Resultado<string> {
  const limpio = texto.replace(/^S\/\s*/i, "");
  if (!/^\d+([.,]\d+)?$/.test(limpio)) {
    return { error: `«${ENCABEZADO.costo}» no es un monto válido (${texto}).` };
  }
  const costo = redondear(monto(limpio.replace(",", ".")), DECIMALES_COSTO);
  if (comparar(costo, monto("0")) <= 0) {
    return { error: "El costo debe ser mayor que cero. Si no lo conoces, pon uno estimado." };
  }
  return { ok: aTexto(costo, DECIMALES_COSTO) };
}

const ERROR_ESTIMADO = "En «Estimado» escribe sí, no o déjalo vacío.";

function leerEstimado(leida: Leida): Resultado<boolean> {
  if ("booleano" in leida) return { ok: leida.booleano };
  if ("invalida" in leida) return { error: ERROR_ESTIMADO };
  if (leida.valor === null) return { ok: false };
  const texto = normalizar(leida.valor);
  if (texto === "si") return { ok: true };
  if (texto === "no") return { ok: false };
  return { error: ERROR_ESTIMADO };
}

interface FilaLeida {
  fila: number;
  celdas: Record<ColumnaLeida, Leida>;
}

/** Lee la hoja de costos y la cruza con lo contado en la toma. */
export function leerCostosExcel(
  hoja: readonly (readonly CeldaCostos[])[],
  productos: readonly ProductoDeLaToma[],
): CostosExcel {
  const conError = (errores: MensajeCostosExcel[]): CostosExcel => ({
    porProducto: [],
    porSku: [],
    errores,
  });

  const [encabezados, ...resto] = hoja;
  if (!encabezados || encabezados.every((c) => c === null || c === "")) {
    return conError([
      { fila: null, mensaje: "La primera fila debe tener los encabezados de la plantilla." },
    ]);
  }
  const indice = new Map<string, number>();
  encabezados.forEach((celda, i) => {
    if (typeof celda !== "string") return;
    const columna = COLUMNAS_COSTOS_EXCEL.find(
      (c) => normalizar(c.encabezado) === normalizar(celda),
    );
    if (columna && !indice.has(columna.clave)) indice.set(columna.clave, i);
  });
  const faltan = COLUMNAS_COSTOS_EXCEL.filter((c) => c.obligatoria && !indice.has(c.clave));
  if (faltan.length > 0) {
    return conError(
      faltan.map((c) => ({ fila: 1, mensaje: `Falta la columna «${c.encabezado}».` })),
    );
  }

  // Filas con algo escrito (en cualquier columna, también las de guía).
  const filas: FilaLeida[] = [];
  resto.forEach((celdas, i) => {
    if (celdas.every((c) => leerCeldaVacia(c))) return;
    const leidas = {} as Record<ColumnaLeida, Leida>;
    for (const clave of LEIDAS) leidas[clave] = leerCelda(celdas[indice.get(clave) ?? -1]);
    filas.push({ fila: i + 2, celdas: leidas });
  });
  if (filas.length > MAX_FILAS_COSTOS_EXCEL) {
    return conError([
      {
        fila: null,
        mensaje: `El archivo tiene ${String(filas.length)} filas; el máximo es ${String(MAX_FILAS_COSTOS_EXCEL)}.`,
      },
    ]);
  }

  const productoPorCodigo = new Map(productos.map((p) => [normalizar(p.codigo), p]));
  const skuPorCodigo = new Map(
    productos.flatMap((p) =>
      p.skus.map((s) => [normalizar(s.codigoSku), { ...s, producto: p }] as const),
    ),
  );

  const errores: MensajeCostosExcel[] = [];
  const porProducto: CostosExcel["porProducto"] = [];
  const porSku: CostosExcel["porSku"] = [];
  const filaDeProducto = new Map<string, number>();
  const filaDeSku = new Map<string, number>();

  for (const { fila, celdas } of filas) {
    const error = (mensaje: string) => errores.push({ fila, mensaje });

    const textos = {} as Record<"codigoProducto" | "codigoSku" | "costo", string | null>;
    let invalida = false;
    for (const clave of ["codigoProducto", "codigoSku", "costo"] as const) {
      const leida = celdas[clave];
      if ("valor" in leida) {
        textos[clave] = leida.valor;
      } else {
        error(`«${ENCABEZADO[clave]}» tiene un valor que no es texto ni número.`);
        invalida = true;
      }
    }
    if (invalida) continue;

    const estimado = leerEstimado(celdas.estimado);
    if ("error" in estimado) {
      error(estimado.error);
      continue;
    }
    if (textos.costo === null) {
      if (estimado.ok) error("Marcaste «Estimado» pero falta el costo.");
      continue; // Fila de la plantilla sin llenar.
    }

    const costo = leerCostoEscrito(textos.costo);
    if ("error" in costo) {
      error(costo.error);
      continue;
    }

    const { codigoProducto, codigoSku } = textos;
    if (codigoSku !== null) {
      const sku = skuPorCodigo.get(normalizar(codigoSku));
      if (!sku) {
        error(`El SKU ${codigoSku} no se contó en esta toma.`);
        continue;
      }
      if (
        codigoProducto !== null &&
        normalizar(codigoProducto) !== normalizar(sku.producto.codigo)
      ) {
        error(
          `El SKU ${sku.codigoSku} es del producto ${sku.producto.codigo}, no de ${codigoProducto}.`,
        );
        continue;
      }
      const anterior = filaDeSku.get(sku.skuId);
      if (anterior !== undefined) {
        error(`El SKU ${sku.codigoSku} ya está en la fila ${String(anterior)}.`);
        continue;
      }
      filaDeSku.set(sku.skuId, fila);
      porSku.push({ skuId: sku.skuId, costo: costo.ok, estimado: estimado.ok });
    } else if (codigoProducto !== null) {
      const producto = productoPorCodigo.get(normalizar(codigoProducto));
      if (!producto) {
        error(`El producto ${codigoProducto} no se contó en esta toma.`);
        continue;
      }
      const anterior = filaDeProducto.get(producto.productoId);
      if (anterior !== undefined) {
        error(`El producto ${producto.codigo} ya está en la fila ${String(anterior)}.`);
        continue;
      }
      filaDeProducto.set(producto.productoId, fila);
      porProducto.push({ productoId: producto.productoId, costo: costo.ok, estimado: estimado.ok });
    } else {
      error("Falta el código de producto o de SKU.");
    }
  }

  if (errores.length > 0) return conError(errores);
  if (porProducto.length === 0 && porSku.length === 0) {
    return conError([{ fila: null, mensaje: "El archivo no trae ningún costo." }]);
  }
  return { porProducto, porSku, errores: [] };
}

function leerCeldaVacia(celda: CeldaCostos | undefined): boolean {
  return (
    celda === undefined || celda === null || (typeof celda === "string" && celda.trim() === "")
  );
}

// ── Plantilla ───────────────────────────────────────────────────────────────

/** Lo contado en la toma, con los costos que ya tiene (sin IGV, 6 decimales). */
export interface ProductoParaPlantilla {
  codigo: string;
  nombre: string;
  unidades: number;
  skus: readonly {
    codigoSku: string;
    detalle: string;
    cantidad: number;
    costo: string | null;
    estimado: boolean;
  }[];
}

/**
 * Filas de la plantilla: encabezados, el producto y debajo sus SKUs. Si todas sus tallas
 * tienen el mismo costo, va en la fila del producto; si no, cada SKU con el suyo.
 * El costo va como número para que Excel lo trate como tal: con 6 decimales y menos de 15
 * cifras, el número representa el texto sin pérdida y se vuelve a leer igual.
 */
export function filasPlantillaCostos(productos: readonly ProductoParaPlantilla[]): CeldaCostos[][] {
  const filas: CeldaCostos[][] = [COLUMNAS_COSTOS_EXCEL.map((c) => c.encabezado)];
  const numero = (costo: string | null) => (costo === null ? null : Number(costo));
  const marca = (estimado: boolean) => (estimado ? "sí" : null);
  for (const p of productos) {
    const [primero] = p.skus;
    const comun =
      primero?.costo != null &&
      p.skus.every((s) => s.costo === primero.costo && s.estimado === primero.estimado)
        ? primero
        : null;
    filas.push([
      p.codigo,
      null,
      p.nombre,
      p.unidades,
      numero(comun?.costo ?? null),
      marca(comun?.estimado ?? false),
    ]);
    for (const s of p.skus) {
      filas.push([
        p.codigo,
        s.codigoSku,
        s.detalle,
        s.cantidad,
        comun ? null : numero(s.costo),
        comun || s.costo === null ? null : marca(s.estimado),
      ]);
    }
  }
  return filas;
}
