// Carga masiva del catálogo desde Excel (docs/modulos/catalogo.md, sección 7).
// Funciones puras: leen la hoja ya abierta (celdas) y arman la vista previa a partir de
// lo que ya existe en la base. La lectura del .xlsx y la escritura viven aparte.
import { aTexto, comparar, monto } from "../dinero";
import { codigoSku, esEan13Valido, problemaCodigoBarras } from "./codigos";
import type { CategoriaArbol, GrupoConTallas } from "./maestros";
import { validarEscalas, type FilaEscala } from "./precios";

/** Lo que entrega el lector de Excel por celda. */
export type Celda = string | number | boolean | Date | null;

export const MAX_FILAS_IMPORTACION = 2000;

/** Columnas de la plantilla, en orden, con el encabezado que se muestra en el Excel. */
export const COLUMNAS_IMPORTACION = [
  { clave: "codigoProducto", encabezado: "Código de producto" },
  { clave: "nombre", encabezado: "Nombre" },
  { clave: "categoria", encabezado: "Categoría" },
  { clave: "marca", encabezado: "Marca" },
  { clave: "grupoTallas", encabezado: "Grupo de tallas" },
  { clave: "talla", encabezado: "Talla" },
  { clave: "color", encabezado: "Color" },
  { clave: "codigoBarras", encabezado: "Código de barras" },
  { clave: "precio", encabezado: "Precio" },
  { clave: "desde2", encabezado: "Desde 2" },
  { clave: "precio2", encabezado: "Precio 2" },
  { clave: "desde3", encabezado: "Desde 3" },
  { clave: "precio3", encabezado: "Precio 3" },
] as const;

export type ColumnaImportacion = (typeof COLUMNAS_IMPORTACION)[number]["clave"];

/**
 * Columnas que pueden faltar en el archivo (2026-11-29): «Deportes» (separados por coma) y
 * «Público»; «Publicar» (Sí o No, entrega 1.4) y «En liquidación» (Sí o No, `cupones.md` P1).
 * Si no están, se lee como vacío y no es un error. Solo cuentan en productos nuevos.
 */
export const COLUMNAS_OPCIONALES_IMPORTACION = [
  { clave: "deportes", encabezado: "Deportes" },
  { clave: "publico", encabezado: "Público" },
  { clave: "publicar", encabezado: "Publicar" },
  { clave: "enLiquidacion", encabezado: "En liquidación" },
] as const;

export type ColumnaOpcional = (typeof COLUMNAS_OPCIONALES_IMPORTACION)[number]["clave"];
type ColumnaLeida = ColumnaImportacion | ColumnaOpcional;

/** Una fila del Excel ya convertida a texto (vacío = `null`). `fila` es el número en Excel. */
export interface FilaImportacion {
  fila: number;
  valores: Record<ColumnaLeida, string | null>;
}

/** `fila = null` cuando el problema es del archivo entero. */
export interface MensajeImportacion {
  fila: number | null;
  mensaje: string;
}

export interface HojaLeida {
  filas: FilaImportacion[];
  errores: MensajeImportacion[];
}

export interface ProductoExistente {
  id: string;
  codigo: string;
  nombre: string;
  categoriaId: string;
  marcaId: string | null;
  grupoTallaId: string | null;
  publico: string;
  deporteIds: string[];
  skus: { tallaId: string | null; colorId: string | null; codigoSku: string }[];
}

/** Lo que ya existe en la base y quién importa. */
export interface ContextoImportacion {
  categorias: readonly CategoriaArbol[];
  marcas: readonly { id: string; nombre: string; activo: boolean }[];
  deportes?: readonly { id: string; nombre: string; activo: boolean }[];
  grupos: readonly GrupoConTallas[];
  colores: readonly { id: string; nombre: string; abreviatura: string; activo: boolean }[];
  productos: readonly ProductoExistente[];
  codigosBarras: ReadonlySet<string>;
  puedeCambiarPrecios: boolean;
}

export interface SkuAImportar {
  fila: number;
  tallaId: string | null;
  colorId: string | null;
  codigoSku: string;
  /** `null` = se genera un código interno 29… */
  codigoBarras: string | null;
  /** Vacío = sin precio. Si trae, incluye la escala de 1 unidad. */
  escalas: FilaEscala[];
}

