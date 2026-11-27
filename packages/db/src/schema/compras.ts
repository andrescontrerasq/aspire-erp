import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  index,
  integer,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { AFECTACIONES_IGV, sku } from "./catalogo";
import {
  costo,
  dinero,
  enLista,
  erp,
  idPrimario,
  marcaTiempo,
  numeroLegible,
  tiempos,
} from "./comunes";
import { almacen } from "./organizacion";
import { usuario } from "./usuarios";

// docs/modelo-datos.md, secciones 6 y 8, y docs/modulos/compras.md (sección 12).

/** Catálogo SUNAT 06. Por ahora un proveedor siempre se identifica con RUC. */
export const TIPOS_DOCUMENTO_PROVEEDOR = ["6"] as const;
export const ESTADOS_ORDEN_COMPRA = [
  "borrador",
  "por_liberar",
  "rechazada",
  "emitida",
  "recibida_parcial",
  "recibida",
  "cerrada",
  "anulada",
] as const;
export const ESTADOS_RECEPCION = ["por_liberar", "liberada", "rechazada"] as const;
export const ORIGENES_COSTO_RECEPCION = ["orden", "manual"] as const;
export const DECISIONES_LIBERACION = ["liberada", "rechazada"] as const;
/** Catálogo SUNAT 01: `01` factura, `03` boleta. */
export const TIPOS_DOCUMENTO_FACTURA_PROVEEDOR = ["01", "03"] as const;
export const ESTADOS_FACTURA_PROVEEDOR = ["registrada", "anulada"] as const;

const creadoPor = () =>
  uuid("created_by")
    .notNull()
    .references(() => usuario.id);

/** `valor_unitario` sin IGV, afectación y montos de una línea de compra. */
const montosLinea = () => ({
  valorUnitario: costo("valor_unitario").notNull(),
  afectacionIgv: char("afectacion_igv", { length: 2, enum: AFECTACIONES_IGV })
    .notNull()
    .default("10"),
  baseImponible: dinero("base_imponible").notNull(),
  igv: dinero("igv").notNull(),
  total: dinero("total").notNull(),
});

/** Totales de un documento: la suma de sus líneas. */
const totalesDocumento = () => ({
  baseImponible: dinero("base_imponible").notNull(),
  igv: dinero("igv").notNull(),
  total: dinero("total").notNull(),
});

export const ordenCompraNumeroSecuencia = erp.sequence("orden_compra_numero_seq", {
  startWith: 1,
});
export const recepcionNumeroSecuencia = erp.sequence("recepcion_numero_seq", { startWith: 1 });

/**
 * Proveedor (mayorista local). No se borra: se desactiva. `contacto` y `telefono` son datos
 * personales: solo los ve quien tiene `proveedores.gestionar`.
 */
export const proveedor = erp.table(
  "proveedor",
  {
    id: idPrimario(),
    tipoDocumento: char("tipo_documento", { length: 1, enum: TIPOS_DOCUMENTO_PROVEEDOR })
      .notNull()
      .default("6"),
    numeroDocumento: text("numero_documento").notNull(),
    razonSocial: text("razon_social").notNull(),
    contacto: text("contacto"),
    telefono: text("telefono"),
    email: text("email"),
    direccion: text("direccion"),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    /** Nulo solo en los proveedores del seed. */
    createdBy: uuid("created_by").references(() => usuario.id),
  },
  (t) => [
    unique("proveedor_documento").on(t.tipoDocumento, t.numeroDocumento),
    check("proveedor_tipo_documento_valido", enLista("tipo_documento", TIPOS_DOCUMENTO_PROVEEDOR)),
    check("proveedor_ruc_formato", sql`${t.numeroDocumento} ~ '^[0-9]{11}$'`),
  ],
);

/**
 * Hasta qué total (con IGV, inclusive) alcanza con 1 liberación (`nivel` 1) y con 2 (`nivel` 2).
 * Por encima del segundo monto se necesitan 3.
 */
export const politicaLiberacionCompra = erp.table(
  "politica_liberacion_compra",
  {
    id: idPrimario(),
    nivel: integer("nivel").notNull().unique(),
    montoHasta: dinero("monto_hasta").notNull(),
    ...tiempos(),
  },
  (t) => [
    check("politica_liberacion_nivel", sql`${t.nivel} IN (1, 2)`),
    check("politica_liberacion_monto", sql`${t.montoHasta} > 0`),
  ],
);

