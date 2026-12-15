import { sql } from "drizzle-orm";
import { check, index, integer, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { cliente } from "./clientes";
import { enLista, erp, idPrimario, marcaTiempo } from "./comunes";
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
        AND ${t.ventanaDias} > 0 AND ${t.contactoPausaDias} > 0`,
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