export interface ProductoAImportar {
  /** `null` = producto nuevo; si no, se le agregan SKUs. */
  existenteId: string | null;
  codigo: string;
  nombre: string;
  categoriaId: string;
  marcaId: string | null;
  grupoTallaId: string | null;
  publico: string;
  deporteIds: string[];
  /** Casilla «Publicar en la web» del producto nuevo. Un producto existente no cambia: `false`. */
  publicar: boolean;
  /** Casilla «En liquidación» del producto nuevo. Un producto existente no cambia: `false`. */
  enLiquidacion: boolean;
  skus: SkuAImportar[];
}

export interface VistaImportacion {
  productos: ProductoAImportar[];
  omitidos: { fila: number; codigoSku: string; mensaje: string }[];
  avisos: MensajeImportacion[];
  errores: MensajeImportacion[];
}

// ── Lectura de la hoja ──────────────────────────────────────────────────────

/** Minúsculas, sin tildes y con los espacios juntos: para comparar lo que escribe la gente. */
function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Tallas: además, sin espacios y con punto decimal ("10 oz" = "10OZ", "38,5" = "38.5"). */
function normalizarTalla(texto: string): string {
  return normalizar(texto).replace(/\s/g, "").replace(",", ".");
}

/**
 * Número de Excel a texto. Excel guarda 15 cifras significativas: lo que pase de ahí es
 * ruido del `float` (0.1 + 0.2 = 0.30000000000000004 se muestra como 0.3).
 */
function numeroATexto(n: number): string {
  return String(Number(n.toPrecision(15)));
}

type CeldaLeida = { valor: string | null } | { invalida: true };

function leerCelda(celda: Celda | undefined, clave: ColumnaLeida): CeldaLeida {
  if (celda === undefined || celda === null) return { valor: null };
  if (typeof celda === "string") {
    const texto = celda.trim();
    return { valor: texto === "" ? null : texto };
  }
  if (typeof celda === "number" && Number.isFinite(celda)) {
    const texto = numeroATexto(celda);
    // Excel borra los ceros iniciales de un EAN guardado como número.
    if (clave === "codigoBarras" && /^\d{1,12}$/.test(texto)) {
      const relleno = texto.padStart(13, "0");
      if (esEan13Valido(relleno)) return { valor: relleno };
    }
    return { valor: texto };
  }
  return { invalida: true };
}

export function leerHoja(hoja: readonly (readonly Celda[])[]): HojaLeida {
  const [encabezados, ...resto] = hoja;
  if (!encabezados || encabezados.every((c) => c === null || c === "")) {
    return {
      filas: [],
      errores: [
        { fila: null, mensaje: "La primera fila debe tener los encabezados de la plantilla." },
      ],
    };
  }

  const indice = new Map<ColumnaLeida, number>();
  encabezados.forEach((celda, i) => {
    if (typeof celda !== "string") return;
    const columna = [...COLUMNAS_IMPORTACION, ...COLUMNAS_OPCIONALES_IMPORTACION].find(
      (c) => normalizar(c.encabezado) === normalizar(celda),
    );
    if (columna && !indice.has(columna.clave)) indice.set(columna.clave, i);
  });
  const faltan = COLUMNAS_IMPORTACION.filter((c) => !indice.has(c.clave));
  if (faltan.length > 0) {
    return {
      filas: [],
      errores: faltan.map((c) => ({ fila: 1, mensaje: `Falta la columna «${c.encabezado}».` })),
    };
  }

  const filas: FilaImportacion[] = [];
  const errores: MensajeImportacion[] = [];
  let conDatos = 0;
  resto.forEach((celdas, i) => {
    const numero = i + 2;
    const valores = {} as Record<ColumnaLeida, string | null>;
    let tieneAlgo = false;
    let invalida = false;
    for (const columna of [...COLUMNAS_IMPORTACION, ...COLUMNAS_OPCIONALES_IMPORTACION]) {
      const leida = leerCelda(celdas[indice.get(columna.clave) ?? -1], columna.clave);
      if ("invalida" in leida) {
        errores.push({
          fila: numero,
          mensaje: `«${columna.encabezado}» tiene un valor que no es texto ni número.`,
        });
        valores[columna.clave] = null;
        tieneAlgo = true;
        invalida = true;
      } else {
        valores[columna.clave] = leida.valor;
        if (leida.valor !== null) tieneAlgo = true;
      }
    }
    if (!tieneAlgo) return;
    conDatos++;
    if (!invalida) filas.push({ fila: numero, valores });
  });

  if (conDatos > MAX_FILAS_IMPORTACION) {
    return {
      filas: [],
      errores: [
        {
          fila: null,
          mensaje: `El archivo tiene ${String(conDatos)} filas; el máximo es ${String(MAX_FILAS_IMPORTACION)}.`,
        },
      ],
    };
  }
  if (conDatos === 0) {
    return {
      filas: [],
      errores: [{ fila: null, mensaje: "El archivo no tiene filas para importar." }],
    };
  }
  return { filas, errores };
}

