import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  numeric,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { dinero, erp, idPrimario, marcaTiempo } from "./comunes";
import { trabajador } from "./personal";
import { usuario } from "./usuarios";

// docs/modulos/comisiones.md (aprobada el 2026-12-18), migración 0056.

const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);
/** Tasa en % con hasta 4 decimales (1.5 = 1,5 %). */
const tasa = (nombre: string) => numeric(nombre, { precision: 7, scale: 4 });
/** `AAAA-MM`. */
const mes = (nombre: string) => text(nombre);
const mesValido = (columna: string) => sql.raw(`${columna} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`);

/** Esquema de comisión desde el día 1 de un mes (sección 6). Solo se anula uno que aún no empieza. */
export const comisionEsquema = erp.table(
  "comision_esquema",
  {
    id: idPrimario(),
    vigenteDesde: date("vigente_desde", { mode: "string" }).notNull(),
    tasaBase: tasa("tasa_base").notNull(),
    /** Fracción de la tasa para liquidación (0 a 1). */
    factorLiquidacion: numeric("factor_liquidacion", { precision: 5, scale: 4 }).notNull(),
    anuladoEn: marcaTiempo("anulado_en"),
    anuladoPor: refUsuario("anulado_por"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("comision_esquema_dia_1", sql`extract(day from ${t.vigenteDesde}) = 1`),
    check("comision_esquema_tasa", sql`${t.tasaBase} BETWEEN 0 AND 100`),
    check("comision_esquema_factor", sql`${t.factorLiquidacion} BETWEEN 0 AND 1`),
    check("comision_esquema_anulado", sql`(${t.anuladoEn} IS NULL) = (${t.anuladoPor} IS NULL)`),
    uniqueIndex("comision_esquema_vigente_unico")
      .on(t.vigenteDesde)
      .where(sql`${t.anuladoEn} IS NULL`),
  ],
);

/** Tramos del esquema (hasta 3), por cumplimiento creciente. */
export const comisionTramo = erp.table(
  "comision_tramo",
  {
    id: idPrimario(),
    esquemaId: uuid("esquema_id")
      .notNull()
      .references(() => comisionEsquema.id),
    orden: integer("orden").notNull(),
    desdeCumplimiento: numeric("desde_cumplimiento", { precision: 7, scale: 2 }).notNull(),
    tasa: tasa("tasa").notNull(),
  },
  (t) => [
    unique("comision_tramo_orden").on(t.esquemaId, t.orden),
    check("comision_tramo_orden_valido", sql`${t.orden} BETWEEN 1 AND 3`),
    check("comision_tramo_desde", sql`${t.desdeCumplimiento} > 0`),
    check("comision_tramo_tasa", sql`${t.tasa} BETWEEN 0 AND 100`),
  ],
);

/** Meta de venta (sin IGV) de una vendedora en un mes (CM-P9). */
export const comisionMeta = erp.table(
  "comision_meta",
  {
    id: idPrimario(),
    trabajadorId: uuid("trabajador_id")
      .notNull()
      .references(() => trabajador.id),
    mes: mes("mes").notNull(),
    monto: dinero("monto").notNull(),
    /** Obligatorio si el admin la cambió con el mes ya empezado. */
    motivo: text("motivo"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by").notNull(),
    updatedAt: marcaTiempo("updated_at").notNull().defaultNow(),
    updatedBy: refUsuario("updated_by").notNull(),
  },
  (t) => [
    unique("comision_meta_unica").on(t.trabajadorId, t.mes),
    check("comision_meta_mes", mesValido("mes")),
    check("comision_meta_monto", sql`${t.monto} > 0`),
  ],
);

/** Ajuste con motivo a una vendedora en un mes aún abierto (CM-P11). Inmutable. */
export const comisionAjuste = erp.table(
  "comision_ajuste",
  {
    id: idPrimario(),
    trabajadorId: uuid("trabajador_id")
      .notNull()
      .references(() => trabajador.id),
    mes: mes("mes").notNull(),
    /** Con signo. */
    monto: dinero("monto").notNull(),
    motivo: text("motivo").notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("comision_ajuste_mes", mesValido("mes")),
    check("comision_ajuste_monto", sql`${t.monto} <> 0`),
    check("comision_ajuste_motivo", sql`length(btrim(${t.motivo})) >= 3`),
    index("comision_ajuste_mes_idx").on(t.mes),
  ],
);

/** Cierre de un mes (sección 7). Inmutable, uno por mes. */
export const comisionCierre = erp.table(
  "comision_cierre",
  {
    id: idPrimario(),
    mes: mes("mes").notNull(),
    esquemaId: uuid("esquema_id")
      .notNull()
      .references(() => comisionEsquema.id),
    cerradoEn: marcaTiempo("cerrado_en").notNull().defaultNow(),
    cerradoPor: refUsuario("cerrado_por").notNull(),
  },
  (t) => [
    unique("comision_cierre_mes").on(t.mes),
    check("comision_cierre_mes_valido", mesValido("mes")),
  ],
);

/** Una vendedora en el cierre: lo que se le calculó. Inmutable. */
export const comisionCierreLinea = erp.table(
  "comision_cierre_linea",
  {
    id: idPrimario(),
    cierreId: uuid("cierre_id")
      .notNull()
      .references(() => comisionCierre.id),
    trabajadorId: uuid("trabajador_id")
      .notNull()
      .references(() => trabajador.id),
    comisionable: dinero("comisionable").notNull(),
    liquidacion: dinero("liquidacion").notNull(),
    devoluciones: dinero("devoluciones").notNull(),
    devolucionesLiquidacion: dinero("devoluciones_liquidacion").notNull(),
    ventaNeta: dinero("venta_neta").notNull(),
    meta: dinero("meta"),
    cumplimiento: numeric("cumplimiento", { precision: 9, scale: 2 }),
    tasa: tasa("tasa").notNull(),
    comision: dinero("comision").notNull(),
    ajustes: dinero("ajustes").notNull(),
    /** Comisión + ajustes (lo que va a la planilla). */
    total: dinero("total").notNull(),
  },
  (t) => [
    unique("comision_cierre_linea_unica").on(t.cierreId, t.trabajadorId),
    check("comision_cierre_linea_comision", sql`${t.comision} >= 0`),
    check("comision_cierre_linea_total", sql`${t.total} = ${t.comision} + ${t.ajustes}`),
    check(
      "comision_cierre_linea_neta",
      sql`${t.ventaNeta} = ${t.comisionable} - ${t.devoluciones}`,
    ),
  ],
);
