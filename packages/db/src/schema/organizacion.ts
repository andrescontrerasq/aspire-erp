import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  integer,
  numeric,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { dinero, enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { usuario } from "./usuarios";

// docs/modelo-datos.md, sección 4.

export const TIPOS_LOCAL = ["tienda", "almacen", "virtual"] as const;
/** `personalizacion`: uno por tienda, con las prendas apartadas o en el taller (personalizacion.md §5). */
export const TIPOS_ALMACEN = ["normal", "transito", "personalizacion", "garantia"] as const;
export const TIPOS_DOCUMENTO_SERIE = ["01", "03", "07", "09"] as const;
/** Qué vende un local virtual: los pedidos por chat o la tienda web (pago-web.md, P9). */
export const CANALES_VIRTUALES = ["chat", "web"] as const;

const creadoPor = () => uuid("created_by").references(() => usuario.id);

/** Datos fiscales de la empresa. Una sola fila. */
export const empresa = erp.table(
  "empresa",
  {
    id: idPrimario(),
    /** Siempre `true` y único: impide una segunda fila. */
    unica: boolean("unica").notNull().default(true).unique(),
    ruc: char("ruc", { length: 11 }).notNull(),
    razonSocial: text("razon_social").notNull(),
    nombreComercial: text("nombre_comercial"),
    direccionFiscal: text("direccion_fiscal").notNull(),
    ubigeo: char("ubigeo", { length: 6 }).notNull(),
    /** Tamaño del rollo de etiquetas (docs/modulos/catalogo.md, sección 8). */
    etiquetaAnchoMm: integer("etiqueta_ancho_mm").notNull().default(50),
    etiquetaAltoMm: integer("etiqueta_alto_mm").notNull().default(25),
    /** Rollos de varias columnas (decisión 12): etiquetas por fila, margen y separación. */
    etiquetaColumnas: integer("etiqueta_columnas").notNull().default(1),
    etiquetaMargenMm: numeric("etiqueta_margen_mm", { precision: 3, scale: 1, mode: "number" })
      .notNull()
      .default(0),
    etiquetaSeparacionMm: numeric("etiqueta_separacion_mm", {
      precision: 3,
      scale: 1,
      mode: "number",
    })
      .notNull()
      .default(0),
    /** Unidades por SKU que cada tienda se guarda y la web no ofrece (tienda.md, sección 4.6). */
    unidadesGuardadasWeb: integer("unidades_guardadas_web").notNull().default(1),
    /** Cuentas de la empresa para el pago por chat (pedidos-mensaje.md, sección 6). */
    yapeNumero: text("yape_numero"),
    plinNumero: text("plin_numero"),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("empresa_una_fila", sql`${t.unica}`),
    check(
      "empresa_etiqueta_tamano",
      sql`${t.etiquetaAnchoMm} BETWEEN 20 AND 110 AND ${t.etiquetaAltoMm} BETWEEN 10 AND 150`,
    ),
    check(
      "empresa_etiqueta_rollo",
      sql`${t.etiquetaColumnas} BETWEEN 1 AND 4
        AND ${t.etiquetaMargenMm} BETWEEN 0 AND 20
        AND ${t.etiquetaSeparacionMm} BETWEEN 0 AND 20
        AND 2 * ${t.etiquetaMargenMm} + ${t.etiquetaColumnas} * ${t.etiquetaAnchoMm}
          + (${t.etiquetaColumnas} - 1) * ${t.etiquetaSeparacionMm} <= 118`,
    ),
    check("empresa_ruc_formato", sql`${t.ruc} ~ '^(10|15|16|17|20)[0-9]{9}$'`),
    check("empresa_ubigeo_formato", sql`${t.ubigeo} ~ '^[0-9]{6}$'`),
    check("empresa_unidades_guardadas_web_valida", sql`${t.unidadesGuardadasWeb} >= 0`),
    check(
      "empresa_cuentas_pago_formato",
      sql`(${t.yapeNumero} IS NULL OR ${t.yapeNumero} ~ '^9[0-9]{8}$')
        AND (${t.plinNumero} IS NULL OR ${t.plinNumero} ~ '^9[0-9]{8}$')`,
    ),
  ],
);

/** Lugar físico; para SUNAT es un establecimiento. */
export const local = erp.table(
  "local",
  {
    id: idPrimario(),
    codigo: text("codigo").notNull().unique(),
    nombre: text("nombre").notNull(),
    tipo: text("tipo", { enum: TIPOS_LOCAL }).notNull(),
    direccion: text("direccion").notNull(),
    ubigeo: char("ubigeo", { length: 6 }).notNull(),
    /** Código de anexo SUNAT; `0000` es el domicilio fiscal. */
    codigoEstablecimientoSunat: char("codigo_establecimiento_sunat", { length: 4 }).notNull(),
    /** Solo en un local virtual: `chat` o `web` (migración 0040). Uno activo por canal. */
    canalVirtual: text("canal_virtual", { enum: CANALES_VIRTUALES }),
    /** Solo en una tienda: texto libre para la web y los correos de recojo (migración 0060). */
    horarioAtencion: text("horario_atencion"),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    unique("local_establecimiento_unico").on(t.codigoEstablecimientoSunat),
    check("local_tipo_valido", enLista("tipo", TIPOS_LOCAL)),
    check(
      "local_canal_virtual_segun_tipo",
      sql`(${t.tipo} = 'virtual') = (${t.canalVirtual} IS NOT NULL)
        AND (${t.canalVirtual} IS NULL OR ${enLista("canal_virtual", CANALES_VIRTUALES)})`,
    ),
    uniqueIndex("local_un_virtual_activo_por_canal")
      .on(t.canalVirtual)
      .where(sql`${t.activo} AND ${t.canalVirtual} IS NOT NULL`),
    check(
      "local_horario_solo_tienda",
      sql`${t.horarioAtencion} IS NULL
        OR (${t.tipo} = 'tienda' AND length(${t.horarioAtencion}) BETWEEN 1 AND 200)`,
    ),
    check("local_ubigeo_formato", sql`${t.ubigeo} ~ '^[0-9]{6}$'`),
    check("local_establecimiento_formato", sql`${t.codigoEstablecimientoSunat} ~ '^[0-9]{4}$'`),
  ],
);

/** Donde vive el stock. El almacén de tránsito no tiene local. */
export const almacen = erp.table(
  "almacen",
  {
    id: idPrimario(),
    localId: uuid("local_id").references(() => local.id),
    nombre: text("nombre").notNull(),
    tipo: text("tipo", { enum: TIPOS_ALMACEN }).notNull().default("normal"),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    check("almacen_tipo_valido", enLista("tipo", TIPOS_ALMACEN)),
    // Solo el de tránsito va sin local, y todo almacén normal pertenece a un local.
    check("almacen_local_segun_tipo", sql`(${t.tipo} = 'transito') = (${t.localId} IS NULL)`),
    uniqueIndex("almacen_un_solo_transito")
      .on(t.tipo)
      .where(sql`${t.tipo} = 'transito'`),
    uniqueIndex("almacen_una_personalizacion_por_local")
      .on(t.localId)
      .where(sql`${t.tipo} = 'personalizacion'`),
    // Garantías (migración 0058): uno por local, donde espera la unidad fallada.
    uniqueIndex("almacen_una_garantia_por_local")
      .on(t.localId)
      .where(sql`${t.tipo} = 'garantia'`),
    unique("almacen_nombre_por_local").on(t.localId, t.nombre),
  ],
);

/** Qué locales opera cada encargada o vendedora. */
export const usuarioLocal = erp.table(
  "usuario_local",
  {
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuario.id),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
    createdBy: creadoPor(),
  },
  (t) => [
    primaryKey({ columns: [t.usuarioId, t.localId] }),
    index("usuario_local_local_idx").on(t.localId),
  ],
);