// ── Vista previa ────────────────────────────────────────────────────────────

const ENCABEZADO = Object.fromEntries(
  [...COLUMNAS_IMPORTACION, ...COLUMNAS_OPCIONALES_IMPORTACION].map((c) => [c.clave, c.encabezado]),
) as Record<ColumnaLeida, string>;

const PUBLICOS_VALIDOS: Record<string, string> = {
  hombre: "hombre",
  mujer: "mujer",
  nino: "nino",
  nina: "nina",
  unisex: "unisex",
};

/** «Niño» = nino, «Niña» = nina; sin tildes ni mayúsculas. */
function buscarPublico(texto: string): Busqueda<string> {
  const p = PUBLICOS_VALIDOS[normalizar(texto)];
  return p
    ? { ok: p }
    : { error: `El público «${texto}» no es válido: usa Hombre, Mujer, Niño, Niña o Unisex.` };
}

/** Una casilla («Publicar», «En liquidación»): Sí o No, sin mayúsculas ni tildes. Vacío = No. */
function buscarSiNo(columna: string, texto: string): Busqueda<boolean> {
  const n = normalizar(texto);
  if (n === "si") return { ok: true };
  if (n === "no") return { ok: false };
  return { error: `«${columna}» dice «${texto}»: escribe Sí o No (vacío = No).` };
}

/** Deportes separados por coma. Cada uno debe existir y estar activo. */
function buscarDeportes(contexto: ContextoImportacion, texto: string): Busqueda<string[]> {
  const nombres = texto
    .split(",")
    .map((n) => n.trim())
    .filter((n) => n !== "");
  const ids: string[] = [];
  for (const n of nombres) {
    const d = (contexto.deportes ?? []).find((x) => normalizar(x.nombre) === normalizar(n));
    if (!d) return { error: `El deporte «${n}» no existe.` };
    if (!d.activo) return { error: `El deporte «${n}» está desactivado.` };
    if (!ids.includes(d.id)) ids.push(d.id);
  }
  return { ok: ids };
}

const COLUMNAS_PRECIO = ["precio", "desde2", "precio2", "desde3", "precio3"] as const;
const ESCALAS = [
  { desde: "desde2", precio: "precio2" },
  { desde: "desde3", precio: "precio3" },
] as const;

type Talla = GrupoConTallas["tallas"][number];
type Grupo = GrupoConTallas;
type Color = ContextoImportacion["colores"][number];

/** Resultado de buscar un nombre: el encontrado, nada escrito, o el mensaje de error. */
type Busqueda<T> = { ok: T } | { error: string };

interface Agrupado {
  primera: number;
  /** Claves para comparar las filas de un producto nuevo entre sí. */
  claves: {
    nombre: string;
    categoria: string;
    marca: string;
    grupo: string;
    conColor: boolean;
    publico: string;
    deportes: string;
    publicar: string;
    enLiquidacion: string;
  };
  producto: ProductoAImportar;
  combinaciones: Map<string, number>;
  avisados: Set<string>;
}

function ruta(contexto: ContextoImportacion, categoriaId: string): string {
  for (const c of contexto.categorias) {
    if (c.id === categoriaId) return c.nombre;
    const hija = c.hijas.find((h) => h.id === categoriaId);
    if (hija) return `${c.nombre} > ${hija.nombre}`;
  }
  return categoriaId;
}

