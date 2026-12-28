import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  integer,
  numeric,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { usuario } from "./usuarios";

// docs/modelo-datos.md, sección 5, y docs/modulos/catalogo.md.

export const TIPOS_CODIGO_BARRAS = ["ean13", "interno", "otro"] as const;
/** A quién va dirigido el producto (tienda.md, 4.1b). */
export const PUBLICOS_PRODUCTO = ["hombre", "mujer", "nino", "nina", "unisex"] as const;
export const TIPOS_LISTA_PRECIO = ["base", "cliente"] as const;
/** Catálogo SUNAT 03: NIU = unidad (bienes), ZZ = servicio. */
export const UNIDADES_MEDIDA = ["NIU", "ZZ"] as const;
/** Catálogo SUNAT 07: 10 gravado, 20 exonerado, 30 inafecto. */
export const AFECTACIONES_IGV = ["10", "20", "30"] as const;

const creadoPor = () => uuid("created_by").references(() => usuario.id);

/** Correlativo de los códigos de barras internos (EAN-13 con prefijo 29). */
export const codigoInternoSecuencia = erp.sequence("codigo_interno_seq", {
  startWith: 1,
  minValue: 1,
  maxValue: 9_999_999_999,
});

/** Árbol de dos niveles: categoría → subcategoría. La profundidad la controla core. */
export const categoria = erp.table(
  "categoria",
  {
    id: idPrimario(),
    padreId: uuid("padre_id").references((): AnyPgColumn => categoria.id),
    nombre: text("nombre").notNull(),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    unique("categoria_nombre_por_padre").on(t.padreId, t.nombre).nullsNotDistinct(),
    check("categoria_no_es_su_padre", sql`${t.padreId} IS DISTINCT FROM ${t.id}`),
  ],
);

export const marca = erp.table(
  "marca",
  {
    id: idPrimario(),
    nombre: text("nombre").notNull().unique(),
    activo: boolean("activo").notNull().default(true),
    /** Plazo de garantía de la marca en meses (garantias.md, sección 5; migración 0058). */
    garantiaMeses: smallint("garantia_meses"),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check(
      "marca_garantia_meses",
      sql`${t.garantiaMeses} IS NULL OR ${t.garantiaMeses} BETWEEN 1 AND 60`,
    ),
  ],
);