/** Punto de venta de un local. */
export const caja = erp.table(
  "caja",
  {
    id: idPrimario(),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    nombre: text("nombre").notNull(),
    /** Fondo que se deja en la caja al cerrar y se cuenta al abrir (docs/modulos/pos.md, 4). */
    fondoFijo: dinero("fondo_fijo").notNull().default("100.00"),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    unique("caja_nombre_por_local").on(t.localId, t.nombre),
    check("caja_fondo_fijo_no_negativo", sql`${t.fondoFijo} >= 0`),
  ],
);

/**
 * Laptop o mini PC vinculada a una caja (docs/modulos/pos.md, sección 3). El navegador guarda
 * el token en una cookie `HttpOnly`; aquí solo su hash. Desvincular no borra la fila.
 */
export const equipoCaja = erp.table(
  "equipo_caja",
  {
    id: idPrimario(),
    cajaId: uuid("caja_id")
      .notNull()
      .references(() => caja.id),
    /** Por ejemplo, «Laptop mostrador». */
    nombre: text("nombre").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    vinculadoPor: uuid("vinculado_por")
      .notNull()
      .references(() => usuario.id),
    vinculadoEn: marcaTiempo("vinculado_en").notNull().defaultNow(),
    desvinculadoPor: uuid("desvinculado_por").references(() => usuario.id),
    desvinculadoEn: marcaTiempo("desvinculado_en"),
  },
  (t) => [
    check("equipo_caja_nombre_no_vacio", sql`btrim(${t.nombre}) <> ''`),
    check(
      "equipo_caja_desvinculado_completo",
      sql`(${t.desvinculadoEn} IS NULL) = (${t.desvinculadoPor} IS NULL)`,
    ),
    index("equipo_caja_caja").on(t.cajaId),
  ],
);