export const ordenCompra = erp.table(
  "orden_compra",
  {
    id: idPrimario(),
    numero: numeroLegible("OC", "orden_compra_numero_seq"),
    proveedorId: uuid("proveedor_id")
      .notNull()
      .references(() => proveedor.id),
    almacenDestinoId: uuid("almacen_destino_id")
      .notNull()
      .references(() => almacen.id),
    fecha: date("fecha").notNull(),
    estado: text("estado", { enum: ESTADOS_ORDEN_COMPRA }).notNull().default("borrador"),
    /** Con factura (el IGV es crédito fiscal). Sin ella, el costo es todo lo pagado. */
    conCreditoFiscal: boolean("con_credito_fiscal").notNull().default(true),
    /** Se fija al enviar a liberación; un cambio de montos posterior no lo altera. */
    nivelesRequeridos: integer("niveles_requeridos"),
    /** Sube al retirar a borrador: las liberaciones de rondas anteriores ya no cuentan. */
    ronda: integer("ronda").notNull().default(0),
    observacion: text("observacion"),
    ...totalesDocumento(),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("orden_compra_estado_valido", enLista("estado", ESTADOS_ORDEN_COMPRA)),
    check(
      "orden_compra_niveles",
      sql`${t.nivelesRequeridos} IS NULL OR ${t.nivelesRequeridos} BETWEEN 1 AND 3`,
    ),
    // Solo un borrador (o uno anulado desde borrador) va sin niveles.
    check(
      "orden_compra_niveles_segun_estado",
      sql`${t.estado} IN ('borrador', 'anulada') OR ${t.nivelesRequeridos} IS NOT NULL`,
    ),
    check("orden_compra_ronda", sql`${t.ronda} >= 0`),
    check("orden_compra_total", sql`${t.total} > 0 AND ${t.total} = ${t.baseImponible} + ${t.igv}`),
    index("orden_compra_estado").on(t.estado),
    index("orden_compra_proveedor").on(t.proveedorId),
    index("orden_compra_almacen_destino_idx").on(t.almacenDestinoId),
  ],
);

