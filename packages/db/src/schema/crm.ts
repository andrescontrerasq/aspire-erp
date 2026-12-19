import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { cliente } from "./clientes";
import { costo, enLista, erp, idPrimario, marcaTiempo } from "./comunes";
import { local } from "./organizacion";
import { usuario } from "./usuarios";

// CRM (docs/modulos/crm.md, sección 7; migración 0046, aprobada por Andrés el 2026-12-15).

/** Segmento del cliente al momento del contacto (crm.md, regla 12). */
export const SEGMENTOS_CONTACTO = [
  "nuevo",
  "dormido",
  "en_riesgo",
  "frecuente",
  "ocasional",
  "sin_compras",
] as const;

/** Resultado de un contacto (regla 24). */
export const RESULTADOS_CONTACTO_CLIENTE = [
  "escrito",
  "respondio",
  "no_interesa",
  "numero_equivocado",
  "no_contactar",
] as const;

/**
 * Parámetros de los segmentos, la pausa entre contactos y las plantillas (reglas 17 y 18), con
 * historial: nunca se editan; cambiarlos cierra el vigente (`vigente_hasta`) y crea otro.
 * Sin filas, core usa los valores por defecto de la spec.
 */
export const crmParametro = erp.table(
  "crm_parametro",
  {
    id: idPrimario(),
    nuevoDias: integer("nuevo_dias").notNull(),
    dormidoMinCompras: integer("dormido_min_compras").notNull(),
    dormidoDias: integer("dormido_dias").notNull(),
    riesgoDesdeDias: integer("riesgo_desde_dias").notNull(),
    riesgoMinCompras: integer("riesgo_min_compras").notNull(),
    frecuenteMinCompras: integer("frecuente_min_compras").notNull(),
    ventanaDias: integer("ventana_dias").notNull(),
    contactoPausaDias: integer("contacto_pausa_dias").notNull(),
    /** Tope de puntos de regalo por cliente y campaña (sección 13, S20; migración 0052). */
    puntosRegaloMax: integer("puntos_regalo_max").notNull().default(500),
    plantillaEnRiesgo: text("plantilla_en_riesgo").notNull(),
    plantillaDormido: text("plantilla_dormido").notNull(),
    plantillaNuevo: text("plantilla_nuevo").notNull(),
    plantillaGeneral: text("plantilla_general").notNull(),
    vigenteDesde: marcaTiempo("vigente_desde").notNull().defaultNow(),
    /** Excluido. Nulo = vigente. */
    vigenteHasta: marcaTiempo("vigente_hasta"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => usuario.id),
  },
  (t) => [
    check(
      "crm_parametro_enteros_positivos",
      sql`${t.nuevoDias} > 0 AND ${t.dormidoMinCompras} > 0 AND ${t.dormidoDias} > 0
        AND ${t.riesgoDesdeDias} > 0 AND ${t.riesgoMinCompras} >= 2 AND ${t.frecuenteMinCompras} >= 2
        AND ${t.ventanaDias} > 0 AND ${t.contactoPausaDias} > 0
        AND ${t.puntosRegaloMax} BETWEEN 1 AND 10000`,
    ),
    check(
      "crm_parametro_dias_ordenados",
      sql`${t.nuevoDias} < ${t.riesgoDesdeDias} AND ${t.riesgoDesdeDias} < ${t.dormidoDias}
        AND ${t.dormidoDias} <= ${t.ventanaDias}`,
    ),
    check(
      "crm_parametro_plantillas",
      sql`btrim(${t.plantillaEnRiesgo}) <> '' AND btrim(${t.plantillaDormido}) <> ''
        AND btrim(${t.plantillaNuevo}) <> '' AND btrim(${t.plantillaGeneral}) <> ''
        AND length(${t.plantillaEnRiesgo}) <= 1000 AND length(${t.plantillaDormido}) <= 1000
        AND length(${t.plantillaNuevo}) <= 1000 AND length(${t.plantillaGeneral}) <= 1000`,
    ),
    check(
      "crm_parametro_vigencia_ordenada",
      sql`${t.vigenteHasta} IS NULL OR ${t.vigenteDesde} < ${t.vigenteHasta}`,
    ),
    uniqueIndex("crm_parametro_uno_vigente")
      .on(sql`(true)`)
      .where(sql`${t.vigenteHasta} IS NULL`),
    index("crm_parametro_desde").on(t.vigenteDesde),
    index("crm_parametro_created_by_idx").on(t.createdBy),
  ],
);

