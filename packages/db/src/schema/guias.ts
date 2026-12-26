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
} from "drizzle-orm/pg-core";
import { sku } from "./catalogo";
import { enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { transferencia } from "./inventario";
import { local, serie } from "./organizacion";
import { usuario } from "./usuarios";

// Guía de remisión remitente de las transferencias, motivo 04 (docs/modulos/facturacion.md, sección
// 13; migración 0059).

export const ORIGENES_GUIA = ["erp", "sol"] as const;
export const MODALIDADES_TRASLADO = ["privado", "publico"] as const;
/** Mismos valores que `ESTADOS_GUIA` en @aspire/core. */
export const ESTADOS_GUIA_REMISION = [
  "pendiente",
  "enviado",
  "aceptado",
  "observado",
  "rechazado",
  "descartada",
  "sustituida",
  "de_baja",
] as const;
/** Una guía viva aparta stock e impide editar, anular o emitir otra (13.5). */
export const ESTADOS_GUIA_VIVA = ["pendiente", "enviado", "aceptado", "observado"] as const;
/** Catálogo SUNAT 06 para una persona: DNI, carné de extranjería o pasaporte. */
export const TIPOS_DOCUMENTO_CONDUCTOR = ["1", "4", "7"] as const;

const creadoPor = () =>
  uuid("created_by")
    .notNull()
    .references(() => usuario.id);
const refUsuario = (nombre: string) => uuid(nombre).references(() => usuario.id);

/**
 * Copia de lo que se declara a SUNAT. Inmutable salvo el estado, la respuesta, el envío, la baja,
 * la nota de evento y la marca de sobrante (trigger y permisos por columna). Los datos del
 * conductor son personales (13.12): solo los ve `guias.ver_conductor`.
 */
export const guiaRemision = erp.table(
  "guia_remision",
  {
    id: idPrimario(),
    transferenciaId: uuid("transferencia_id")
      .notNull()
      .references(() => transferencia.id),
    /** `sol`: hecha en el portal de SUNAT con clave SOL y registrada aquí (13.8). */
    origen: text("origen", { enum: ORIGENES_GUIA }).notNull(),
    /** Nulo si es `sol`: esa serie la pone SUNAT. */
    serieId: uuid("serie_id").references(() => serie.id),
    serie: char("serie", { length: 4 }).notNull(),
    correlativo: integer("correlativo").notNull(),
    fechaEmision: date("fecha_emision", { mode: "string" }).notNull(),
    fechaTraslado: date("fecha_traslado", { mode: "string" }).notNull(),
    motivoTraslado: char("motivo_traslado", { length: 2 }).notNull().default("04"),
    modalidad: text("modalidad", { enum: MODALIDADES_TRASLADO }).notNull(),
    vehiculoM1L: boolean("vehiculo_m1_l").notNull(),
    pesoBrutoKg: numeric("peso_bruto_kg", { precision: 12, scale: 3 }).notNull(),
    bultos: integer("bultos").notNull(),
    partidaLocalId: uuid("partida_local_id")
      .notNull()
      .references(() => local.id),
    partidaDireccion: text("partida_direccion").notNull(),
    partidaUbigeo: char("partida_ubigeo", { length: 6 }).notNull(),
    partidaEstablecimiento: char("partida_establecimiento", { length: 4 }).notNull(),
    llegadaLocalId: uuid("llegada_local_id")
      .notNull()
      .references(() => local.id),
    llegadaDireccion: text("llegada_direccion").notNull(),
    llegadaUbigeo: char("llegada_ubigeo", { length: 6 }).notNull(),
    llegadaEstablecimiento: char("llegada_establecimiento", { length: 4 }).notNull(),
    destinatarioRuc: char("destinatario_ruc", { length: 11 }).notNull(),
    destinatarioRazonSocial: text("destinatario_razon_social").notNull(),
    destinatarioDireccion: text("destinatario_direccion").notNull(),
    placa: text("placa"),
    conductorTipoDocumento: char("conductor_tipo_documento", {
      length: 1,
      enum: TIPOS_DOCUMENTO_CONDUCTOR,
    }),
    conductorNumeroDocumento: text("conductor_numero_documento"),
    conductorNombres: text("conductor_nombres"),
    conductorApellidos: text("conductor_apellidos"),
    conductorLicencia: text("conductor_licencia"),
    transportistaRuc: char("transportista_ruc", { length: 11 }),
    transportistaRazonSocial: text("transportista_razon_social"),

    estadoSunat: text("estado_sunat", { enum: ESTADOS_GUIA_REMISION }).notNull(),
    codigoRespuesta: text("codigo_respuesta"),
    descripcionRespuesta: text("descripcion_respuesta"),
    qrCadena: text("qr_cadena"),
    /** El PDF trae los datos del conductor y abre sin clave: solo con `guias.ver_conductor`. */
    enlacePdf: text("enlace_pdf"),
    enlaceXml: text("enlace_xml"),
    enlaceCdr: text("enlace_cdr"),
    /** En una `sustituida`, avisa que hay dos guías para la misma transferencia (GR-47). */
    aceptadaEn: marcaTiempo("aceptada_en"),
    sustituidaEn: marcaTiempo("sustituida_en"),

    /** Cuándo le toca al worker; nulo si terminó o está detenida. */
    proximoIntentoEn: marcaTiempo("proximo_intento_en"),
    /** Un proceso la está enviando o consultando hasta esta hora: nadie más la toma. */
    tomadaHasta: marcaTiempo("tomada_hasta"),
    /**
     * Emisiones empezadas, anotadas antes de llamar a Nubefact. Si supera a las de `envio_sunat`,
     * una quedó sin respuesta (se cayó el proceso) y pudo haber llegado.
     */
    emisionesIniciadas: integer("emisiones_iniciadas").notNull().default(0),

    bajaFecha: date("baja_fecha", { mode: "string" }),
    bajaMotivo: text("baja_motivo"),
    bajaPor: refUsuario("baja_por"),
    bajaEn: marcaTiempo("baja_en"),
    /** Guía por evento hecha en SUNAT con la mercadería en camino (13.9). */
    eventoNumero: text("evento_numero"),
    eventoNota: text("evento_nota"),
    eventoPor: refUsuario("evento_por"),
    eventoEn: marcaTiempo("evento_en"),
    viajoConSobrante: boolean("viajo_con_sobrante").notNull().default(false),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    unique("guia_remision_numero").on(t.serie, t.correlativo),
    uniqueIndex("guia_remision_una_viva")
      .on(t.transferenciaId)
      .where(enLista("estado_sunat", ESTADOS_GUIA_VIVA)),
    check("guia_remision_origen_valido", enLista("origen", ORIGENES_GUIA)),
    check(
      "guia_remision_serie_segun_origen",
      sql`(${t.origen} = 'erp') = (${t.serieId} IS NOT NULL)`,
    ),
    check(
      "guia_remision_sol_aceptada",
      sql`${t.origen} = 'erp' OR ${t.estadoSunat} IN ('aceptado', 'de_baja')`,
    ),
    check("guia_remision_estado_valido", enLista("estado_sunat", ESTADOS_GUIA_REMISION)),
    check("guia_remision_correlativo_rango", sql`${t.correlativo} BETWEEN 1 AND 99999999`),
    check("guia_remision_motivo", sql`${t.motivoTraslado} = '04'`),
    check("guia_remision_modalidad_valida", enLista("modalidad", MODALIDADES_TRASLADO)),
    check("guia_remision_fecha_traslado", sql`${t.fechaTraslado} >= ${t.fechaEmision}`),
    check("guia_remision_peso_positivo", sql`${t.pesoBrutoKg} > 0`),
    check("guia_remision_bultos_rango", sql`${t.bultos} BETWEEN 1 AND 999999`),
    check("guia_remision_locales_distintos", sql`${t.partidaLocalId} <> ${t.llegadaLocalId}`),
    // Privado: placa y los cinco datos del conductor. Público: ningún dato del conductor.
    check(
      "guia_remision_datos_por_modalidad",
      sql`CASE WHEN ${t.modalidad} = 'privado'
        THEN ${t.placa} IS NOT NULL AND ${t.transportistaRuc} IS NULL
          AND num_nonnulls(${t.conductorTipoDocumento}, ${t.conductorNumeroDocumento}, ${t.conductorNombres}, ${t.conductorApellidos}, ${t.conductorLicencia}) = 5
        ELSE num_nonnulls(${t.conductorTipoDocumento}, ${t.conductorNumeroDocumento}, ${t.conductorNombres}, ${t.conductorApellidos}, ${t.conductorLicencia}) = 0
          AND CASE WHEN ${t.vehiculoM1L} THEN ${t.placa} IS NOT NULL
            ELSE ${t.transportistaRuc} IS NOT NULL END
      END`,
    ),
    check(
      "guia_remision_transportista_completo",
      sql`(${t.transportistaRuc} IS NULL) = (${t.transportistaRazonSocial} IS NULL)`,
    ),
    check(
      "guia_remision_aceptada_con_hora",
      sql`${t.estadoSunat} NOT IN ('aceptado', 'observado', 'de_baja') OR ${t.aceptadaEn} IS NOT NULL`,
    ),
    check(
      "guia_remision_sustituida_con_hora",
      sql`(${t.estadoSunat} = 'sustituida') = (${t.sustituidaEn} IS NOT NULL)`,
    ),
    check(
      "guia_remision_baja_completa",
      sql`num_nonnulls(${t.bajaFecha}, ${t.bajaMotivo}, ${t.bajaPor}, ${t.bajaEn}) =
        CASE WHEN ${t.estadoSunat} = 'de_baja' THEN 4 ELSE 0 END`,
    ),
    check(
      "guia_remision_evento_completo",
      sql`num_nonnulls(${t.eventoNumero}, ${t.eventoNota}, ${t.eventoPor}, ${t.eventoEn}) IN (0, 4)`,
    ),
    check("guia_remision_emisiones_validas", sql`${t.emisionesIniciadas} >= 0`),
    index("guia_remision_transferencia").on(t.transferenciaId),
    index("guia_remision_por_procesar")
      .on(t.proximoIntentoEn)
      .where(sql`${t.proximoIntentoEn} IS NOT NULL`),
    index("guia_remision_partida").on(t.partidaLocalId, t.fechaTraslado),
    index("guia_remision_llegada").on(t.llegadaLocalId, t.fechaTraslado),
    index("guia_remision_serie_idx").on(t.serieId),
  ],
);

/** Lo que declara la guía, sin costos ni precios. Solo se inserta. */
export const guiaRemisionLinea = erp.table(
  "guia_remision_linea",
  {
    id: idPrimario(),
    guiaRemisionId: uuid("guia_remision_id")
      .notNull()
      .references(() => guiaRemision.id),
    skuId: uuid("sku_id")
      .notNull()
      .references(() => sku.id),
    codigo: text("codigo").notNull(),
    descripcion: text("descripcion").notNull(),
    unidadMedida: text("unidad_medida").notNull().default("NIU"),
    cantidad: integer("cantidad").notNull(),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("guia_remision_linea_sku").on(t.guiaRemisionId, t.skuId),
    check("guia_remision_linea_cantidad", sql`${t.cantidad} > 0`),
    check("guia_remision_linea_unidad", sql`${t.unidadMedida} = 'NIU'`),
    index("guia_remision_linea_sku_idx").on(t.skuId),
  ],
);

/** Vehículos frecuentes, para no escribir la placa cada vez (GR-P8). */
export const vehiculoTraslado = erp.table(
  "vehiculo_traslado",
  {
    id: idPrimario(),
    placa: text("placa").notNull().unique(),
    /** Auto de hasta 8 pasajeros o moto. */
    vehiculoM1L: boolean("vehiculo_m1_l").notNull(),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [check("vehiculo_traslado_placa", sql`${t.placa} ~ '^[A-Z0-9]{6,8}$'`)],
);

/** Conductores frecuentes. Al desactivar uno se borran su documento y su licencia (13.12). */
export const conductorTraslado = erp.table(
  "conductor_traslado",
  {
    id: idPrimario(),
    tipoDocumento: char("tipo_documento", { length: 1, enum: TIPOS_DOCUMENTO_CONDUCTOR }).notNull(),
    numeroDocumento: text("numero_documento"),
    nombres: text("nombres").notNull(),
    apellidos: text("apellidos").notNull(),
    licencia: text("licencia"),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("conductor_traslado_tipo", enLista("tipo_documento", TIPOS_DOCUMENTO_CONDUCTOR)),
    check(
      "conductor_traslado_datos_segun_activo",
      sql`num_nonnulls(${t.numeroDocumento}, ${t.licencia}) = CASE WHEN ${t.activo} THEN 2 ELSE 0 END`,
    ),
    uniqueIndex("conductor_traslado_documento")
      .on(t.tipoDocumento, t.numeroDocumento)
      .where(sql`${t.activo}`),
  ],
);