export const ordenCompraLinea = erp.table(
  "orden_compra_linea",
  {
    id: idPrimario(),
    ordenCompraId: uuid("orden_compra_id")
      .notNull()
      .references(() => ordenCompra.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidad: integer("cantidad").notNull(),
    /** Lo que ya entró por recepciones. La base no deja recibir más de lo pedido. */
    cantidadRecibida: integer("cantidad_recibida").notNull().default(0),
    ...montosLinea(),
    ...tiempos(),
  },
  (t) => [
    unique("orden_compra_linea_sku").on(t.ordenCompraId, t.skuId),
    check("orden_compra_linea_cantidad", sql`${t.cantidad} > 0`),
    check("orden_compra_linea_recibida", sql`${t.cantidadRecibida} BETWEEN 0 AND ${t.cantidad}`),
    check("orden_compra_linea_afectacion", enLista("afectacion_igv", AFECTACIONES_IGV)),
    check(
      "orden_compra_linea_montos",
      sql`${t.valorUnitario} > 0 AND ${t.igv} >= 0 AND ${t.total} = ${t.baseImponible} + ${t.igv}`,
    ),
    index("orden_compra_linea_sku_idx").on(t.skuId),
  ],
);

/**
 * La mercadería que llega: lo único de compras que mueve el kardex. Contra una orden nace
 * `liberada` (la orden ya se liberó); sin orden nace `por_liberar` y entra al stock con su
 * última liberación.
 */
export const recepcion = erp.table(
  "recepcion",
  {
    id: idPrimario(),
    numero: numeroLegible("RC", "recepcion_numero_seq"),
    proveedorId: uuid("proveedor_id")
      .notNull()
      .references(() => proveedor.id),
    ordenCompraId: uuid("orden_compra_id").references(() => ordenCompra.id),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
    estado: text("estado", { enum: ESTADOS_RECEPCION }).notNull(),
    conCreditoFiscal: boolean("con_credito_fiscal").notNull(),
    /** Solo en la compra sin orden. */
    nivelesRequeridos: integer("niveles_requeridos"),
    /** Cuándo entró al stock (nulo mientras espera liberación o si se rechazó). */
    ingresadaEn: marcaTiempo("ingresada_en"),
    /** Serie y número de la guía o del comprobante con que llegó. */
    guiaProveedor: text("guia_proveedor"),
    observacion: text("observacion"),
    ...totalesDocumento(),
    ...tiempos(),
    /** Quien recibió (contra orden) o quien compró (sin orden). */
    createdBy: creadoPor(),
  },
  (t) => [
    check("recepcion_estado_valido", enLista("estado", ESTADOS_RECEPCION)),
    check(
      "recepcion_niveles",
      sql`${t.nivelesRequeridos} IS NULL OR ${t.nivelesRequeridos} BETWEEN 1 AND 3`,
    ),
    // Contra una orden no se libera de nuevo; sin orden siempre lleva sus niveles.
    check(
      "recepcion_niveles_segun_orden",
      sql`(${t.ordenCompraId} IS NULL) = (${t.nivelesRequeridos} IS NOT NULL)`,
    ),
    check(
      "recepcion_con_orden_liberada",
      sql`${t.ordenCompraId} IS NULL OR ${t.estado} = 'liberada'`,
    ),
    check(
      "recepcion_ingresada_segun_estado",
      sql`(${t.estado} = 'liberada') = (${t.ingresadaEn} IS NOT NULL)`,
    ),
    check("recepcion_total", sql`${t.total} > 0 AND ${t.total} = ${t.baseImponible} + ${t.igv}`),
    index("recepcion_estado").on(t.estado),
    index("recepcion_orden").on(t.ordenCompraId),
    index("recepcion_proveedor").on(t.proveedorId),
    index("recepcion_almacen_idx").on(t.almacenId),
  ],
);

export const recepcionLinea = erp.table(
  "recepcion_linea",
  {
    id: idPrimario(),
    recepcionId: uuid("recepcion_id")
      .notNull()
      .references(() => recepcion.id),
    ordenCompraLineaId: uuid("orden_compra_linea_id").references(() => ordenCompraLinea.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidad: integer("cantidad").notNull(),
    ...montosLinea(),
    /** El costo que entra al kardex (sin IGV con factura; todo lo pagado sin ella). */
    costoUnitario: costo("costo_unitario").notNull(),
    costoOrigen: text("costo_origen", { enum: ORIGENES_COSTO_RECEPCION }).notNull(),
    ...tiempos(),
  },
  (t) => [
    unique("recepcion_linea_sku").on(t.recepcionId, t.skuId),
    check("recepcion_linea_cantidad", sql`${t.cantidad} > 0`),
    check("recepcion_linea_afectacion", enLista("afectacion_igv", AFECTACIONES_IGV)),
    check("recepcion_linea_costo_origen", enLista("costo_origen", ORIGENES_COSTO_RECEPCION)),
    check(
      "recepcion_linea_origen_segun_orden",
      sql`(${t.costoOrigen} = 'orden') = (${t.ordenCompraLineaId} IS NOT NULL)`,
    ),
    check(
      "recepcion_linea_montos",
      sql`${t.valorUnitario} > 0 AND ${t.costoUnitario} > 0 AND ${t.igv} >= 0 AND ${t.total} = ${t.baseImponible} + ${t.igv}`,
    ),
    index("recepcion_linea_orden_linea").on(t.ordenCompraLineaId),
    index("recepcion_linea_sku_idx").on(t.skuId),
  ],
);

/**
 * Cada liberación o rechazo de una orden o de una compra sin orden. Solo se inserta (trigger).
 * Otro trigger rechaza al creador del documento y una ronda que no sea la vigente.
 */
export const liberacionCompra = erp.table(
  "liberacion_compra",
  {
    id: idPrimario(),
    ordenCompraId: uuid("orden_compra_id").references(() => ordenCompra.id),
    recepcionId: uuid("recepcion_id").references(() => recepcion.id),
    /** La ronda del documento al liberar; en una recepción siempre es 0. */
    ronda: integer("ronda").notNull().default(0),
    nivel: integer("nivel").notNull(),
    decision: text("decision", { enum: DECISIONES_LIBERACION }).notNull(),
    motivo: text("motivo"),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuario.id),
    fecha: marcaTiempo("fecha").notNull().defaultNow(),
  },
  (t) => [
    check("liberacion_un_documento", sql`num_nonnulls(${t.ordenCompraId}, ${t.recepcionId}) = 1`),
    check("liberacion_nivel", sql`${t.nivel} BETWEEN 1 AND 3`),
    check("liberacion_ronda", sql`${t.ronda} >= 0`),
    check("liberacion_decision_valida", enLista("decision", DECISIONES_LIBERACION)),
    check(
      "liberacion_rechazo_con_motivo",
      sql`${t.decision} = 'liberada' OR char_length(btrim(coalesce(${t.motivo}, ''))) > 0`,
    ),
    // Un nivel se decide una sola vez por ronda y nadie decide dos veces en la misma ronda.
    uniqueIndex("liberacion_orden_nivel")
      .on(t.ordenCompraId, t.ronda, t.nivel)
      .where(sql`${t.ordenCompraId} IS NOT NULL`),
    uniqueIndex("liberacion_orden_usuario")
      .on(t.ordenCompraId, t.ronda, t.usuarioId)
      .where(sql`${t.ordenCompraId} IS NOT NULL`),
    uniqueIndex("liberacion_recepcion_nivel")
      .on(t.recepcionId, t.ronda, t.nivel)
      .where(sql`${t.recepcionId} IS NOT NULL`),
    uniqueIndex("liberacion_recepcion_usuario")
      .on(t.recepcionId, t.ronda, t.usuarioId)
      .where(sql`${t.recepcionId} IS NOT NULL`),
    index("liberacion_compra_usuario_idx").on(t.usuarioId),
  ],
);

/** Factura o boleta del proveedor. No mueve stock; se anula si se digitó mal. */
export const facturaProveedor = erp.table(
  "factura_proveedor",
  {
    id: idPrimario(),
    proveedorId: uuid("proveedor_id")
      .notNull()
      .references(() => proveedor.id),
    tipoDocumento: char("tipo_documento", {
      length: 2,
      enum: TIPOS_DOCUMENTO_FACTURA_PROVEEDOR,
    }).notNull(),
    serie: text("serie").notNull(),
    numero: text("numero").notNull(),
    fechaEmision: date("fecha_emision").notNull(),
    fechaVencimiento: date("fecha_vencimiento"),
    ...totalesDocumento(),
    /** El total del papel; puede diferir de la suma de líneas hasta S/ 0.10. */
    totalImpreso: dinero("total_impreso").notNull(),
    /** Percepción del IGV: no es costo ni IGV; se suma a lo que hay que pagar. */
    percepcion: dinero("percepcion"),
    estado: text("estado", { enum: ESTADOS_FACTURA_PROVEEDOR }).notNull().default("registrada"),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    // Una anulada por error de digitación no impide registrar bien el mismo documento.
    uniqueIndex("factura_proveedor_documento")
      .on(t.proveedorId, t.tipoDocumento, t.serie, t.numero)
      .where(sql`${t.estado} = 'registrada'`),
    check(
      "factura_proveedor_tipo_valido",
      enLista("tipo_documento", TIPOS_DOCUMENTO_FACTURA_PROVEEDOR),
    ),
    check("factura_proveedor_estado_valido", enLista("estado", ESTADOS_FACTURA_PROVEEDOR)),
    check(
      "factura_proveedor_serie_numero",
      sql`${t.serie} ~ '^[A-Z0-9]{1,4}$' AND ${t.numero} ~ '^[0-9]{1,8}$'`,
    ),
    check(
      "factura_proveedor_total",
      sql`${t.total} > 0 AND ${t.total} = ${t.baseImponible} + ${t.igv} AND ${t.totalImpreso} > 0`,
    ),
    check("factura_proveedor_percepcion", sql`${t.percepcion} IS NULL OR ${t.percepcion} >= 0`),
    check(
      "factura_proveedor_vencimiento",
      sql`${t.fechaVencimiento} IS NULL OR ${t.fechaVencimiento} >= ${t.fechaEmision}`,
    ),
    index("factura_proveedor_fecha").on(t.fechaEmision),
  ],
);

export const facturaProveedorLinea = erp.table(
  "factura_proveedor_linea",
  {
    id: idPrimario(),
    facturaProveedorId: uuid("factura_proveedor_id")
      .notNull()
      .references(() => facturaProveedor.id),
    /** Nulo en una línea de gasto (flete, embalaje): no entra al costo. */
    skuId: uuid("sku_id").references(() => sku.id),
    descripcion: text("descripcion"),
    cantidad: integer("cantidad").notNull(),
    ...montosLinea(),
    ...tiempos(),
  },
  (t) => [
    check("factura_linea_cantidad", sql`${t.cantidad} > 0`),
    check("factura_linea_afectacion", enLista("afectacion_igv", AFECTACIONES_IGV)),
    check(
      "factura_linea_gasto_con_descripcion",
      sql`${t.skuId} IS NOT NULL OR char_length(btrim(coalesce(${t.descripcion}, ''))) > 0`,
    ),
    check(
      "factura_linea_montos",
      sql`${t.valorUnitario} > 0 AND ${t.igv} >= 0 AND ${t.total} = ${t.baseImponible} + ${t.igv}`,
    ),
    index("factura_linea_factura").on(t.facturaProveedorId),
    index("factura_proveedor_linea_sku_idx").on(t.skuId),
  ],
);

/** Una factura puede cubrir varias recepciones y una recepción venir con varias facturas. */
export const facturaProveedorRecepcion = erp.table(
  "factura_proveedor_recepcion",
  {
    id: idPrimario(),
    facturaProveedorId: uuid("factura_proveedor_id")
      .notNull()
      .references(() => facturaProveedor.id),
    recepcionId: uuid("recepcion_id")
      .notNull()
      .references(() => recepcion.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("factura_recepcion_unica").on(t.facturaProveedorId, t.recepcionId),
    index("factura_recepcion_recepcion").on(t.recepcionId),
  ],
);