/**
 * Cada contacto hecho desde la lista (regla 24): solo se inserta (un trigger rechaza UPDATE y
 * DELETE). La nota puede tener datos personales: solo la lee quien tiene `clientes.ver_contacto`.
 */
export const clienteContacto = erp.table(
  "cliente_contacto",
  {
    id: idPrimario(),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => cliente.id),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuario.id),
    /** La tienda desde la que escribió, si tiene (encargada). */
    localId: uuid("local_id").references(() => local.id),
    segmento: text("segmento", { enum: SEGMENTOS_CONTACTO }).notNull(),
    resultado: text("resultado", { enum: RESULTADOS_CONTACTO_CLIENTE }).notNull(),
    nota: text("nota"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("cliente_contacto_segmento_valido", enLista("segmento", SEGMENTOS_CONTACTO)),
    check("cliente_contacto_resultado_valido", enLista("resultado", RESULTADOS_CONTACTO_CLIENTE)),
    check(
      "cliente_contacto_nota",
      sql`${t.nota} IS NULL OR (btrim(${t.nota}) <> '' AND length(${t.nota}) <= 300)`,
    ),
    index("cliente_contacto_cliente_fecha").on(t.clienteId, t.createdAt),
    index("cliente_contacto_usuario_idx").on(t.usuarioId),
    index("cliente_contacto_local_idx").on(t.localId),
  ],
);

// ---------------------------------------------------------------------------------------------
// Seguimiento y campañas (crm.md, sección 13; migración 0052, aprobada el 2026-12-16).

export const ORIGENES_TAREA_CRM = ["manual", "recordatorio", "campana"] as const;
export const ESTADOS_TAREA_CRM = ["pendiente", "hecha", "descartada"] as const;
export const ROLES_TAREA_CRM = ["encargada", "vendedora", "ventas_online"] as const;
export const ESTADOS_CAMPANA = ["borrador", "lanzada", "cerrada"] as const;
export const CANALES_CAMPANA = ["whatsapp_manual"] as const;
export const GRUPOS_CAMPANA = ["objetivo", "control"] as const;

/** Recordatorio de temporada (S10 a S13). Se desactiva; no se borra. */
export const crmRecordatorio = erp.table(
  "crm_recordatorio",
  {
    id: idPrimario(),
    nombre: text("nombre").notNull(),
    categorias: uuid("categorias")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    marcas: uuid("marcas")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    mesDesde: integer("mes_desde").notNull(),
    mesHasta: integer("mes_hasta").notNull(),
    avisoDia: integer("aviso_dia").notNull(),
    avisoMes: integer("aviso_mes").notNull(),
    diasParaHacer: integer("dias_para_hacer").notNull().default(14),
    roles: text("roles").array().notNull(),
    /** Solo clientes de esta tienda principal; nulo = todas. */
    localId: uuid("local_id").references(() => local.id),
    plantilla: text("plantilla").notNull(),
    activo: boolean("activo").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => usuario.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    updatedAt: marcaTiempo("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("crm_recordatorio_nombre", sql`length(btrim(${t.nombre})) BETWEEN 3 AND 80`),
    check(
      "crm_recordatorio_que_compraron",
      sql`cardinality(${t.categorias}) + cardinality(${t.marcas}) > 0`,
    ),
    check(
      "crm_recordatorio_fechas",
      sql`${t.mesDesde} BETWEEN 1 AND 12 AND ${t.mesHasta} BETWEEN 1 AND 12
        AND ${t.avisoMes} BETWEEN 1 AND 12 AND ${t.avisoDia} BETWEEN 1 AND 31
        AND ${t.diasParaHacer} BETWEEN 1 AND 90`,
    ),
    check(
      "crm_recordatorio_roles",
      sql`cardinality(${t.roles}) > 0 AND ${t.roles} <@ ARRAY['encargada','vendedora','ventas_online']::text[]`,
    ),
    check(
      "crm_recordatorio_plantilla",
      sql`btrim(${t.plantilla}) <> '' AND length(${t.plantilla}) <= 1000`,
    ),
    index("crm_recordatorio_local_idx").on(t.localId),
    index("crm_recordatorio_created_by_idx").on(t.createdBy),
  ],
);

/** Una corrida por recordatorio y año (S12): solo se inserta. */
export const crmRecordatorioCorrida = erp.table(
  "crm_recordatorio_corrida",
  {
    recordatorioId: uuid("recordatorio_id")
      .notNull()
      .references(() => crmRecordatorio.id),
    anio: integer("anio").notNull(),
    corridaEn: marcaTiempo("corrida_en").notNull().defaultNow(),
    tareas: integer("tareas").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.recordatorioId, t.anio] }),
    check("crm_recordatorio_corrida_tareas", sql`${t.tareas} >= 0`),
  ],
);