function buscarCategoria(contexto: ContextoImportacion, texto: string): Busqueda<string> {
  const partes = texto.split(">").map((p) => normalizar(p));
  const noExiste = { error: `La categoría «${texto}» no existe.` };
  const desactivada = { error: `La categoría «${texto}» está desactivada.` };

  if (partes.length === 2) {
    const [p, h] = partes;
    const padre = contexto.categorias.find((c) => normalizar(c.nombre) === p);
    const hija = padre?.hijas.find((x) => normalizar(x.nombre) === h);
    if (!padre || !hija) return noExiste;
    return padre.activo && hija.activo ? { ok: hija.id } : desactivada;
  }
  if (partes.length !== 1) return noExiste;

  const [n] = partes;
  const raiz = contexto.categorias.find((c) => normalizar(c.nombre) === n);
  if (raiz) {
    if (!raiz.activo) return desactivada;
    const hijaActiva = raiz.hijas.find((h) => h.activo);
    if (hijaActiva) {
      return {
        error: `La categoría ${raiz.nombre} tiene subcategorías: escribe, por ejemplo, «${raiz.nombre} > ${hijaActiva.nombre}».`,
      };
    }
    return { ok: raiz.id };
  }
  // Una subcategoría sola, si su nombre no se repite.
  const hijas = contexto.categorias.flatMap((c) =>
    c.hijas.filter((h) => normalizar(h.nombre) === n).map((h) => ({ padre: c, hija: h })),
  );
  const [unica] = hijas;
  if (hijas.length !== 1 || !unica) return noExiste;
  return unica.padre.activo && unica.hija.activo ? { ok: unica.hija.id } : desactivada;
}

function buscarMarca(contexto: ContextoImportacion, texto: string): Busqueda<string> {
  const m = contexto.marcas.find((x) => normalizar(x.nombre) === normalizar(texto));
  if (!m) return { error: `La marca «${texto}» no existe.` };
  return m.activo ? { ok: m.id } : { error: `La marca «${texto}» está desactivada.` };
}

function buscarGrupo(contexto: ContextoImportacion, texto: string): Busqueda<Grupo> {
  const n = normalizar(texto);
  const g = contexto.grupos.find((x) => normalizar(x.nombre) === n || normalizar(x.codigo) === n);
  return g ? { ok: g } : { error: `El grupo de tallas «${texto}» no existe.` };
}

function buscarTalla(grupo: Grupo, texto: string, de = ""): Busqueda<Talla> {
  const n = normalizarTalla(texto);
  const t = grupo.tallas.find(
    (x) => normalizarTalla(x.codigo) === n || normalizarTalla(x.nombre) === n,
  );
  if (!t) return { error: `La talla ${texto} no existe en el grupo ${grupo.nombre}${de}.` };
  return t.activo
    ? { ok: t }
    : { error: `La talla ${t.nombre} del grupo ${grupo.nombre} está desactivada.` };
}

function buscarColor(contexto: ContextoImportacion, texto: string): Busqueda<Color> {
  const n = normalizar(texto);
  const c = contexto.colores.find(
    (x) => normalizar(x.nombre) === n || normalizar(x.abreviatura) === n,
  );
  if (!c) return { error: `El color «${texto}» no existe.` };
  return c.activo ? { ok: c } : { error: `El color «${texto}» está desactivado.` };
}

/** Precio escrito por la gente: "59,90", "59.9", "S/ 60". Devuelve el texto con 2 decimales. */
function leerPrecio(texto: string, columna: ColumnaImportacion): Busqueda<string> {
  const limpio = texto.replace(/^S\/\s*/i, "");
  const etiqueta = `«${ENCABEZADO[columna]}»`;
  if (!/^\d+([.,]\d+)?$/.test(limpio)) {
    return { error: `${etiqueta} no es un monto válido (${texto}).` };
  }
  const decimales = limpio.split(/[.,]/)[1] ?? "";
  if (decimales.length > 2) return { error: `${etiqueta} tiene más de 2 decimales (${texto}).` };
  const valor = monto(limpio.replace(",", "."));
  if (comparar(valor, monto("0")) <= 0) return { error: `${etiqueta} debe ser mayor que cero.` };
  return { ok: aTexto(valor) };
}