/**
 * Intentos del PIN de aprobación por aprobador y por caja (docs/modulos/pos.md, sección 7,
 * «Bloqueo del PIN por caja»; ADR 0003; aprobado el 2026-12-13). 5 errados seguidos bloquean el PIN
 * de esa persona 15 minutos solo en esa caja. `caja_id` nulo = PIN pedido fuera de una caja
 * («Quitar 2FA»). Guarda también el último bloqueo para el aviso del encabezado, hasta que alguien
 * lo marca como visto.
 */
export const pinIntento = erp.table(
  "pin_intento",
  {
    id: idPrimario(),
    aprobadorId: uuid("aprobador_id")
      .notNull()
      .references(() => usuario.id),
    cajaId: uuid("caja_id").references(() => caja.id),
    intentosFallidos: integer("intentos_fallidos").notNull().default(0),
    bloqueadoHasta: marcaTiempo("bloqueado_hasta"),
    /** Último bloqueo, para el aviso: cuándo, quién pedía el PIN y en qué tienda. */
    bloqueadoEn: marcaTiempo("bloqueado_en"),
    bloqueoSolicitadoPor: uuid("bloqueo_solicitado_por").references(() => usuario.id),
    /** Tienda de la caja; nulo fuera de caja (el aviso lo ve solo el admin). */
    localId: uuid("local_id").references(() => local.id),
    avisoVistoEn: marcaTiempo("aviso_visto_en"),
    avisoVistoPor: uuid("aviso_visto_por").references(() => usuario.id),
    ...tiempos(),
  },
  (t) => [
    unique("pin_intento_aprobador_caja").on(t.aprobadorId, t.cajaId).nullsNotDistinct(),
    check("pin_intento_intentos_no_negativos", sql`${t.intentosFallidos} >= 0`),
    check(
      "pin_intento_bloqueo_completo",
      sql`(${t.bloqueadoEn} IS NULL) = (${t.bloqueoSolicitadoPor} IS NULL)`,
    ),
    check(
      "pin_intento_aviso_visto_completo",
      sql`(${t.avisoVistoEn} IS NULL) = (${t.avisoVistoPor} IS NULL)`,
    ),
    index("pin_intento_caja").on(t.cajaId),
    // El aviso del encabezado se lee en cada página: solo los bloqueos que nadie marcó como vistos.
    index("pin_intento_aviso_sin_ver")
      .on(t.bloqueadoEn)
      .where(sql`${t.bloqueadoEn} IS NOT NULL AND ${t.avisoVistoEn} IS NULL`),
  ],
);

/** Series y correlativos SUNAT. `ultimo_correlativo` solo lo mueve la emisión. */
export const serie = erp.table(
  "serie",
  {
    id: idPrimario(),
    localId: uuid("local_id")
      .notNull()
      .references(() => local.id),
    /** Nulo cuando la serie es del local (por ejemplo, guías). */
    cajaId: uuid("caja_id").references(() => caja.id),
    tipoDocumento: char("tipo_documento", { length: 2, enum: TIPOS_DOCUMENTO_SERIE }).notNull(),
    serie: char("serie", { length: 4 }).notNull(),
    ultimoCorrelativo: integer("ultimo_correlativo").notNull().default(0),
    activo: boolean("activo").notNull().default(true),
    ...tiempos(),
    createdBy: creadoPor(),
  },
  (t) => [
    unique("serie_unica_por_tipo").on(t.tipoDocumento, t.serie),
    check("serie_tipo_valido", enLista("tipo_documento", TIPOS_DOCUMENTO_SERIE)),
    // Mismo formato que FORMATO_SERIE en @aspire/core.
    check(
      "serie_formato_por_tipo",
      sql`(${t.tipoDocumento} = '01' AND ${t.serie} ~ '^F[A-Z0-9]{3}$')
        OR (${t.tipoDocumento} = '03' AND ${t.serie} ~ '^B[A-Z0-9]{3}$')
        OR (${t.tipoDocumento} = '07' AND ${t.serie} ~ '^[FB][A-Z0-9]{3}$')
        OR (${t.tipoDocumento} = '09' AND ${t.serie} ~ '^T[A-Z0-9]{3}$')`,
    ),
    check("serie_correlativo_rango", sql`${t.ultimoCorrelativo} BETWEEN 0 AND 99999999`),
    index("serie_local_idx").on(t.localId),
    index("serie_caja_idx").on(t.cajaId),
  ],
);