/** Campaña (S14 a S18). Lanzada ya no se edita; el resultado se guarda al cerrarse (S25). */
export const crmCampana = erp.table(
  "crm_campana",
  {
    id: idPrimario(),
    nombre: text("nombre").notNull(),
    /** Los filtros de la lista para contactar (segmentos, tienda, canal, persona o empresa). */
    filtros: jsonb("filtros").notNull(),
    plantilla: text("plantilla").notNull(),
    canal: text("canal", { enum: CANALES_CAMPANA }).notNull().default("whatsapp_manual"),
    roles: text("roles").array().notNull(),
    venceEl: date("vence_el", { mode: "string" }).notNull(),
    puntosRegalo: integer("puntos_regalo"),
    /** Valor del punto al lanzar (costo del regalo, S24). */
    valorPunto: costo("valor_punto"),
    ventanaDias: integer("ventana_dias").notNull().default(30),
    estado: text("estado", { enum: ESTADOS_CAMPANA }).notNull().default("borrador"),
    lanzadaEn: marcaTiempo("lanzada_en"),
    lanzadaPor: uuid("lanzada_por").references(() => usuario.id),
    cerradaEn: marcaTiempo("cerrada_en"),
    resultado: jsonb("resultado"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => usuario.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    updatedAt: marcaTiempo("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("crm_campana_nombre", sql`length(btrim(${t.nombre})) BETWEEN 3 AND 80`),
    check(
      "crm_campana_plantilla",
      sql`btrim(${t.plantilla}) <> '' AND length(${t.plantilla}) <= 1000`,
    ),
    check("crm_campana_canal_valido", enLista("canal", CANALES_CAMPANA)),
    check("crm_campana_estado_valido", enLista("estado", ESTADOS_CAMPANA)),
    check(
      "crm_campana_roles",
      sql`cardinality(${t.roles}) > 0 AND ${t.roles} <@ ARRAY['encargada','vendedora','ventas_online']::text[]`,
    ),
    check("crm_campana_ventana", sql`${t.ventanaDias} BETWEEN 7 AND 90`),
    check(
      "crm_campana_regalo",
      sql`${t.puntosRegalo} IS NULL OR ${t.puntosRegalo} BETWEEN 1 AND 10000`,
    ),
    check(
      "crm_campana_lanzada",
      sql`(${t.estado} = 'borrador') = (${t.lanzadaEn} IS NULL)
        AND (${t.lanzadaEn} IS NULL) = (${t.lanzadaPor} IS NULL)
        AND (${t.estado} = 'cerrada') = (${t.cerradaEn} IS NOT NULL)
        AND (${t.puntosRegalo} IS NULL OR ${t.estado} = 'borrador' OR ${t.valorPunto} IS NOT NULL)`,
    ),
    index("crm_campana_estado").on(t.estado),
    index("crm_campana_lanzada_por_idx").on(t.lanzadaPor),
    index("crm_campana_created_by_idx").on(t.createdBy),
  ],
);

/** La audiencia fija al lanzar (S16 y S17): solo se inserta. */
export const crmCampanaCliente = erp.table(
  "crm_campana_cliente",
  {
    campanaId: uuid("campana_id")
      .notNull()
      .references(() => crmCampana.id),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => cliente.id),
    grupo: text("grupo", { enum: GRUPOS_CAMPANA }).notNull(),
    segmento: text("segmento", { enum: SEGMENTOS_CONTACTO }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.campanaId, t.clienteId] }),
    check("crm_campana_cliente_grupo_valido", enLista("grupo", GRUPOS_CAMPANA)),
    check("crm_campana_cliente_segmento_valido", enLista("segmento", SEGMENTOS_CONTACTO)),
    index("crm_campana_cliente_cliente").on(t.clienteId),
  ],
);

