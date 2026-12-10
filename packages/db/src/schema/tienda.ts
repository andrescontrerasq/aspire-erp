import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { sku } from "./catalogo";
import { enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { usuario } from "./usuarios";

// Frontera con la tienda virtual (docs/modulos/tienda.md, secciones 4.5, 4.6 y 12; migración 0025).

export const ESTADOS_OUTBOX = ["pendiente", "enviado", "reemplazado", "fallido"] as const;
export const NIVELES_WEB = ["disponible", "ultimas", "agotado"] as const;

/** `bigint` que se lee y se escribe como texto (la `version` del contrato es un entero como texto). */
const bigintTexto = customType<{ data: string; driverData: string }>({
  dataType: () => "bigint",
});

/**
 * Bandeja de salida de eventos hacia la tienda. El evento se escribe en la misma transacción que
 * el cambio. `datos`, `tipo`, `entidad_id`, `version` y `esquema` no se modifican nunca; solo el
 * estado de envío (un trigger y los permisos por columna lo garantizan).
 */
export const outbox = erp.table(
  "outbox",
  {
    id: idPrimario(),
    tipo: text("tipo").notNull(),
    entidadId: uuid("entidad_id").notNull(),
    /** De `erp.evento_version_seq`, creciente en toda la base (sección 4.2). */
    version: bigintTexto("version")
      .notNull()
      .default(sql`nextval('erp.evento_version_seq')`),
    /** Versión del contrato (`esquema` del sobre). */
    esquema: integer("esquema").notNull().default(1),
    datos: jsonb("datos").notNull(),
    estado: text("estado", { enum: ESTADOS_OUTBOX }).notNull().default("pendiente"),
    intentos: integer("intentos").notNull().default(0),
    proximoIntentoEn: marcaTiempo("proximo_intento_en").notNull().defaultNow(),
    /** Motivo corto del último fallo, sin datos personales. */
    ultimoError: text("ultimo_error"),
    enviadoEn: marcaTiempo("enviado_en"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("outbox_version_unico").on(t.version),
    check("outbox_estado_valido", enLista("estado", ESTADOS_OUTBOX)),
    check("outbox_intentos_no_negativo", sql`${t.intentos} >= 0`),
    check("outbox_esquema_positivo", sql`${t.esquema} >= 1`),
    index("outbox_pendientes")
      .on(t.proximoIntentoEn, t.id)
      .where(sql`${t.estado} = 'pendiente'`),
    index("outbox_entidad").on(t.tipo, t.entidadId),
    // El aviso de eventos fallidos (entrega 1.3) los busca en cada página: índice solo de esos.
    index("outbox_fallidos")
      .on(t.tipo, t.entidadId)
      .where(sql`${t.estado} = 'fallido'`),
  ],
);

/**
 * Último nivel de disponibilidad web emitido por SKU: el evento solo sale cuando el nivel cambia
 * (sección 4.6). Se actualiza en la misma transacción que el evento.
 */
export const disponibilidadWebNivel = erp.table(
  "disponibilidad_web_nivel",
  {
    skuId: uuid("sku_id")
      .primaryKey()
      .references(() => sku.id),
    nivel: text("nivel", { enum: NIVELES_WEB }).notNull(),
    ...tiempos(),
  },
  () => [check("disponibilidad_web_nivel_valido", enLista("nivel", NIVELES_WEB))],
);

/**
 * Token de servicio de la tienda (docs/modulos/tienda.md, sección 11). Del token solo se guarda su
 * SHA-256 (nunca el token). Puede haber dos activos a la vez para rotar. No se borra: se desactiva,
 * y un token desactivado no se reactiva (un trigger y los permisos por columna lo garantizan).
 */
export const tokenServicio = erp.table(
  "token_servicio",
  {
    id: idPrimario(),
    nombre: text("nombre").notNull().unique(),
    hash: char("hash", { length: 64 }).notNull(),
    activo: boolean("activo").notNull().default(true),
    /** Se anota a lo más una vez por minuto (el proceso de la API solo puede escribir esta columna). */
    ultimoUsoEn: marcaTiempo("ultimo_uso_en"),
    desactivadoEn: marcaTiempo("desactivado_en"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    /** Nulo cuando lo crea el script de administración (sin sesión de usuario). */
    createdBy: uuid("created_by").references(() => usuario.id),
  },
  (t) => [
    unique("token_servicio_hash_unico").on(t.hash),
    check("token_servicio_hash_formato", sql`${t.hash} ~ '^[0-9a-f]{64}$'`),
    check("token_servicio_nombre_valido", sql`char_length(${t.nombre}) between 3 and 60`),
    check(
      "token_servicio_desactivado_coherente",
      sql`(${t.activo} AND ${t.desactivadoEn} IS NULL) OR (NOT ${t.activo} AND ${t.desactivadoEn} IS NOT NULL)`,
    ),
    index("token_servicio_creado_por").on(t.createdBy),
  ],
);

/**
 * Informe de la reconciliación nocturna que manda la tienda (docs/modulos/tienda.md, sección 8.1;
 * migración 0034). Solo conteos. No se edita ni se borra: solo se marca como visto (un trigger y
 * los permisos por columna lo garantizan). La misma `fecha` y `corrio_en` es el mismo informe.
 */
export const reconciliacionWeb = erp.table(
  "reconciliacion_web",
  {
    id: idPrimario(),
    /** Día en Lima de la corrida. */
    fecha: date("fecha", { mode: "string" }).notNull(),
    corrioEn: marcaTiempo("corrio_en").notNull(),
    difProducto: integer("dif_producto").notNull(),
    difPrecio: integer("dif_precio").notNull(),
    difDisponibilidad: integer("dif_disponibilidad").notNull(),
    difTarifaEnvio: integer("dif_tarifa_envio").notNull(),
    /** El token con que llegó: si se desactiva, sus informes ya no cuentan para el aviso. */
    tokenId: uuid("token_id")
      .notNull()
      .references(() => tokenServicio.id),
    vistoEn: marcaTiempo("visto_en"),
    vistoPor: uuid("visto_por").references(() => usuario.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("reconciliacion_web_corrida_unica").on(t.fecha, t.corrioEn),
    check(
      "reconciliacion_web_conteos_no_negativos",
      sql`${t.difProducto} >= 0 AND ${t.difPrecio} >= 0 AND ${t.difDisponibilidad} >= 0 AND ${t.difTarifaEnvio} >= 0`,
    ),
    check(
      "reconciliacion_web_visto_coherente",
      sql`(${t.vistoEn} IS NULL) = (${t.vistoPor} IS NULL)`,
    ),
    index("reconciliacion_web_token").on(t.tokenId),
    index("reconciliacion_web_visto_por").on(t.vistoPor),
    index("reconciliacion_web_sin_ver")
      .on(t.fecha)
      .where(sql`${t.vistoEn} IS NULL`),
  ],
);
