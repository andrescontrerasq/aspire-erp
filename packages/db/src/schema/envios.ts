import { sql } from "drizzle-orm";
import { boolean, check, index, integer, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { dinero, enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { usuario } from "./usuarios";

// docs/modulos/envios.md, sección 6 (migración 0038). Las listas repiten las de
// @aspire/core (envios); una prueba de core comprueba que coincidan.

export const TIPOS_ZONA_ENVIO = ["lima_callao", "provincias"] as const;

/** Una zona de envío. No se borra: se desactiva. Cada cambio va a la auditoría. */
export const zonaEnvio = erp.table(
  "zona_envio",
  {
    id: idPrimario(),
    nombre: text("nombre").notNull(),
    tipo: text("tipo", { enum: TIPOS_ZONA_ENVIO }).notNull(),
    activa: boolean("activa").notNull().default(true),
    ...tiempos(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => usuario.id),
  },
  (t) => [
    uniqueIndex("zona_envio_nombre_unico").on(sql`lower(${t.nombre})`),
    check("zona_envio_tipo_valido", enLista("tipo", TIPOS_ZONA_ENVIO)),
    check("zona_envio_nombre_no_vacio", sql`btrim(${t.nombre}) <> ''`),
  ],
);

/**
 * Un destino (distrito de Lima o Callao, departamento o `LIMA_PROV`) en su zona. La clave
 * primaria impide que esté en dos zonas; moverlo es un UPDATE auditado.
 */
export const zonaEnvioDestino = erp.table(
  "zona_envio_destino",
  {
    codigo: text("codigo").primaryKey(),
    zonaId: uuid("zona_id")
      .notNull()
      .references(() => zonaEnvio.id),
    ...tiempos(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => usuario.id),
  },
  (t) => [
    check("zona_envio_destino_formato", sql`${t.codigo} ~ '^([0-9]{2}|[0-9]{6}|LIMA_PROV)$'`),
    index("zona_envio_destino_zona").on(t.zonaId),
  ],
);

/**
 * Tarifa de una zona, con historial: nunca se edita; cambiarla cierra la vigente
 * (`vigente_hasta`) y crea otra. Montos con IGV.
 */
export const tarifaEnvio = erp.table(
  "tarifa_envio",
  {
    id: idPrimario(),
    zonaId: uuid("zona_id")
      .notNull()
      .references(() => zonaEnvio.id),
    tarifa: dinero("tarifa").notNull(),
    /** Nulo = la zona no tiene envío gratis. */
    envioGratisDesde: dinero("envio_gratis_desde"),
    diasMin: integer("dias_min").notNull(),
    diasMax: integer("dias_max").notNull(),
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
      "tarifa_envio_monto_valido",
      sql`${t.tarifa} >= 0 AND ${t.tarifa} * 10 = trunc(${t.tarifa} * 10)`,
    ),
    check(
      "tarifa_envio_gratis_positivo",
      sql`${t.envioGratisDesde} IS NULL OR ${t.envioGratisDesde} > 0`,
    ),
    check(
      "tarifa_envio_plazo_valido",
      sql`${t.diasMin} >= 1 AND ${t.diasMin} <= ${t.diasMax} AND ${t.diasMax} <= 30`,
    ),
    check(
      "tarifa_envio_vigencia_ordenada",
      sql`${t.vigenteHasta} IS NULL OR ${t.vigenteDesde} < ${t.vigenteHasta}`,
    ),
    uniqueIndex("tarifa_envio_una_vigente")
      .on(t.zonaId)
      .where(sql`${t.vigenteHasta} IS NULL`),
    index("tarifa_envio_zona_desde").on(t.zonaId, t.vigenteDesde),
  ],
);
