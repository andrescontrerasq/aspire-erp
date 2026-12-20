import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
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
import { proveedor } from "./compras";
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

// docs/modulos/importaciones.md (aprobada el 2026-12-19), secciones 4 a 9 y 11a; migración 0057.

/** IM-P4: dólares y soles. */
export const MONEDAS_IMPORTACION = ["USD", "PEN"] as const;
/** IM-P3: FOB por defecto; los demás se registran igual (el flete y el seguro, como gastos). */
export const INCOTERMS = ["FOB", "FCA", "EXW", "CFR", "CIF"] as const;
export const ESTADOS_IMPORTACION = [
  "borrador",
  "por_liberar",
  "emitida",
  "recibida_parcial",
  "recibida",
  "liquidada",
  "rechazada",
  "anulada",
] as const;
/** `compras`: la tabla de compras · `gerencia`: dos de gerencia (más de S/ 5,000; IM-P6). */
export const TRAMOS_LIBERACION_IMPORTACION = ["compras", "gerencia"] as const;
/** Sección 6: el concepto decide si entra al costo. */
export const CONCEPTOS_GASTO_IMPORTACION = [
  "flete",
  "seguro",
  "derechos_antidumping",
  "agente_aduanas",
  "almacen",
  "estiba",
  "transporte_local",
  "comision_bancaria",
  "intereses",
  "itf",
  "multa",
] as const;
export const COMPROBANTES_GASTO = ["factura", "boleta", "ninguno"] as const;
export const METODOS_PRORRATEO = ["fob", "cantidad"] as const;

const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);
const creadoPor = () => refUsuario("created_by").notNull();
/** Tipo de cambio SUNAT venta, 3 decimales (sección 5). */
const tipoCambio = (nombre: string) => numeric(nombre, { precision: 8, scale: 3 });

export const importacionNumeroSecuencia = erp.sequence("importacion_numero_seq", {
  startWith: 1,
});

/**
 * Expediente de importación (sección 4). Los estados siguen a la orden de compra; `liquidada`
 * cierra el costeo y no se reabre.
 */
export const importacion = erp.table(
  "importacion",
  {
    id: idPrimario(),
    numero: numeroLegible("IM", "importacion_numero_seq"),
    proveedorId: uuid("proveedor_id")
      .notNull()
      .references(() => proveedor.id),
    moneda: char("moneda", { length: 3, enum: MONEDAS_IMPORTACION }).notNull(),
    incoterm: text("incoterm", { enum: INCOTERMS }).notNull().default("FOB"),
    almacenDestinoId: uuid("almacen_destino_id")
      .notNull()
      .references(() => almacen.id),
    estado: text("estado", { enum: ESTADOS_IMPORTACION }).notNull().default("borrador"),
    fechaPedido: date("fecha_pedido").notNull(),
    fechaEmbarque: date("fecha_embarque"),
    fechaLlegada: date("fecha_llegada"),
    observacion: text("observacion"),
    /** Se fijan al enviar a liberación (IM-P6): FOB en soles al TC de ese día. */
    tipoCambioLiberacion: tipoCambio("tipo_cambio_liberacion"),
    montoLiberacion: dinero("monto_liberacion"),
    tramoLiberacion: text("tramo_liberacion", { enum: TRAMOS_LIBERACION_IMPORTACION }),
    nivelesRequeridos: integer("niveles_requeridos"),
    /** Sube al retirar a borrador: las liberaciones de rondas anteriores ya no cuentan. */
    ronda: integer("ronda").notNull().default(0),
    /** Lo que faltaba recibir no llegará (IM-34, IM-45): se puede liquidar con lo recibido. */
    pendienteCerrado: boolean("pendiente_cerrado").notNull().default(false),
    liquidadaPor: refUsuario("liquidada_por"),
    liquidadaEn: marcaTiempo("liquidada_en"),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("importacion_estado_valido", enLista("estado", ESTADOS_IMPORTACION)),
    check("importacion_moneda_valida", enLista("moneda", MONEDAS_IMPORTACION)),
    check("importacion_incoterm_valido", enLista("incoterm", INCOTERMS)),
    check(
      "importacion_tramo_valido",
      sql`${t.tramoLiberacion} IS NULL OR ${t.tramoLiberacion} IN ('compras', 'gerencia')`,
    ),
    check(
      "importacion_niveles",
      sql`${t.nivelesRequeridos} IS NULL OR ${t.nivelesRequeridos} BETWEEN 1 AND 3`,
    ),
    // Fuera del borrador (o de uno anulado desde borrador) la liberación quedó fijada.
    check(
      "importacion_liberacion_segun_estado",
      sql`${t.estado} IN ('borrador', 'anulada') OR (${t.nivelesRequeridos} IS NOT NULL AND ${t.tramoLiberacion} IS NOT NULL AND ${t.montoLiberacion} IS NOT NULL)`,
    ),
    check(
      "importacion_tipo_cambio_liberacion",
      sql`${t.tipoCambioLiberacion} IS NULL OR ${t.tipoCambioLiberacion} > 0`,
    ),
    check("importacion_ronda", sql`${t.ronda} >= 0`),
    check(
      "importacion_liquidada_con_datos",
      sql`(${t.estado} = 'liquidada') = (${t.liquidadaPor} IS NOT NULL AND ${t.liquidadaEn} IS NOT NULL)`,
    ),
    // Separación de funciones también en la base (IM-P12).
    check(
      "importacion_liquida_otra_persona",
      sql`${t.liquidadaPor} IS DISTINCT FROM ${t.createdBy}`,
    ),
    check(
      "importacion_fechas",
      sql`(${t.fechaEmbarque} IS NULL OR ${t.fechaEmbarque} >= ${t.fechaPedido}) AND (${t.fechaLlegada} IS NULL OR ${t.fechaLlegada} >= ${t.fechaPedido})`,
    ),
    index("importacion_estado").on(t.estado),
    index("importacion_proveedor_idx").on(t.proveedorId),
    index("importacion_almacen_destino_idx").on(t.almacenDestinoId),
  ],
);