/** Escalas de la fila (vacío = sin precio) o los mensajes de error. */
function leerEscalas(
  v: FilaImportacion["valores"],
  puedeCambiarPrecios: boolean,
): { escalas: FilaEscala[]; errores: string[] } {
  const errores: string[] = [];
  if (COLUMNAS_PRECIO.every((c) => v[c] === null)) return { escalas: [], errores };
  if (!puedeCambiarPrecios) {
    return {
      escalas: [],
      errores: ["No puedes poner precios: deja vacías las columnas de precio."],
    };
  }

  const escalas: FilaEscala[] = [];
  if (v.precio !== null) {
    const p = leerPrecio(v.precio, "precio");
    if ("ok" in p) escalas.push({ cantidadMinima: 1, precio: p.ok });
    else errores.push(p.error);
  }
  let hayEscalas = false;
  for (const e of ESCALAS) {
    const desde = v[e.desde];
    const precio = v[e.precio];
    if (desde === null && precio === null) continue;
    hayEscalas = true;
    if (precio === null) {
      errores.push(`Escribe «${ENCABEZADO[e.precio]}» para «${ENCABEZADO[e.desde]}».`);
      continue;
    }
    if (desde === null) {
      errores.push(`Escribe «${ENCABEZADO[e.desde]}» para «${ENCABEZADO[e.precio]}».`);
      continue;
    }
    const cantidad = /^\d+$/.test(desde) ? Number(desde) : NaN;
    if (!(cantidad > 1)) {
      errores.push(`«${ENCABEZADO[e.desde]}» debe ser un número entero mayor que 1 (${desde}).`);
      continue;
    }
    const p = leerPrecio(precio, e.precio);
    if ("ok" in p) escalas.push({ cantidadMinima: cantidad, precio: p.ok });
    else errores.push(p.error);
  }
  if (hayEscalas && v.precio === null) {
    errores.push("Escribe «Precio»: las escalas necesitan el precio desde 1 unidad.");
  }
  if (errores.length > 0) return { escalas: [], errores };

  const reglas = validarEscalas(escalas, { esBase: true });
  if (reglas.length > 0) return { escalas: [], errores: reglas };
  return { escalas: escalas.sort((a, b) => a.cantidadMinima - b.cantidadMinima), errores };
}

const RE_CODIGO_PRODUCTO = /^[A-Z0-9]{2,12}$/;

const MENSAJE_CODIGO_BARRAS = {
  EAN_INVALIDO: (c: string) =>
    `El código de barras ${c} tiene mal el dígito de control: revisa que esté bien escrito.`,
  CODIGO_RESERVADO: () => "Los códigos que empiezan con 29 los genera el ERP: deja la celda vacía.",
  CODIGO_INVALIDO: (c: string) =>
    `El código de barras tiene de 4 a 32 letras, números o guiones (${c}).`,
} as const;