/** Lista de deportes que mantiene `admin` (tienda.md, 4.1b). Se desactivan, no se borran. */
export const deporte = erp.table(
  "deporte",
  {
    id: idPrimario(),
    nombre: text("nombre").notNull().unique(),
    orden: integer("orden").notNull().default(0),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [check("deporte_orden_no_negativo", sql`${t.orden} >= 0`)],
);

/** Ropa, Calzado, Pelota… Cada producto usa las tallas de un grupo. */
export const grupoTalla = erp.table(
  "grupo_talla",
  {
    id: idPrimario(),
    codigo: text("codigo").notNull().unique(),
    nombre: text("nombre").notNull().unique(),
    orden: integer("orden").notNull().default(0),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [check("grupo_talla_codigo_formato", sql`${t.codigo} ~ '^[A-Z]{2,10}$'`)],
);

export const talla = erp.table(
  "talla",
  {
    id: idPrimario(),
    grupoId: uuid("grupo_id")
      .notNull()
      .references(() => grupoTalla.id),
    /** Va en el código del SKU: M, 42.5, 12OZ. */
    codigo: text("codigo").notNull(),
    nombre: text("nombre").notNull(),
    orden: integer("orden").notNull(),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    unique("talla_codigo_por_grupo").on(t.grupoId, t.codigo),
    check("talla_codigo_formato", sql`${t.codigo} ~ '^[A-Z0-9.]{1,6}$'`),
  ],
);

export const color = erp.table(
  "color",
  {
    id: idPrimario(),
    nombre: text("nombre").notNull().unique(),
    /** 3 letras para el código del SKU: AZU, NEG. */
    abreviatura: char("abreviatura", { length: 3 }).notNull().unique(),
    /** Para mostrarlo en pantalla, opcional: #000970. */
    hex: char("hex", { length: 7 }),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("color_abreviatura_formato", sql`${t.abreviatura} ~ '^[A-Z]{3}$'`),
    check("color_hex_formato", sql`${t.hex} IS NULL OR ${t.hex} ~ '^#[0-9a-f]{6}$'`),
  ],
);

/** El modelo. Lo que se vende y se cuenta es el SKU. */
export const producto = erp.table(
  "producto",
  {
    id: idPrimario(),
    codigo: text("codigo").notNull().unique(),
    nombre: text("nombre").notNull(),
    descripcion: text("descripcion"),
    categoriaId: uuid("categoria_id")
      .notNull()
      .references(() => categoria.id),
    marcaId: uuid("marca_id").references(() => marca.id),
    grupoTallaId: uuid("grupo_talla_id").references(() => grupoTalla.id),
    unidadMedida: text("unidad_medida", { enum: UNIDADES_MEDIDA }).notNull().default("NIU"),
    afectacionIgv: char("afectacion_igv", { length: 2, enum: AFECTACIONES_IGV })
      .notNull()
      .default("10"),
    /** Fase 2 (tecnología con garantía). En V1 siempre false. */
    /** Una serie por unidad (garantias.md, sección 4). La activa el admin con el registro de series. */
    controlaSerie: boolean("controla_serie").notNull().default(false),
    /** Plazo de garantía del producto en meses: manda sobre el de la marca (garantias.md, 5). */
    garantiaMeses: smallint("garantia_meses"),
    /** Lo que cubre el proveedor a la empresa (solo informa; garantias.md, 5). */
    garantiaProveedorMeses: smallint("garantia_proveedor_meses"),
    /** `false` para medias, ropa interior y personalizados: no se cambian salvo falla (pos.md, 9). */
    admiteCambio: boolean("admite_cambio").notNull().default(true),
    activo: boolean("activo").notNull().default(true),
    /** Casilla «Publicar en la web» (tienda.md, punto 2): desmarcada por defecto. */
    publicadoWeb: boolean("publicado_web").notNull().default(false),
    /** A quién va dirigido; `unisex` por defecto (tienda.md, 4.1b). */
    publico: text("publico", { enum: PUBLICOS_PRODUCTO }).notNull().default("unisex"),
    /** Primera vez que se marcó «Publicar en la web». La fija el ERP; nunca se edita a mano. */
    publicadoDesde: marcaTiempo("publicado_desde"),
    /** Casilla «En liquidación»: ningún cupón le aplica (cupones.md P1). */
    enLiquidacion: boolean("en_liquidacion").notNull().default(false),
    /** Bolsa plástica: su venta paga el ICBPER (bolsas.md, regla 1). Solo se vende en la caja. */
    pagaIcbper: boolean("paga_icbper").notNull().default(false),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("producto_codigo_formato", sql`${t.codigo} ~ '^[A-Z0-9]{2,12}$'`),
    check("producto_unidad_valida", enLista("unidad_medida", UNIDADES_MEDIDA)),
    check("producto_afectacion_valida", enLista("afectacion_igv", AFECTACIONES_IGV)),
    check("producto_publico_valido", enLista("publico", PUBLICOS_PRODUCTO)),
    check(
      "producto_garantia_meses",
      sql`(${t.garantiaMeses} IS NULL OR ${t.garantiaMeses} BETWEEN 1 AND 60)
        AND (${t.garantiaProveedorMeses} IS NULL OR ${t.garantiaProveedorMeses} BETWEEN 1 AND 60)`,
    ),
    check(
      "producto_icbper_valido",
      sql`NOT ${t.pagaIcbper} OR (${t.afectacionIgv} = '10' AND ${t.unidadMedida} = 'NIU'
        AND NOT ${t.publicadoWeb} AND NOT ${t.controlaSerie})`,
    ),
    index("producto_categoria_idx").on(t.categoriaId),
    index("producto_marca_idx").on(t.marcaId),
    index("producto_grupo_talla_idx").on(t.grupoTallaId),
  ],
);

/** Deportes de un producto (muchos a muchos). */
export const productoDeporte = erp.table(
  "producto_deporte",
  {
    productoId: uuid("producto_id")
      .notNull()
      .references(() => producto.id),
    deporteId: uuid("deporte_id")
      .notNull()
      .references(() => deporte.id),
    ...tiempos(),
  },
  (t) => [
    primaryKey({ columns: [t.productoId, t.deporteId] }),
    index("producto_deporte_deporte_idx").on(t.deporteId),
  ],
);

/** La variante por talla y color. Stock, precio y códigos de barras van por SKU. */
export const sku = erp.table(
  "sku",
  {
    id: idPrimario(),
    productoId: uuid("producto_id")
      .notNull()
      .references(() => producto.id),
    codigoSku: text("codigo_sku").notNull().unique(),
    tallaId: uuid("talla_id").references(() => talla.id),
    colorId: uuid("color_id").references(() => color.id),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    // No puede haber dos "camiseta X, talla M, azul", tampoco con talla o color vacíos.
    unique("sku_combinacion_unica").on(t.productoId, t.tallaId, t.colorId).nullsNotDistinct(),
    check("sku_codigo_formato", sql`${t.codigoSku} ~ '^[A-Z0-9.-]{2,40}$'`),
    index("sku_talla_idx").on(t.tallaId),
    index("sku_color_idx").on(t.colorId),
  ],
);

/**
 * Foto principal de un producto y color (docs/modulos/catalogo.md, sección 13.5). `color_id` nulo
 * es la foto del producto sin color (un balón). Las filas no se borran: reemplazar o quitar llena
 * `reemplazada_en` (y `reemplazada_por` al reemplazar); es el historial. En la base va la clave del
 * archivo (`archivo`), nunca una URL.
 */
export const productoFoto = erp.table(
  "producto_foto",
  {
    id: idPrimario(),
    productoId: uuid("producto_id")
      .notNull()
      .references(() => producto.id),
    colorId: uuid("color_id").references(() => color.id),
    /** Clave del archivo en el almacenamiento (13.4). No se llama «clave»: no es un secreto. */
    archivo: text("archivo").notNull(),
    archivoMiniatura: text("archivo_miniatura").notNull(),
    hash: char("hash", { length: 64 }).notNull(),
    ancho: integer("ancho").notNull(),
    alto: integer("alto").notNull(),
    bytes: integer("bytes").notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: creadoPor(),
    /** Nulo = vigente. */
    reemplazadaEn: marcaTiempo("reemplazada_en"),
    /** La foto que la reemplazó; nula si se quitó sin reemplazo. */
    reemplazadaPor: uuid("reemplazada_por").references((): AnyPgColumn => productoFoto.id),
    /** Cuándo la limpieza de los 90 días borró sus archivos (13.4). */
    archivoBorradoEn: marcaTiempo("archivo_borrado_en"),
  },
  (t) => [
    check("producto_foto_hash_formato", sql`${t.hash} ~ '^[0-9a-f]{64}$'`),
    check("producto_foto_medidas", sql`${t.ancho} > 0 AND ${t.alto} > 0 AND ${t.bytes} > 0`),
    check(
      "producto_foto_reemplazo_ordenado",
      sql`${t.reemplazadaPor} IS NULL OR ${t.reemplazadaEn} IS NOT NULL`,
    ),
    check(
      "producto_foto_borrado_solo_no_vigente",
      sql`${t.archivoBorradoEn} IS NULL OR ${t.reemplazadaEn} IS NOT NULL`,
    ),
    // Una vigente por producto y color, también «sin color». Drizzle no sabe escribir
    // NULLS NOT DISTINCT en un índice: la migración 0033 lo agrega a mano.
    uniqueIndex("producto_foto_vigente_unica")
      .on(t.productoId, t.colorId)
      .where(sql`${t.reemplazadaEn} IS NULL`),
    index("producto_foto_color_idx").on(t.colorId),
    index("producto_foto_limpieza_idx")
      .on(t.reemplazadaEn)
      .where(sql`${t.reemplazadaEn} IS NOT NULL AND ${t.archivoBorradoEn} IS NULL`),
  ],
);

export const codigoBarras = erp.table(
  "codigo_barras",
  {
    id: idPrimario(),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    /** Único en toda la empresa: un código lleva a un solo SKU. */
    codigo: text("codigo").notNull().unique(),
    tipo: text("tipo", { enum: TIPOS_CODIGO_BARRAS }).notNull(),
    principal: boolean("principal").notNull().default(false),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("codigo_barras_tipo_valido", enLista("tipo", TIPOS_CODIGO_BARRAS)),
    check(
      "codigo_barras_formato",
      sql`(${t.tipo} IN ('ean13', 'interno') AND ${t.codigo} ~ '^[0-9]{13}$')
        OR (${t.tipo} = 'otro' AND ${t.codigo} ~ '^[0-9A-Za-z-]{4,32}$')`,
    ),
    check("codigo_barras_interno_prefijo", sql`${t.tipo} <> 'interno' OR ${t.codigo} LIKE '29%'`),
    uniqueIndex("codigo_barras_un_principal")
      .on(t.skuId)
      .where(sql`${t.principal}`),
    index("codigo_barras_sku_idx").on(t.skuId),
  ],
);

export const listaPrecio = erp.table(
  "lista_precio",
  {
    id: idPrimario(),
    nombre: text("nombre").notNull().unique(),
    tipo: text("tipo", { enum: TIPOS_LISTA_PRECIO }).notNull(),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("lista_precio_tipo_valido", enLista("tipo", TIPOS_LISTA_PRECIO)),
    uniqueIndex("lista_precio_una_base")
      .on(t.tipo)
      .where(sql`${t.tipo} = 'base'`),
    check("lista_precio_base_activa", sql`${t.tipo} <> 'base' OR ${t.activo}`),
  ],
);

/**
 * Precio por lista, SKU y escala, con IGV. Nunca se edita: un cambio cierra el vigente
 * (`vigente_hasta`) y crea uno nuevo. Un trigger (migración 0003) lo hace cumplir.
 */
export const precio = erp.table(
  "precio",
  {
    id: idPrimario(),
    listaPrecioId: uuid("lista_precio_id")
      .notNull()
      .references(() => listaPrecio.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidadMinima: integer("cantidad_minima").notNull().default(1),
    precio: numeric("precio", { precision: 14, scale: 2 }).notNull(),
    vigenteDesde: marcaTiempo("vigente_desde").notNull().defaultNow(),
    /** Exclusivo. Nulo = vigente. */
    vigenteHasta: marcaTiempo("vigente_hasta"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("precio_cantidad_minima", sql`${t.cantidadMinima} >= 1`),
    check("precio_positivo", sql`${t.precio} > 0`),
    // Múltiplo de S/ 0.10 (catalogo.md, punto 13; migración 0014 revisa los existentes).
    check("precio_multiplo_010", sql`mod(${t.precio}, 0.10) = 0`),
    check(
      "precio_vigencia_ordenada",
      sql`${t.vigenteHasta} IS NULL OR ${t.vigenteHasta} > ${t.vigenteDesde}`,
    ),
    // Un solo precio vigente por lista, SKU y escala.
    uniqueIndex("precio_vigente_unico")
      .on(t.listaPrecioId, t.skuId, t.cantidadMinima)
      .where(sql`${t.vigenteHasta} IS NULL`),
    index("precio_sku_idx").on(t.skuId, t.listaPrecioId),
  ],
);