/** Tarea de seguimiento (S1 a S9). Solo se actualiza para cerrar o reasignar. */
export const crmTarea = erp.table(
  "crm_tarea",
  {
    id: idPrimario(),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => cliente.id),
    /** Nulo = sin asignar (S8): la ve la encargada. */
    asignadaA: uuid("asignada_a").references(() => usuario.id),
    /** La tienda de la tarea (la principal del cliente o la de quien la creó). */
    localId: uuid("local_id").references(() => local.id),
    origen: text("origen", { enum: ORIGENES_TAREA_CRM }).notNull(),
    recordatorioId: uuid("recordatorio_id").references(() => crmRecordatorio.id),
    recordatorioAnio: integer("recordatorio_anio"),
    campanaId: uuid("campana_id").references(() => crmCampana.id),
    motivo: text("motivo").notNull(),
    /** El mensaje armado para WhatsApp (del recordatorio o la campaña); nulo en las manuales. */
    mensaje: text("mensaje"),
    venceEl: date("vence_el", { mode: "string" }).notNull(),
    estado: text("estado", { enum: ESTADOS_TAREA_CRM }).notNull().default("pendiente"),
    contactoId: uuid("contacto_id").references((): AnyPgColumn => clienteContacto.id),
    motivoDescarte: text("motivo_descarte"),
    cerradaPor: uuid("cerrada_por").references(() => usuario.id),
    cerradaEn: marcaTiempo("cerrada_en"),
    createdBy: uuid("created_by").references(() => usuario.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    updatedAt: marcaTiempo("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("crm_tarea_origen_valido", enLista("origen", ORIGENES_TAREA_CRM)),
    check("crm_tarea_estado_valido", enLista("estado", ESTADOS_TAREA_CRM)),
    check("crm_tarea_motivo", sql`length(btrim(${t.motivo})) BETWEEN 5 AND 200`),
    check(
      "crm_tarea_origen_con_referencia",
      sql`CASE ${t.origen}
        WHEN 'manual' THEN ${t.recordatorioId} IS NULL AND ${t.campanaId} IS NULL AND ${t.createdBy} IS NOT NULL
        WHEN 'recordatorio' THEN ${t.recordatorioId} IS NOT NULL AND ${t.recordatorioAnio} IS NOT NULL AND ${t.campanaId} IS NULL
        ELSE ${t.campanaId} IS NOT NULL AND ${t.recordatorioId} IS NULL END`,
    ),
    check(
      "crm_tarea_cierre",
      sql`CASE ${t.estado}
        WHEN 'pendiente' THEN ${t.cerradaEn} IS NULL AND ${t.contactoId} IS NULL AND ${t.motivoDescarte} IS NULL
        WHEN 'hecha' THEN ${t.cerradaEn} IS NOT NULL AND ${t.contactoId} IS NOT NULL AND ${t.motivoDescarte} IS NULL
        ELSE ${t.cerradaEn} IS NOT NULL AND ${t.contactoId} IS NULL
          AND length(btrim(${t.motivoDescarte})) BETWEEN 5 AND 200 END`,
    ),
    check(
      "crm_tarea_mensaje",
      sql`${t.mensaje} IS NULL OR (btrim(${t.mensaje}) <> '' AND length(${t.mensaje}) <= 1200)`,
    ),
    uniqueIndex("crm_tarea_una_por_campana")
      .on(t.clienteId, t.campanaId)
      .where(sql`${t.campanaId} IS NOT NULL`),
    uniqueIndex("crm_tarea_una_por_recordatorio")
      .on(t.clienteId, t.recordatorioId, t.recordatorioAnio)
      .where(sql`${t.recordatorioId} IS NOT NULL`),
    index("crm_tarea_asignada").on(t.asignadaA, t.estado, t.venceEl),
    index("crm_tarea_cliente").on(t.clienteId, t.estado),
    index("crm_tarea_local").on(t.localId, t.estado),
    index("crm_tarea_contacto_idx").on(t.contactoId),
    index("crm_tarea_campana_idx").on(t.campanaId),
    index("crm_tarea_recordatorio_idx").on(t.recordatorioId),
    index("crm_tarea_cerrada_por_idx").on(t.cerradaPor),
    index("crm_tarea_created_by_idx").on(t.createdBy),
  ],
);