export function validarImportacion(
  filas: readonly FilaImportacion[],
  contexto: ContextoImportacion,
): VistaImportacion {
  const errores: MensajeImportacion[] = [];
  const avisos: MensajeImportacion[] = [];
  const omitidos: VistaImportacion["omitidos"] = [];
  const agrupados = new Map<string, Agrupado>();
  const barrasEnArchivo = new Map<string, number>();
  const existentes = new Map(contexto.productos.map((p) => [p.codigo.toUpperCase(), p]));

  for (const { fila, valores: v } of filas) {
    const errs: string[] = [];

    // Código de producto.
    let codigo: string | null = null;
    if (v.codigoProducto === null) errs.push("Falta el código de producto.");
    else if (!RE_CODIGO_PRODUCTO.test(v.codigoProducto.toUpperCase())) {
      errs.push(`El código de producto tiene de 2 a 12 letras o números (${v.codigoProducto}).`);
    } else codigo = v.codigoProducto.toUpperCase();

    const existente = codigo === null ? undefined : existentes.get(codigo);

    // Datos del producto, tallas y color.
    let talla: Talla | null = null;
    let color: Color | null = null;
    let tallaOk = true;
    let colorOk = true;
    let datos: {
      nombre: string;
      categoriaId: string;
      marcaId: string | null;
      grupo: Grupo | null;
      publico: string;
      deporteIds: string[];
      publicar: boolean;
      enLiquidacion: boolean;
    } = {
      nombre: "",
      categoriaId: "",
      marcaId: null,
      grupo: null,
      publico: "unisex",
      deporteIds: [],
      publicar: false,
      enLiquidacion: false,
    };
    let claves: Agrupado["claves"] | null = null;

    if (existente) {
      const grupo = contexto.grupos.find((g) => g.id === existente.grupoTallaId) ?? null;
      datos = {
        nombre: existente.nombre,
        categoriaId: existente.categoriaId,
        marcaId: existente.marcaId,
        grupo,
        publico: existente.publico,
        deporteIds: existente.deporteIds,
        publicar: false,
        enLiquidacion: false,
      };
      if (grupo === null) {
        if (v.talla !== null) {
          errs.push(`${existente.codigo} no usa tallas: deja la talla vacía.`);
          tallaOk = false;
        }
      } else if (v.talla === null) {
        errs.push(`Falta la talla del grupo ${grupo.nombre}.`);
        tallaOk = false;
      } else {
        const t = buscarTalla(grupo, v.talla, ` de ${existente.codigo}`);
        if ("ok" in t) talla = t.ok;
        else {
          errs.push(t.error);
          tallaOk = false;
        }
      }
    } else {
      if (v.nombre === null) errs.push("Falta el nombre del producto.");
      else if (v.nombre.length < 2 || v.nombre.length > 120) {
        errs.push("El nombre del producto tiene de 2 a 120 letras.");
      }

      let categoriaId: string | null = null;
      if (v.categoria === null) errs.push("Falta la categoría.");
      else {
        const c = buscarCategoria(contexto, v.categoria);
        if ("ok" in c) categoriaId = c.ok;
        else errs.push(c.error);
      }

      let marcaId: string | null = null;
      if (v.marca !== null) {
        const m = buscarMarca(contexto, v.marca);
        if ("ok" in m) marcaId = m.ok;
        else errs.push(m.error);
      }

      let grupo: Grupo | null = null;
      if (v.grupoTallas !== null) {
        const g = buscarGrupo(contexto, v.grupoTallas);
        if ("ok" in g) grupo = g.ok;
        else {
          errs.push(g.error);
          tallaOk = false;
        }
      }
      if (v.grupoTallas === null && v.talla !== null) {
        errs.push(`Escribe el grupo de tallas de la talla ${v.talla}.`);
        tallaOk = false;
      } else if (grupo !== null && v.talla === null) {
        errs.push(`Falta la talla del grupo ${grupo.nombre}.`);
        tallaOk = false;
      } else if (grupo !== null && v.talla !== null) {
        const t = buscarTalla(grupo, v.talla);
        if ("ok" in t) talla = t.ok;
        else {
          errs.push(t.error);
          tallaOk = false;
        }
      }

      let publico = "unisex";
      if (v.publico !== null) {
        const p = buscarPublico(v.publico);
        if ("ok" in p) publico = p.ok;
        else errs.push(p.error);
      }
      let deporteIds: string[] = [];
      if (v.deportes !== null) {
        const d = buscarDeportes(contexto, v.deportes);
        if ("ok" in d) deporteIds = d.ok;
        else errs.push(d.error);
      }

      let publicar = false;
      let publicarOk = true;
      if (v.publicar !== null) {
        const p = buscarSiNo("Publicar", v.publicar);
        if ("ok" in p) publicar = p.ok;
        else {
          errs.push(p.error);
          publicarOk = false;
        }
      }
      // Un producto sin precio no se publica: cada fila de uno marcado trae su precio. Sin
      // permiso de precios, la fila ya tiene su error (no puede poner precios).
      if (publicar && v.precio === null && contexto.puedeCambiarPrecios) {
        errs.push("Para publicar el producto en la web, escribe su «Precio».");
      }
      if (publicar && !contexto.puedeCambiarPrecios) {
        errs.push(
          "No puedes publicar en la web desde el Excel: el producto necesita precio y no puedes ponerlo. Deja «Publicar» vacío.",
        );
      }

      // «En liquidación» no pide precio ni permiso de precios: solo saca al producto de los cupones.
      let enLiquidacion = false;
      let enLiquidacionOk = true;
      if (v.enLiquidacion !== null) {
        const l = buscarSiNo("En liquidación", v.enLiquidacion);
        if ("ok" in l) enLiquidacion = l.ok;
        else {
          errs.push(l.error);
          enLiquidacionOk = false;
        }
      }

      datos = {
        nombre: v.nombre ?? "",
        categoriaId: categoriaId ?? "",
        marcaId,
        grupo,
        publico,
        deporteIds,
        publicar,
        enLiquidacion,
      };
      claves = {
        nombre: normalizar(v.nombre ?? ""),
        categoria: categoriaId ?? `texto:${normalizar(v.categoria ?? "")}`,
        marca: marcaId ?? `texto:${normalizar(v.marca ?? "")}`,
        grupo: grupo?.id ?? `texto:${normalizar(v.grupoTallas ?? "")}`,
        conColor: v.color !== null,
        publico,
        deportes: [...deporteIds].sort().join(",") || `texto:${normalizar(v.deportes ?? "")}`,
        publicar: publicarOk ? String(publicar) : `texto:${normalizar(v.publicar ?? "")}`,
        enLiquidacion: enLiquidacionOk
          ? String(enLiquidacion)
          : `texto:${normalizar(v.enLiquidacion ?? "")}`,
      };
    }

    if (v.color !== null) {
      const c = buscarColor(contexto, v.color);
      if ("ok" in c) color = c.ok;
      else {
        errs.push(c.error);
        colorOk = false;
      }
    }

    // Agrupar por producto.
    let grupoProducto: Agrupado | undefined;
    if (codigo !== null) {
      grupoProducto = agrupados.get(codigo);
      if (!grupoProducto) {
        grupoProducto = {
          primera: fila,
          claves: claves ?? {
            nombre: "",
            categoria: "",
            marca: "",
            grupo: "",
            conColor: false,
            publico: "",
            deportes: "",
            publicar: "",
            enLiquidacion: "",
          },
          producto: {
            existenteId: existente?.id ?? null,
            codigo,
            nombre: datos.nombre,
            categoriaId: datos.categoriaId,
            marcaId: datos.marcaId,
            grupoTallaId: datos.grupo?.id ?? null,
            publico: datos.publico,
            deporteIds: datos.deporteIds,
            publicar: datos.publicar,
            enLiquidacion: datos.enLiquidacion,
            skus: [],
          },
          combinaciones: new Map(),
          avisados: new Set(),
        };
        agrupados.set(codigo, grupoProducto);
      } else if (claves !== null) {
        const p = grupoProducto.primera;
        const a = grupoProducto.claves;
        const otro = (que: string) => `El producto ${codigo} tiene ${que} en la fila ${String(p)}.`;
        if (claves.nombre !== a.nombre) errs.push(otro("otro nombre"));
        if (claves.categoria !== a.categoria) errs.push(otro("otra categoría"));
        if (claves.marca !== a.marca) errs.push(otro("otra marca"));
        if (claves.grupo !== a.grupo) errs.push(otro("otro grupo de tallas"));
        if (claves.publico !== a.publico) errs.push(otro("otro público"));
        if (claves.deportes !== a.deportes) errs.push(otro("otros deportes"));
        if (claves.publicar !== a.publicar) errs.push(otro("otro valor en «Publicar»"));
        if (claves.enLiquidacion !== a.enLiquidacion) {
          errs.push(otro("otro valor en «En liquidación»"));
        }
        if (claves.conColor !== a.conColor) {
          errs.push(`El producto ${codigo} tiene color en unas filas y en otras no.`);
        }
      }
    }

    // Lo que el archivo dice distinto de un producto existente: se avisa y se ignora.
    if (existente && grupoProducto) {
      const avisar = (campo: string, mensaje: string) => {
        if (grupoProducto.avisados.has(campo)) return;
        grupoProducto.avisados.add(campo);
        avisos.push({ fila, mensaje: `${existente.codigo} ya existe ${mensaje}` });
      };
      if (v.nombre !== null && normalizar(v.nombre) !== normalizar(existente.nombre)) {
        avisar("nombre", `con el nombre «${existente.nombre}»: se mantiene el del ERP.`);
      }
      const cat = v.categoria === null ? null : buscarCategoria(contexto, v.categoria);
      if (cat && !("ok" in cat && cat.ok === existente.categoriaId)) {
        avisar(
          "categoria",
          `en la categoría «${ruta(contexto, existente.categoriaId)}»: se mantiene la del ERP.`,
        );
      }
      const marca = v.marca === null ? null : buscarMarca(contexto, v.marca);
      const marcaId = marca && "ok" in marca ? marca.ok : marca ? "?" : null;
      if (marcaId !== existente.marcaId) {
        const actual = contexto.marcas.find((m) => m.id === existente.marcaId)?.nombre;
        avisar(
          "marca",
          actual
            ? `con la marca «${actual}»: se mantiene la del ERP.`
            : "sin marca: se mantiene así.",
        );
      }
      if (v.publico !== null || v.deportes !== null) {
        avisar(
          "web",
          "con su público y sus deportes del ERP: se mantienen. Cámbialos desde el producto.",
        );
      }
      if (v.publicar !== null) {
        avisar(
          "publicar",
          "y «Publicar» no lo cambia: publícalo o retíralo de la web desde el producto.",
        );
      }
      if (v.enLiquidacion !== null) {
        avisar(
          "enLiquidacion",
          "y «En liquidación» no lo cambia: márcalo o desmárcalo desde el producto.",
        );
      }
      const grupo = v.grupoTallas === null ? null : buscarGrupo(contexto, v.grupoTallas);
      const grupoId = grupo && "ok" in grupo ? grupo.ok.id : grupo ? "?" : null;
      if (grupoId !== existente.grupoTallaId) {
        avisar(
          "grupo",
          datos.grupo
            ? `con el grupo de tallas «${datos.grupo.nombre}»: se mantiene el del ERP.`
            : "sin tallas: se mantiene así.",
        );
      }
    }

    // Combinación: ¿ya existe en la base o en otra fila del archivo?
    let sku: string | null = null;
    if (codigo !== null && grupoProducto && tallaOk && colorOk) {
      sku = codigoSku(codigo, talla?.codigo ?? null, color?.abreviatura ?? null);
      const clave = `${talla?.id ?? ""}|${color?.id ?? ""}`;
      const enBase = existente?.skus.some(
        (s) => (s.tallaId ?? "") === (talla?.id ?? "") && (s.colorId ?? "") === (color?.id ?? ""),
      );
      if (enBase && errs.length === 0) {
        omitidos.push({
          fila,
          codigoSku: sku,
          mensaje: "Ya existe: se omite (no cambia su precio ni sus códigos).",
        });
        continue;
      }
      const previa = grupoProducto.combinaciones.get(clave);
      if (previa !== undefined) {
        errs.push(`La combinación ${sku} ya está en la fila ${String(previa)}.`);
      } else grupoProducto.combinaciones.set(clave, fila);
    }

    // Código de barras.
    if (v.codigoBarras !== null) {
      const c = v.codigoBarras;
      const problema = problemaCodigoBarras(c);
      const previa = barrasEnArchivo.get(c);
      if (problema !== null) errs.push(MENSAJE_CODIGO_BARRAS[problema](c));
      else if (previa !== undefined) {
        errs.push(`El código de barras ${c} ya está en la fila ${String(previa)}.`);
      } else if (contexto.codigosBarras.has(c)) {
        errs.push(`El código de barras ${c} ya está en otro SKU.`);
      }
      if (previa === undefined) barrasEnArchivo.set(c, fila);
    }

    // Precios.
    const precios = leerEscalas(v, contexto.puedeCambiarPrecios);
    errs.push(...precios.errores);

    if (errs.length > 0) {
      errores.push(...errs.map((mensaje) => ({ fila, mensaje })));
      continue;
    }
    if (grupoProducto && sku !== null) {
      grupoProducto.producto.skus.push({
        fila,
        tallaId: talla?.id ?? null,
        colorId: color?.id ?? null,
        codigoSku: sku,
        codigoBarras: v.codigoBarras,
        escalas: precios.escalas,
      });
    }
  }

  const productos = [...agrupados.values()].map((a) => a.producto).filter((p) => p.skus.length > 0);
  return { productos, omitidos, avisos, errores };
}
