import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  text,
  time,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { equipoCaja, local } from "./organizacion";
import { usuario } from "./usuarios";

// docs/modulos/trabajador.md (aprobada el 2026-12-17), migración 0055. Las listas repiten las de
// @aspire/core (personal/reglas.ts); una prueba de core revisa que coincidan.

export const VINCULOS_TRABAJADOR = ["planilla", "temporal", "practicas", "honorarios"] as const;
/** DNI (1) o carné de extranjería (4). */
export const DOCUMENTOS_TRABAJADOR = ["1", "4"] as const;
export const TIPOS_EXCEPCION_ASISTENCIA = [
  "descanso",
  "turno",
  "vacaciones",
  "licencia_con_goce",
  "licencia_sin_goce",
  "licencia_salud",
  "feriado_no_laborable",
] as const;
export const TIPOS_MARCA = ["entrada", "salida"] as const;
export const ORIGENES_MARCA = ["equipo", "correccion"] as const;

const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);

/**
 * Ficha de trabajador (sección 4): datos laborales mínimos (Ley 29733). Con o sin usuario del
 * ERP. No se borra: al cesar queda con su asistencia (5 años, D. S. 004-2006-TR).
 */
export const trabajador = erp.table(
  "trabajador",
  {
    id: idPrimario(),
    nombres: text("nombres").notNull(),
    tipoDocumento: text("tipo_documento", { enum: DOCUMENTOS_TRABAJADOR }).notNull(),
    numeroDocumento: text("numero_documento").notNull(),
    telefono: text("telefono"),
    emergenciaNombre: text("emergencia_nombre"),
    emergenciaTelefono: text("emergencia_telefono"),
    cargo: text("cargo").notNull(),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    vinculo: text("vinculo", { enum: VINCULOS_TRABAJADOR }).notNull(),
    jornadaSemanalHoras: integer("jornada_semanal_horas").notNull().default(48),
    fechaIngreso: date("fecha_ingreso", { mode: "string" }).notNull(),
    /** Último día trabajado (Lima). */
    fechaCese: date("fecha_cese", { mode: "string" }),
    motivoCese: text("motivo_cese"),
    usuarioId: refUsuario("usuario_id"),
    /** Hash del PIN de asistencia (quien no tiene usuario). Nunca el PIN en texto. */
    pinAsistenciaHash: text("pin_asistencia_hash"),
    debeCambiarPin: boolean("debe_cambiar_pin").notNull().default(true),
    /** Errores seguidos al marcar (AS-05). */
    intentosFallidos: integer("intentos_fallidos").notNull().default(0),
    bloqueadoHasta: marcaTiempo("bloqueado_hasta"),
    /** Gana comisión (comisiones.md, sección 4, CM-P3; migración 0056). */
    comisiona: boolean("comisiona").notNull().default(false),
    ...tiempos(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("trabajador_documento_valido", enLista("tipo_documento", DOCUMENTOS_TRABAJADOR)),
    check(
      "trabajador_numero_documento",
      sql`CASE ${t.tipoDocumento} WHEN '1' THEN ${t.numeroDocumento} ~ '^[0-9]{8}$'
        ELSE ${t.numeroDocumento} ~ '^[A-Z0-9]{8,12}$' END`,
    ),
    check("trabajador_nombres", sql`length(btrim(${t.nombres})) BETWEEN 3 AND 120`),
    check("trabajador_cargo", sql`length(btrim(${t.cargo})) BETWEEN 2 AND 60`),
    check("trabajador_vinculo_valido", enLista("vinculo", VINCULOS_TRABAJADOR)),
    check("trabajador_jornada", sql`${t.jornadaSemanalHoras} BETWEEN 1 AND 48`),
    check(
      "trabajador_cese",
      sql`(${t.fechaCese} IS NULL) = (${t.motivoCese} IS NULL)
        AND (${t.fechaCese} IS NULL OR ${t.fechaCese} >= ${t.fechaIngreso})`,
    ),
    check("trabajador_intentos", sql`${t.intentosFallidos} >= 0`),
    check(
      "trabajador_telefonos",
      sql`(${t.telefono} IS NULL OR ${t.telefono} ~ '^[0-9+ ]{6,20}$')
        AND (${t.emergenciaTelefono} IS NULL OR ${t.emergenciaTelefono} ~ '^[0-9+ ]{6,20}$')`,
    ),
    uniqueIndex("trabajador_documento_unico").on(t.tipoDocumento, t.numeroDocumento),
    uniqueIndex("trabajador_usuario_unico")
      .on(t.usuarioId)
      .where(sql`${t.usuarioId} IS NOT NULL`),
    index("trabajador_local").on(t.localId),
  ],
);

/** Horario semanal desde una fecha (sección 5.1). No cambia: uno nuevo lo reemplaza. */
export const horario = erp.table(
  "horario",
  {
    id: idPrimario(),
    trabajadorId: uuid("trabajador_id")
      .notNull()
      .references(() => trabajador.id),
    vigenteDesde: date("vigente_desde", { mode: "string" }).notNull(),
    /** Un horario que aún no empieza se puede anular (por error al cargarlo). */
    anuladoEn: marcaTiempo("anulado_en"),
    anuladoPor: refUsuario("anulado_por"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("horario_anulado", sql`(${t.anuladoEn} IS NULL) = (${t.anuladoPor} IS NULL)`),
    uniqueIndex("horario_vigente_unico")
      .on(t.trabajadorId, t.vigenteDesde)
      .where(sql`${t.anuladoEn} IS NULL`),
  ],
);

/** Un día de la semana del horario (1 = lunes … 7 = domingo). El día que falta es descanso. */
export const horarioDia = erp.table(
  "horario_dia",
  {
    id: idPrimario(),
    horarioId: uuid("horario_id")
      .notNull()
      .references(() => horario.id),
    diaSemana: integer("dia_semana").notNull(),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    entrada: time("entrada").notNull(),
    salida: time("salida").notNull(),
    refrigerioMinutos: integer("refrigerio_minutos").notNull(),
  },
  (t) => [
    check("horario_dia_semana", sql`${t.diaSemana} BETWEEN 1 AND 7`),
    check(
      "horario_dia_horas",
      sql`${t.salida} > ${t.entrada} AND ${t.refrigerioMinutos} >= 0
        AND ${t.refrigerioMinutos} * interval '1 minute' < ${t.salida} - ${t.entrada}`,
    ),
    uniqueIndex("horario_dia_unico").on(t.horarioId, t.diaSemana),
  ],
);

/** Cambio de un día (sección 5.1): descanso, otro turno, vacaciones, licencia o feriado. */
export const asistenciaExcepcion = erp.table(
  "asistencia_excepcion",
  {
    id: idPrimario(),
    trabajadorId: uuid("trabajador_id")
      .notNull()
      .references(() => trabajador.id),
    dia: date("dia", { mode: "string" }).notNull(),
    tipo: text("tipo", { enum: TIPOS_EXCEPCION_ASISTENCIA }).notNull(),
    localId: uuid("local_id").references(() => local.id),
    entrada: time("entrada"),
    salida: time("salida"),
    refrigerioMinutos: integer("refrigerio_minutos"),
    nota: text("nota"),
    anuladoEn: marcaTiempo("anulado_en"),
    anuladoPor: refUsuario("anulado_por"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("asistencia_excepcion_tipo_valido", enLista("tipo", TIPOS_EXCEPCION_ASISTENCIA)),
    check(
      "asistencia_excepcion_turno",
      sql`(${t.tipo} = 'turno') = (${t.localId} IS NOT NULL)
        AND (${t.tipo} = 'turno') = (${t.entrada} IS NOT NULL)
        AND (${t.tipo} = 'turno') = (${t.salida} IS NOT NULL)
        AND (${t.tipo} = 'turno') = (${t.refrigerioMinutos} IS NOT NULL)
        AND (${t.tipo} <> 'turno' OR (${t.salida} > ${t.entrada} AND ${t.refrigerioMinutos} >= 0
          AND ${t.refrigerioMinutos} * interval '1 minute' < ${t.salida} - ${t.entrada}))`,
    ),
    check("asistencia_excepcion_nota", sql`${t.nota} IS NULL OR length(${t.nota}) <= 200`),
    check(
      "asistencia_excepcion_anulada",
      sql`(${t.anuladoEn} IS NULL) = (${t.anuladoPor} IS NULL)`,
    ),
    uniqueIndex("asistencia_excepcion_unica")
      .on(t.trabajadorId, t.dia)
      .where(sql`${t.anuladoEn} IS NULL`),
  ],
);

/** Feriados nacionales que mantiene el admin (AS-P9). */
export const feriado = erp.table(
  "feriado",
  {
    id: idPrimario(),
    dia: date("dia", { mode: "string" }).notNull(),
    nombre: text("nombre").notNull(),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: refUsuario("created_by").notNull(),
  },
  (t) => [
    check("feriado_nombre", sql`length(btrim(${t.nombre})) BETWEEN 3 AND 80`),
    uniqueIndex("feriado_dia_unico").on(t.dia),
  ],
);

/**
 * Marca de asistencia (sección 5.2) o corrección (5.3). No se edita ni se borra: solo se anula,
 * una vez, con motivo. La hora es la del servidor.
 */
export const marcaAsistencia = erp.table(
  "marca_asistencia",
  {
    id: idPrimario(),
    trabajadorId: uuid("trabajador_id")
      .notNull()
      .references(() => trabajador.id),
    tipo: text("tipo", { enum: TIPOS_MARCA }).notNull(),
    hora: marcaTiempo("hora").notNull().defaultNow(),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    origen: text("origen", { enum: ORIGENES_MARCA }).notNull(),
    equipoCajaId: uuid("equipo_caja_id").references(() => equipoCaja.id),
    /** Corrección: quién la hizo y por qué. */
    corregidaPor: refUsuario("corregida_por"),
    motivo: text("motivo"),
    anuladaEn: marcaTiempo("anulada_en"),
    anuladaPor: refUsuario("anulada_por"),
    motivoAnulacion: text("motivo_anulacion"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("marca_asistencia_tipo_valido", enLista("tipo", TIPOS_MARCA)),
    check("marca_asistencia_origen_valido", enLista("origen", ORIGENES_MARCA)),
    check(
      "marca_asistencia_segun_origen",
      sql`CASE ${t.origen}
        WHEN 'equipo' THEN ${t.equipoCajaId} IS NOT NULL AND ${t.corregidaPor} IS NULL
          AND ${t.motivo} IS NULL
        ELSE ${t.equipoCajaId} IS NULL AND ${t.corregidaPor} IS NOT NULL
          AND btrim(coalesce(${t.motivo}, '')) <> '' END`,
    ),
    check(
      "marca_asistencia_anulada",
      sql`(${t.anuladaEn} IS NULL) = (${t.anuladaPor} IS NULL)
        AND (${t.anuladaEn} IS NULL) = (${t.motivoAnulacion} IS NULL)
        AND (${t.motivoAnulacion} IS NULL OR btrim(${t.motivoAnulacion}) <> '')`,
    ),
    check(
      "marca_asistencia_textos",
      sql`(${t.motivo} IS NULL OR length(${t.motivo}) <= 200)
        AND (${t.motivoAnulacion} IS NULL OR length(${t.motivoAnulacion}) <= 200)`,
    ),
    index("marca_asistencia_trabajador_hora").on(t.trabajadorId, t.hora),
    index("marca_asistencia_local_hora").on(t.localId, t.hora),
  ],
);

/** Horas extra de un día autorizadas o no por la encargada (AS-P11). */
export const asistenciaExtra = erp.table(
  "asistencia_extra",
  {
    id: idPrimario(),
    trabajadorId: uuid("trabajador_id")
      .notNull()
      .references(() => trabajador.id),
    dia: date("dia", { mode: "string" }).notNull(),
    autorizada: boolean("autorizada").notNull(),
    ...tiempos(),
    decididaPor: refUsuario("decidida_por").notNull(),
  },
  (t) => [uniqueIndex("asistencia_extra_unica").on(t.trabajadorId, t.dia)],
);