/** Línea de la factura comercial: FOB unitario en la moneda del expediente. */
export const importacionLinea = erp.table(
  "importacion_linea",
  {
    id: idPrimario(),
    importacionId: uuid("importacion_id")
      .notNull()
      .references(() => importacion.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidad: integer("cantidad").notNull(),
    /** Lo que ya entró por recepciones. La base no deja recibir más que la factura. */
    cantidadRecibida: integer("cantidad_recibida").notNull().default(0),
    fobUnitario: costo("fob_unitario").notNull(),
    /** `round2(cantidad × FOB unitario)`, en la moneda del expediente. */
    total: dinero("total").notNull(),
    /** Precio del mayorista local sin IGV, para comparar (IM-P11). */
    precioReferenciaLocal: costo("precio_referencia_local"),
    ...tiempos(),
  },
  (t) => [
    unique("importacion_linea_sku").on(t.importacionId, t.skuId),
    check("importacion_linea_cantidad", sql`${t.cantidad} > 0`),
    check("importacion_linea_recibida", sql`${t.cantidadRecibida} BETWEEN 0 AND ${t.cantidad}`),
    check("importacion_linea_montos", sql`${t.fobUnitario} > 0 AND ${t.total} > 0`),
    check(
      "importacion_linea_referencia",
      sql`${t.precioReferenciaLocal} IS NULL OR ${t.precioReferenciaLocal} > 0`,
    ),
    index("importacion_linea_sku_idx").on(t.skuId),
  ],
);

/** La DUA del expediente (una por expediente, IM-P3). Montos en soles, copiados de la DUA. */
export const importacionDua = erp.table(
  "importacion_dua",
  {
    id: idPrimario(),
    importacionId: uuid("importacion_id")
      .notNull()
      .unique("importacion_dua_una_por_expediente")
      .references(() => importacion.id),
    numero: text("numero").notNull(),
    fechaNumeracion: date("fecha_numeracion").notNull(),
    tipoCambio: tipoCambio("tipo_cambio").notNull(),
    tasaDespacho: dinero("tasa_despacho").notNull(),
    /** IGV 16 %, IPM 2 % y percepción: crédito fiscal o pago a cuenta; no van al costo. */
    igv: dinero("igv").notNull(),
    ipm: dinero("ipm").notNull(),
    percepcion: dinero("percepcion").notNull(),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("importacion_dua_numero", sql`char_length(btrim(${t.numero})) BETWEEN 1 AND 40`),
    check("importacion_dua_tipo_cambio", sql`${t.tipoCambio} > 0`),
    check(
      "importacion_dua_montos",
      sql`${t.tasaDespacho} >= 0 AND ${t.igv} >= 0 AND ${t.ipm} >= 0 AND ${t.percepcion} >= 0`,
    ),
  ],
);

/** Serie de la DUA: su ad valorem en soles y los SKU que cubre (vacío = todos, una sola serie). */
export const importacionDuaSerie = erp.table(
  "importacion_dua_serie",
  {
    id: idPrimario(),
    duaId: uuid("dua_id")
      .notNull()
      .references(() => importacionDua.id),
    numero: integer("numero").notNull(),
    adValorem: dinero("ad_valorem").notNull(),
    skuIds: uuid("sku_ids")
      .array()
      .notNull()
      .default(sql`'{}'`),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("importacion_dua_serie_numero").on(t.duaId, t.numero),
    check("importacion_dua_serie_numero_valido", sql`${t.numero} > 0`),
    check("importacion_dua_serie_ad_valorem", sql`${t.adValorem} >= 0`),
  ],
);

/**
 * Gasto del expediente (secciones 6 y 8). Un estimado se reemplaza por el real (IM-P9); un gasto
 * mal digitado se anula antes de liquidar. Después de liquidar no se agregan (IM-P13).
 */
export const importacionGasto = erp.table(
  "importacion_gasto",
  {
    id: idPrimario(),
    importacionId: uuid("importacion_id")
      .notNull()
      .references(() => importacion.id),
    concepto: text("concepto", { enum: CONCEPTOS_GASTO_IMPORTACION }).notNull(),
    /** Quien emitió el comprobante (el agente, el almacén); nulo si no hay. */
    proveedorId: uuid("proveedor_id").references(() => proveedor.id),
    comprobante: text("comprobante", { enum: COMPROBANTES_GASTO }).notNull(),
    /** Serie y número del comprobante. */
    numeroComprobante: text("numero_comprobante"),
    fechaEmision: date("fecha_emision").notNull(),
    moneda: char("moneda", { length: 3, enum: MONEDAS_IMPORTACION }).notNull(),
    /** El de la fecha de emisión del comprobante (IM-03); nulo en soles. */
    tipoCambio: tipoCambio("tipo_cambio"),
    base: dinero("base").notNull(),
    igv: dinero("igv").notNull(),
    total: dinero("total").notNull(),
    /** Lo que suma al costo, en soles; nulo si el concepto no entra (IM-07, IM-16). */
    montoAlCosto: dinero("monto_al_costo"),
    metodo: text("metodo", { enum: METODOS_PRORRATEO }).notNull().default("fob"),
    estimado: boolean("estimado").notNull().default(false),
    /** El estimado que este gasto real reemplaza. */
    reemplazaA: uuid("reemplaza_a").references((): AnyPgColumn => importacionGasto.id),
    anuladoEn: marcaTiempo("anulado_en"),
    anuladoPor: refUsuario("anulado_por"),
    motivoAnulacion: text("motivo_anulacion"),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("importacion_gasto_concepto_valido", enLista("concepto", CONCEPTOS_GASTO_IMPORTACION)),
    check("importacion_gasto_comprobante_valido", enLista("comprobante", COMPROBANTES_GASTO)),
    check("importacion_gasto_moneda_valida", enLista("moneda", MONEDAS_IMPORTACION)),
    check("importacion_gasto_metodo_valido", enLista("metodo", METODOS_PRORRATEO)),
    check(
      "importacion_gasto_tipo_cambio",
      sql`(${t.moneda} = 'PEN') = (${t.tipoCambio} IS NULL) AND (${t.tipoCambio} IS NULL OR ${t.tipoCambio} > 0)`,
    ),
    check(
      "importacion_gasto_montos",
      sql`${t.base} > 0 AND ${t.igv} >= 0 AND ${t.total} = ${t.base} + ${t.igv} AND (${t.montoAlCosto} IS NULL OR ${t.montoAlCosto} > 0)`,
    ),
    // Sin comprobante o con boleta no hay IGV que separar.
    check("importacion_gasto_igv_con_factura", sql`${t.comprobante} = 'factura' OR ${t.igv} = 0`),
    // Un estimado no tiene comprobante todavía, ni reemplaza a otro.
    check(
      "importacion_gasto_estimado",
      sql`NOT ${t.estimado} OR (${t.numeroComprobante} IS NULL AND ${t.reemplazaA} IS NULL)`,
    ),
    check("importacion_gasto_reemplazo_distinto", sql`${t.reemplazaA} IS DISTINCT FROM ${t.id}`),
    check(
      "importacion_gasto_anulado",
      sql`(${t.anuladoEn} IS NULL) = (${t.anuladoPor} IS NULL) AND (${t.anuladoEn} IS NULL OR char_length(btrim(coalesce(${t.motivoAnulacion}, ''))) > 0)`,
    ),
    // Un estimado se reemplaza una sola vez (por un gasto vigente).
    uniqueIndex("importacion_gasto_reemplazo_unico")
      .on(t.reemplazaA)
      .where(sql`${t.reemplazaA} IS NOT NULL AND ${t.anuladoEn} IS NULL`),
    index("importacion_gasto_importacion_idx").on(t.importacionId),
    index("importacion_gasto_proveedor_idx").on(t.proveedorId),
  ],
);

/** Resultado de la liquidación por SKU (sección 9). Inmutable. */
export const importacionLiquidacionLinea = erp.table(
  "importacion_liquidacion_linea",
  {
    id: idPrimario(),
    importacionId: uuid("importacion_id")
      .notNull()
      .references(() => importacion.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    cantidadRecibida: integer("cantidad_recibida").notNull(),
    /** FOB pagado en soles (de la cantidad de la factura). */
    fobSoles: dinero("fob_soles").notNull(),
    /** Suma del `costo_total` de sus recepciones (el costo provisional). */
    costoIngresado: dinero("costo_ingresado").notNull(),
    costoFinal: dinero("costo_final").notNull(),
    costoUnitarioFinal: costo("costo_unitario_final").notNull(),
    /** D = costo final − costo ingresado. */
    diferencia: dinero("diferencia").notNull(),
    unidadesAplicadas: integer("unidades_aplicadas").notNull(),
    parteStock: dinero("parte_stock").notNull(),
    /** Va al costo de ventas del mes de la liquidación (Margen real, IM-32). */
    parteCostoVentas: dinero("parte_costo_ventas").notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: creadoPor(),
  },
  (t) => [
    unique("importacion_liquidacion_sku").on(t.importacionId, t.skuId),
    check("importacion_liquidacion_recibida", sql`${t.cantidadRecibida} > 0`),
    check(
      "importacion_liquidacion_aplicadas",
      sql`${t.unidadesAplicadas} BETWEEN 0 AND ${t.cantidadRecibida}`,
    ),
    check(
      "importacion_liquidacion_diferencia",
      sql`${t.diferencia} = ${t.costoFinal} - ${t.costoIngresado}`,
    ),
    check(
      "importacion_liquidacion_reparto",
      sql`${t.parteStock} + ${t.parteCostoVentas} = ${t.diferencia}`,
    ),
    check(
      "importacion_liquidacion_costos",
      sql`${t.costoFinal} > 0 AND ${t.costoIngresado} > 0 AND ${t.costoUnitarioFinal} > 0 AND ${t.fobSoles} > 0`,
    ),
    index("importacion_liquidacion_linea_sku_idx").on(t.skuId),
  ],
);

/** El ajuste de costo de un SKU en un almacén: el origen de su `ajuste_costo`. Inmutable. */
export const importacionAjuste = erp.table(
  "importacion_ajuste",
  {
    id: idPrimario(),
    liquidacionLineaId: uuid("liquidacion_linea_id")
      .notNull()
      .references(() => importacionLiquidacionLinea.id),
    almacenId: uuid("almacen_id")
      .notNull()
      .references(() => almacen.id),
    unidades: integer("unidades").notNull(),
    /** Con signo: lo que suma al valor del stock del almacén. */
    monto: dinero("monto").notNull(),
    promedioAnterior: costo("promedio_anterior").notNull(),
    promedioNuevo: costo("promedio_nuevo").notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: creadoPor(),
  },
  (t) => [
    unique("importacion_ajuste_almacen").on(t.liquidacionLineaId, t.almacenId),
    check("importacion_ajuste_unidades", sql`${t.unidades} > 0`),
    check("importacion_ajuste_monto", sql`${t.monto} <> 0`),
    check(
      "importacion_ajuste_promedios",
      sql`${t.promedioAnterior} >= 0 AND ${t.promedioNuevo} >= 0`,
    ),
    index("importacion_ajuste_almacen_idx").on(t.almacenId),
  ],
);
