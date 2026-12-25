import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sku } from "./catalogo";
import { recepcionLinea } from "./compras";
import { garantiaCaso, garantiaUnidad } from "./garantias";
import { guiaRemision } from "./guias";
import { importacionAjuste } from "./importaciones";
import { costo, enLista, erp, idPrimario, marcaTiempo, numeroLegible, tiempos } from "./comunes";
import { almacen } from "./organizacion";
import { pedidoPersonalizacionLinea } from "./personalizacion";
import { usuario } from "./usuarios";
import { devolucionLinea, ventaLinea } from "./ventas";

// docs/modelo-datos.md, sección 7, y docs/modulos/inventario.md (sección 13).

export const TIPOS_MOVIMIENTO = [
  "inventario_inicial",
  "ingreso_compra",
  "salida_venta",
  "ingreso_devolucion",
  "salida_transferencia",
  "ingreso_transferencia",
  "ajuste_ingreso",
  "ajuste_salida",
  // Cambia el promedio sin mover unidades: la liquidación de una importación (migración 0057).
  "ajuste_costo",
  // Garantías (migración 0058, garantias.md 6.3 y 6.4): el cambio por la misma unidad y lo que
  // responde el proveedor por la unidad fallada.
  "ingreso_garantia",
  "salida_garantia",
  "salida_garantia_proveedor",
  "ingreso_garantia_proveedor",
] as const;
export const MOTIVOS_AJUSTE = [
  "inventario_inicial",
  "conteo",
  "merma",
  "dañado",
  "robo",
  "diferencia_transferencia",
  "otro",
] as const;
export const ESTADOS_AJUSTE = ["borrador", "aprobado", "rechazado"] as const;
export const ESTADOS_TRANSFERENCIA = [
  "borrador",
  "enviada",
  "recibida",
  "recibida_con_diferencias",
  "anulada",
] as const;
export const TIPOS_TOMA = ["inicial", "completa", "ciclica"] as const;
export const ESTADOS_TOMA = ["abierta", "en_recuento", "cerrada", "anulada"] as const;
export const ESTADOS_ZONA = ["pendiente", "contada"] as const;
export const RONDAS_TOMA = ["conteo", "recuento"] as const;

const creadoPor = () =>
  uuid("created_by")
    .notNull()
    .references(() => usuario.id);
const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);

export const ajusteNumeroSecuencia = erp.sequence("ajuste_numero_seq", { startWith: 1 });
export const transferenciaNumeroSecuencia = erp.sequence("transferencia_numero_seq", {
  startWith: 1,
});
export const tomaNumeroSecuencia = erp.sequence("toma_numero_seq", { startWith: 1 });

/**
 * Saldo actual por almacén y SKU: resumen del kardex. Solo lo escribe el servicio de kardex
 * de core, en la misma transacción que el movimiento. Se bloquea con FOR UPDATE al mover stock.
 */
export const existencia = erp.table(
  "existencia",
  {
    id: idPrimario(),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidad: integer("cantidad").notNull(),
    costoPromedio: costo("costo_promedio").notNull(),
    ...tiempos(),
  },
  (t) => [
    unique("existencia_almacen_sku").on(t.almacenId, t.skuId),
    index("existencia_sku").on(t.skuId),
    check("existencia_cantidad_no_negativa", sql`${t.cantidad} >= 0`),
    check("existencia_costo_no_negativo", sql`${t.costoPromedio} >= 0`),
  ],
);

/** Toma de inventario con conteo ciego por zona (docs/modulos/inventario.md, sección 7). */
export const tomaInventario = erp.table(
  "toma_inventario",
  {
    id: idPrimario(),
    numero: numeroLegible("TI", "toma_numero_seq"),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    tipo: text("tipo", { enum: TIPOS_TOMA }).notNull(),
    /** Alcance de la cíclica: categorías y marcas (vacíos en la completa y la inicial). */
    alcanceCategoriaIds: uuid("alcance_categoria_ids")
      .array()
      .notNull()
      .default(sql`'{}'`),
    alcanceMarcaIds: uuid("alcance_marca_ids")
      .array()
      .notNull()
      .default(sql`'{}'`),
    estado: text("estado", { enum: ESTADOS_TOMA }).notNull().default("abierta"),
    recuentoTerminado: boolean("recuento_terminado").notNull().default(false),
    cerradaEn: marcaTiempo("cerrada_en"),
    cerradaPor: refUsuario("cerrada_por"),
    /** El ajuste que generó al cerrarse (nulo si todo cuadró). */
    ajusteId: uuid("ajuste_id").references((): AnyPgColumn => ajusteInventario.id),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("toma_tipo_valido", enLista("tipo", TIPOS_TOMA)),
    check("toma_estado_valido", enLista("estado", ESTADOS_TOMA)),
    // A lo más una toma abierta por almacén.
    uniqueIndex("toma_una_abierta_por_almacen")
      .on(t.almacenId)
      .where(sql`${t.estado} IN ('abierta', 'en_recuento')`),
    index("toma_inventario_ajuste_idx").on(t.ajusteId),
  ],
);

export const tomaZona = erp.table(
  "toma_zona",
  {
    id: idPrimario(),
    tomaId: uuid("toma_id")
      .notNull()
      .references(() => tomaInventario.id),
    nombre: text("nombre").notNull(),
    estado: text("estado", { enum: ESTADOS_ZONA }).notNull().default("pendiente"),
    contadaPor: refUsuario("contada_por"),
    contadaEn: marcaTiempo("contada_en"),
    ...tiempos(),
  },
  (t) => [
    unique("toma_zona_nombre").on(t.tomaId, t.nombre),
    check("toma_zona_estado_valido", enLista("estado", ESTADOS_ZONA)),
    check("toma_zona_nombre_largo", sql`char_length(${t.nombre}) BETWEEN 1 AND 40`),
  ],
);

/** Cada escaneo o cantidad escrita. Las del recuento no son de una zona. */
export const tomaLectura = erp.table(
  "toma_lectura",
  {
    id: idPrimario(),
    tomaId: uuid("toma_id")
      .notNull()
      .references(() => tomaInventario.id),
    zonaId: uuid("zona_id").references(() => tomaZona.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidad: integer("cantidad").notNull(),
    ronda: text("ronda", { enum: RONDAS_TOMA }).notNull(),
    /** La serie escaneada de un SKU con serie: cada una cuenta 1 (garantias.md 4.5; 0058). */
    serie: text("serie"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: creadoPor(),
  },
  (t) => [
    index("toma_lectura_toma_ronda").on(t.tomaId, t.ronda),
    check("toma_lectura_serie_unidad", sql`${t.serie} IS NULL OR ${t.cantidad} = 1`),
    uniqueIndex("toma_lectura_serie_unica")
      .on(t.tomaId, t.ronda, t.serie)
      .where(sql`${t.serie} IS NOT NULL`),
    check("toma_lectura_ronda_valida", enLista("ronda", RONDAS_TOMA)),
    check("toma_lectura_cantidad", sql`${t.cantidad} BETWEEN 1 AND 999`),
    check(
      "toma_lectura_zona_segun_ronda",
      sql`(${t.ronda} = 'conteo') = (${t.zonaId} IS NOT NULL)`,
    ),
    index("toma_lectura_zona_idx").on(t.zonaId),
    index("toma_lectura_sku_idx").on(t.skuId),
  ],
);

/** Resultado por SKU al cerrar el conteo; el recuento y el final se llenan al cerrar la toma. */
export const tomaResultado = erp.table(
  "toma_resultado",
  {
    id: idPrimario(),
    tomaId: uuid("toma_id")
      .notNull()
      .references(() => tomaInventario.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    sistema: integer("sistema").notNull(),
    conteo: integer("conteo").notNull(),
    movido: boolean("movido").notNull(),
    requiereRecuento: boolean("requiere_recuento").notNull(),
    recuento: integer("recuento"),
    final: integer("final"),
    ...tiempos(),
  },
  (t) => [
    unique("toma_resultado_sku").on(t.tomaId, t.skuId),
    check(
      "toma_resultado_no_negativos",
      sql`${t.sistema} >= 0 AND ${t.conteo} >= 0 AND coalesce(${t.recuento}, 0) >= 0 AND coalesce(${t.final}, 0) >= 0`,
    ),
    index("toma_resultado_sku_idx").on(t.skuId),
  ],
);

/** Transferencia entre almacenes (docs/modulos/inventario.md, sección 8). */
export const transferencia = erp.table(
  "transferencia",
  {
    id: idPrimario(),
    numero: numeroLegible("TR", "transferencia_numero_seq"),
    almacenOrigenId: uuid("almacen_origen_id")
      .notNull()
      .references(() => almacen.id),
    almacenDestinoId: uuid("almacen_destino_id")
      .notNull()
      .references(() => almacen.id),
    estado: text("estado", { enum: ESTADOS_TRANSFERENCIA }).notNull().default("borrador"),
    enviadaEn: marcaTiempo("enviada_en"),
    enviadaPor: refUsuario("enviada_por"),
    recibidaEn: marcaTiempo("recibida_en"),
    recibidaPor: refUsuario("recibida_por"),
    observacion: text("observacion"),
    /** La guía de remisión con la que salió: se fija al enviar (migración 0059). */
    guiaRemisionId: uuid("guia_remision_id").references((): AnyPgColumn => guiaRemision.id),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("transferencia_estado_valido", enLista("estado", ESTADOS_TRANSFERENCIA)),
    check("transferencia_origen_distinto", sql`${t.almacenOrigenId} <> ${t.almacenDestinoId}`),
    check(
      "transferencia_enviada_con_datos",
      sql`(${t.estado} IN ('borrador', 'anulada')) = (${t.enviadaEn} IS NULL)`,
    ),
    check(
      "transferencia_recibida_con_datos",
      sql`(${t.estado} IN ('recibida', 'recibida_con_diferencias')) = (${t.recibidaEn} IS NOT NULL)`,
    ),
    // Separación de funciones también en la base: quien envió no recibe. Solo aplica con la
    // recepción (la 0008 exigía distintos también dos nulos y rechazaba los borradores).
    check(
      "transferencia_receptor_distinto_v2",
      sql`${t.recibidaPor} IS NULL OR ${t.recibidaPor} IS DISTINCT FROM ${t.enviadaPor}`,
    ),
    index("transferencia_estado").on(t.estado),
    index("transferencia_almacen_origen_idx").on(t.almacenOrigenId),
    index("transferencia_almacen_destino_idx").on(t.almacenDestinoId),
    index("transferencia_guia_remision_idx").on(t.guiaRemisionId),
  ],
);

export const transferenciaLinea = erp.table(
  "transferencia_linea",
  {
    id: idPrimario(),
    transferenciaId: uuid("transferencia_id")
      .notNull()
      .references(() => transferencia.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidadEnviada: integer("cantidad_enviada").notNull(),
    cantidadRecibida: integer("cantidad_recibida"),
    ...tiempos(),
  },
  (t) => [
    unique("transferencia_linea_sku").on(t.transferenciaId, t.skuId),
    check("transferencia_linea_enviada", sql`${t.cantidadEnviada} > 0`),
    check(
      "transferencia_linea_recibida",
      sql`${t.cantidadRecibida} IS NULL OR ${t.cantidadRecibida} BETWEEN 0 AND ${t.cantidadEnviada}`,
    ),
    index("transferencia_linea_sku_idx").on(t.skuId),
  ],
);

/** Conteos, mermas y correcciones. El kardex se mueve solo al aprobar. */
export const ajusteInventario = erp.table(
  "ajuste_inventario",
  {
    id: idPrimario(),
    numero: numeroLegible("AJ", "ajuste_numero_seq"),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    motivo: text("motivo", { enum: MOTIVOS_AJUSTE }).notNull(),
    estado: text("estado", { enum: ESTADOS_AJUSTE }).notNull().default("borrador"),
    observacion: text("observacion"),
    aprobadoPor: refUsuario("aprobado_por"),
    aprobadoEn: marcaTiempo("aprobado_en"),
    tomaId: uuid("toma_id").references((): AnyPgColumn => tomaInventario.id),
    transferenciaId: uuid("transferencia_id").references(() => transferencia.id),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("ajuste_motivo_valido", enLista("motivo", MOTIVOS_AJUSTE)),
    check("ajuste_estado_valido", enLista("estado", ESTADOS_AJUSTE)),
    check(
      "ajuste_aprobado_con_datos",
      sql`(${t.estado} = 'aprobado') = (${t.aprobadoPor} IS NOT NULL AND ${t.aprobadoEn} IS NOT NULL)`,
    ),
    // Separación de funciones también en la base: quien lo creó no lo aprueba.
    check("ajuste_aprobador_distinto", sql`${t.aprobadoPor} IS DISTINCT FROM ${t.createdBy}`),
    index("ajuste_estado").on(t.estado),
    index("ajuste_inventario_almacen_idx").on(t.almacenId),
    index("ajuste_inventario_toma_idx").on(t.tomaId),
    index("ajuste_inventario_transferencia_idx").on(t.transferenciaId),
  ],
);

export const ajusteLinea = erp.table(
  "ajuste_linea",
  {
    id: idPrimario(),
    ajusteId: uuid("ajuste_id")
      .notNull()
      .references(() => ajusteInventario.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    /** Se llena al aprobar, con el stock de ese momento. */
    cantidadSistema: integer("cantidad_sistema"),
    /** En conteo e inventario inicial. */
    cantidadContada: integer("cantidad_contada"),
    /** Con signo. En un conteo se calcula al aprobar. */
    diferencia: integer("diferencia"),
    /** Solo en inventario inicial; el resto usa el promedio vigente. */
    costoUnitario: costo("costo_unitario"),
    costoEstimado: boolean("costo_estimado").notNull().default(false),
    ...tiempos(),
  },
  (t) => [
    unique("ajuste_linea_sku").on(t.ajusteId, t.skuId),
    check("ajuste_linea_contada", sql`${t.cantidadContada} IS NULL OR ${t.cantidadContada} >= 0`),
    check("ajuste_linea_costo", sql`${t.costoUnitario} IS NULL OR ${t.costoUnitario} > 0`),
    index("ajuste_linea_sku_idx").on(t.skuId),
  ],
);

/**
 * La única forma en que cambia el stock. Inmutable: un trigger rechaza UPDATE, DELETE y TRUNCATE.
 * Cada movimiento apunta a exactamente un documento de origen; los de ventas se agregan con
 * sus tablas (paso 7).
 */
export const movimientoKardex = erp.table(
  "movimiento_kardex",
  {
    id: idPrimario(),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
    tipo: text("tipo", { enum: TIPOS_MOVIMIENTO }).notNull(),
    /** Con signo: positiva entra, negativa sale. */
    cantidad: integer("cantidad").notNull(),
    costoUnitario: costo("costo_unitario").notNull(),
    /** Con el mismo signo que la cantidad. */
    costoTotal: numeric("costo_total", { precision: 14, scale: 2 }).notNull(),
    saldoCantidad: integer("saldo_cantidad").notNull(),
    saldoCostoPromedio: costo("saldo_costo_promedio").notNull(),
    transferenciaLineaId: uuid("transferencia_linea_id").references(() => transferenciaLinea.id),
    ajusteLineaId: uuid("ajuste_linea_id").references(() => ajusteLinea.id),
    recepcionLineaId: uuid("recepcion_linea_id").references(() => recepcionLinea.id),
    /** Salida de una venta, o su reingreso si se anula (al costo de la venta). */
    ventaLineaId: uuid("venta_linea_id").references(() => ventaLinea.id),
    devolucionLineaId: uuid("devolucion_linea_id").references(() => devolucionLinea.id),
    /** La prenda que entra o sale del almacén «Personalización» por su pedido (migración 0054). */
    personalizacionLineaId: uuid("personalizacion_linea_id").references(
      (): AnyPgColumn => pedidoPersonalizacionLinea.id,
    ),
    /** El ajuste de costo de la liquidación de una importación (migración 0057). */
    importacionAjusteId: uuid("importacion_ajuste_id").references(
      (): AnyPgColumn => importacionAjuste.id,
    ),
    /** El cambio por la misma unidad y la respuesta del proveedor de un caso (migración 0058). */
    garantiaCasoId: uuid("garantia_caso_id").references((): AnyPgColumn => garantiaCaso.id),
    /** GS-42: la unidad de una devolución por falla del POS que se liquida con el proveedor. */
    garantiaUnidadId: uuid("garantia_unidad_id").references((): AnyPgColumn => garantiaUnidad.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by"),
  },
  (t) => [
    index("kardex_almacen_sku_fecha").on(t.almacenId, t.skuId, t.fecha, t.id),
    check("kardex_tipo_valido", enLista("tipo", TIPOS_MOVIMIENTO)),
    // Solo `ajuste_costo` va con cantidad 0 (y siempre con 0): cambia el promedio, no las unidades.
    check("kardex_cantidad_segun_tipo", sql`(${t.cantidad} = 0) = (${t.tipo} = 'ajuste_costo')`),
    check(
      "kardex_ajuste_costo_de_importacion",
      sql`(${t.tipo} = 'ajuste_costo') = (${t.importacionAjusteId} IS NOT NULL)`,
    ),
    check(
      "kardex_signo_segun_tipo",
      sql`(${t.cantidad} > 0) = (${t.tipo} IN ('inventario_inicial', 'ingreso_compra', 'ingreso_devolucion', 'ingreso_transferencia', 'ajuste_ingreso', 'ingreso_garantia', 'ingreso_garantia_proveedor'))`,
    ),
    // Los movimientos de garantía salen solo de su caso, y el caso solo mueve esos tipos.
    check(
      "kardex_garantia_de_su_caso",
      sql`(${t.tipo} IN ('ingreso_garantia', 'salida_garantia', 'salida_garantia_proveedor', 'ingreso_garantia_proveedor')) = (num_nonnulls(${t.garantiaCasoId}, ${t.garantiaUnidadId}) = 1)
        AND (${t.garantiaUnidadId} IS NULL OR ${t.tipo} IN ('salida_garantia_proveedor', 'ingreso_garantia_proveedor'))`,
    ),
    check("kardex_costo_no_negativo", sql`${t.costoUnitario} >= 0`),
    check("kardex_saldo_no_negativo", sql`${t.saldoCantidad} >= 0`),
    // Sin usuario solo la salida de una venta (la venta web) o el reingreso de una devolución; el
    // trigger `kardex_validar_creado_por` de la 0040 exige que esa devolución sea la cancelación
    // automática del recojo (ADR 0021).
    check(
      "kardex_creado_por",
      sql`${t.createdBy} IS NOT NULL OR ${t.ventaLineaId} IS NOT NULL OR ${t.devolucionLineaId} IS NOT NULL`,
    ),
    check(
      "kardex_un_solo_origen",
      sql`num_nonnulls(${t.transferenciaLineaId}, ${t.ajusteLineaId}, ${t.recepcionLineaId}, ${t.ventaLineaId}, ${t.devolucionLineaId}, ${t.personalizacionLineaId}, ${t.importacionAjusteId}, ${t.garantiaCasoId}, ${t.garantiaUnidadId}) = 1`,
    ),
    index("kardex_recepcion_linea").on(t.recepcionLineaId),
    index("kardex_venta_linea").on(t.ventaLineaId),
    index("kardex_devolucion_linea").on(t.devolucionLineaId),
    index("kardex_personalizacion_linea").on(t.personalizacionLineaId),
    index("kardex_garantia_caso").on(t.garantiaCasoId),
    index("kardex_garantia_unidad").on(t.garantiaUnidadId),
    // Un solo movimiento por ajuste de la liquidación.
    uniqueIndex("kardex_importacion_ajuste")
      .on(t.importacionAjusteId)
      .where(sql`${t.importacionAjusteId} IS NOT NULL`),
    // El último movimiento de un par (el mayor id, uuidv7) lo busca el trigger que cuadra existencia.
    index("kardex_almacen_sku_id").on(t.almacenId, t.skuId, t.id),
    index("movimiento_kardex_sku_idx").on(t.skuId),
    index("movimiento_kardex_transferencia_linea_idx").on(t.transferenciaLineaId),
    index("movimiento_kardex_ajuste_linea_idx").on(t.ajusteLineaId),
  ],
);

/**
 * Stock mínimo por SKU y almacén (docs/modulos/inventario.md, sección 16.6). Es un parámetro, no
 * un saldo ni un documento: se edita, y quitarlo borra la fila (queda en la auditoría). Que el
 * almacén no sea el de tránsito lo verifica core.
 */
export const stockMinimo = erp.table(
  "stock_minimo",
  {
    id: idPrimario(),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    minimo: integer("minimo").notNull(),
    /** Hasta dónde se repone; sin él, el objetivo es 2 × mínimo. */
    maximo: integer("maximo"),
    ...tiempos(),
    createdBy: creadoPor(),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => usuario.id),
  },
  (t) => [
    unique("stock_minimo_almacen_sku").on(t.almacenId, t.skuId),
    index("stock_minimo_sku_idx").on(t.skuId),
    check("stock_minimo_minimo_positivo", sql`${t.minimo} > 0`),
    check("stock_minimo_maximo", sql`${t.maximo} IS NULL OR ${t.maximo} >= ${t.minimo}`),
  ],
);
