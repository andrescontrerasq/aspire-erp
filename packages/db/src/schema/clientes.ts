import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { listaPrecio } from "./catalogo";
import {
  enLista,
  erp,
  idPrimario,
  marcaTiempo,
  TIPOS_DOCUMENTO_IDENTIDAD,
  tiempos,
} from "./comunes";
import { local } from "./organizacion";
import { pedidoWeb } from "./pedido-web";
import { ROLES_USUARIO, usuario } from "./usuarios";

// docs/modelo-datos.md, secciones 5 (`politica_descuento`) y 6 (`cliente`); docs/modulos/pos.md,
// sección 14.

// Vive en comunes (ventas lo usa al cargar y este archivo importa pedido-web, que importa ventas).
export { TIPOS_DOCUMENTO_IDENTIDAD } from "./comunes";

/** Cómo llegó la ficha (docs/modulos/clientes.md, regla 6). Las anteriores a la 0032: `sin_dato`. */
export const CANALES_ORIGEN_CLIENTE = ["caja", "pedido", "erp", "web", "sin_dato"] as const;

/** Datos de contacto con historial (regla 22). */
export const CAMPOS_CONTACTO_HISTORIAL = ["telefono", "email", "direccion"] as const;

/** Desde dónde se hizo el cambio de contacto. */
export const ORIGENES_CONTACTO = ["erp", "web"] as const;

/** Número del cliente fijo VARIOS (tipo `0`). */
export const NUMERO_DOCUMENTO_VARIOS = "00000000";

/**
 * Cliente. Datos personales (Ley 29733): acceso restringido por rol y solo lo necesario.
 * No se borra: se desactiva. La fecha de nacimiento solo se guarda con su consentimiento.
 */
export const cliente = erp.table(
  "cliente",
  {
    id: idPrimario(),
    tipoDocumento: char("tipo_documento", { length: 1, enum: TIPOS_DOCUMENTO_IDENTIDAD }).notNull(),
    numeroDocumento: text("numero_documento").notNull(),
    /** Nombre o razón social. */
    nombre: text("nombre").notNull(),
    telefono: text("telefono"),
    email: text("email"),
    /** Obligatoria solo para facturas (lo valida core). */
    direccion: text("direccion"),
    ubigeo: char("ubigeo", { length: 6 }),
    /** Nulo = lista base. */
    listaPrecioId: uuid("lista_precio_id").references(() => listaPrecio.id),
    aceptaMarketing: boolean("acepta_marketing").notNull().default(false),
    consentimientoEn: marcaTiempo("consentimiento_en"),
    fechaNacimiento: date("fecha_nacimiento"),
    consienteFechaNacimiento: boolean("consiente_fecha_nacimiento").notNull().default(false),
    consentimientoFechaNacimientoEn: marcaTiempo("consentimiento_fecha_nacimiento_en"),
    activo: boolean("activo").notNull().default(true),
    /** Cómo llegó la ficha; no cambia (regla 6). */
    canalOrigen: text("canal_origen", { enum: CANALES_ORIGEN_CLIENTE })
      .notNull()
      .default("sin_dato"),
    /** El local donde se registró, si lo hubo. */
    localOrigenId: uuid("local_origen_id").references(() => local.id),
    /** La cuenta de la tienda web con que se creó la ficha (tienda.md 6; migración 0040). */
    clienteWebId: uuid("cliente_web_id"),
    /**
     * «Número a revisar» (crm.md, regla 26): el teléfono que alguien del CRM marcó como
     * equivocado. La ficha está «a revisar» mientras su teléfono siga siendo este; al cambiarlo,
     * deja de estarlo sin tocar esta columna (migración 0046).
     */
    telefonoEquivocado: text("telefono_equivocado"),
    /**
     * La ficha que la recibió al unir dos duplicadas (clientes.md, F15; migración 0050). Con
     * valor, la ficha está desactivada y no vuelve a usarse.
     */
    fusionadaEnId: uuid("fusionada_en_id").references((): AnyPgColumn => cliente.id),
    /**
     * Derecho de cancelación (clientes.md, sección 14; migración 0053): cuándo y quién borró sus
     * datos personales. Con valor, la ficha queda inactiva, sin contacto y con un documento
     * `ANON-…` que no identifica a nadie (CA-P3).
     */
    anonimizadaEn: marcaTiempo("anonimizada_en"),
    anonimizadaPor: uuid("anonimizada_por").references(() => usuario.id),
    /** Solo dígitos, mantenido por core: sirve para buscar y detectar duplicados. */
    telefonoNormalizado: text("telefono_normalizado"),
    /** Sin tildes y en minúsculas, mantenido por core: sirve para buscar por nombre. */
    nombreBusqueda: text("nombre_busqueda"),
    ...tiempos(),
    /** Nulo solo en VARIOS (seed). */
    createdBy: uuid("created_by").references(() => usuario.id),
    /** Quién hizo el último cambio. */
    actualizadoPor: uuid("actualizado_por").references(() => usuario.id),
  },
  (t) => [
    unique("cliente_documento").on(t.tipoDocumento, t.numeroDocumento),
    check("cliente_tipo_documento_valido", enLista("tipo_documento", TIPOS_DOCUMENTO_IDENTIDAD)),
    // Mismo formato que validarCliente en @aspire/core (el dígito del RUC lo revisa core).
    check(
      "cliente_documento_formato",
      sql`(${t.tipoDocumento} = '0')
        OR (${t.anonimizadaEn} IS NOT NULL AND ${t.numeroDocumento} ~ '^ANON-[0-9a-f-]{36}$')
        OR (${t.tipoDocumento} = '1' AND ${t.numeroDocumento} ~ '^[0-9]{8}$')
        OR (${t.tipoDocumento} = '6' AND ${t.numeroDocumento} ~ '^[0-9]{11}$')
        OR (${t.tipoDocumento} IN ('4', '7') AND btrim(${t.numeroDocumento}) <> '')`,
    ),
    check("cliente_nombre_no_vacio", sql`btrim(${t.nombre}) <> ''`),
    check("cliente_ubigeo_formato", sql`${t.ubigeo} IS NULL OR ${t.ubigeo} ~ '^[0-9]{6}$'`),
    check(
      "cliente_consentimiento_marketing",
      sql`NOT ${t.aceptaMarketing} OR ${t.consentimientoEn} IS NOT NULL`,
    ),
    // Si retira el consentimiento, la fecha se borra.
    check(
      "cliente_fecha_nacimiento_con_consentimiento",
      sql`${t.fechaNacimiento} IS NULL
        OR (${t.consienteFechaNacimiento} AND ${t.consentimientoFechaNacimientoEn} IS NOT NULL)`,
    ),
    check("cliente_canal_origen_valido", enLista("canal_origen", CANALES_ORIGEN_CLIENTE)),
    index("cliente_lista_precio_idx").on(t.listaPrecioId),
    index("cliente_telefono_normalizado_idx").on(t.telefonoNormalizado),
    index("cliente_nombre_busqueda_idx").on(t.nombreBusqueda),
    index("cliente_cliente_web_idx").on(t.clienteWebId),
    check(
      "cliente_fusionada_inactiva",
      sql`${t.fusionadaEnId} IS NULL OR (NOT ${t.activo} AND ${t.fusionadaEnId} <> ${t.id})`,
    ),
    index("cliente_fusionada_en_idx").on(t.fusionadaEnId),
    // C7: anonimizada ⇒ inactiva, sin contacto ni consentimientos y con el documento ANON-.
    check(
      "cliente_anonimizada",
      sql`${t.anonimizadaEn} IS NULL
        OR (NOT ${t.activo} AND ${t.anonimizadaPor} IS NOT NULL
          AND ${t.telefono} IS NULL AND ${t.email} IS NULL AND ${t.direccion} IS NULL
          AND ${t.fechaNacimiento} IS NULL AND NOT ${t.aceptaMarketing}
          AND ${t.numeroDocumento} = 'ANON-' || ${t.id}::text)`,
    ),
    index("cliente_anonimizada_por_idx").on(t.anonimizadaPor),
  ],
);

/** C2: por dónde llegó la solicitud de cancelación. */
export const CANALES_SOLICITUD_CANCELACION = ["tienda", "chat", "correo", "web"] as const;

/**
 * Solicitud de cancelación de datos del titular (clientes.md, sección 14, C2; migración 0053).
 * Constancia del pedido: solo se inserta, salvo marcarla atendida una vez. Sin copias del
 * documento: `verificacion` dice cómo se comprobó que es el titular.
 */
export const clienteSolicitudCancelacion = erp.table(
  "cliente_solicitud_cancelacion",
  {
    id: idPrimario(),
    /** Nula si quien pide no tiene ficha (14.8, C16; migración 0064). */
    clienteId: uuid("cliente_id").references(() => cliente.id),
    /** Con qué se busca a quien no tiene ficha. Se vacían al atender la solicitud (C16). */
    tipoDocumento: char("tipo_documento", { length: 1 }),
    numeroDocumento: text("numero_documento"),
    correo: text("correo"),
    casoNumero: text("caso_numero"),
    /** Cuántos pedidos y casos se vaciaron al atender una solicitud sin ficha. */
    filasVaciadas: integer("filas_vaciadas"),
    recibidaEl: date("recibida_el", { mode: "string" }).notNull(),
    canal: text("canal", { enum: CANALES_SOLICITUD_CANCELACION }).notNull(),
    verificacion: text("verificacion").notNull(),
    /** Último día para responder (plazo en días hábiles al registrarla, CA-P2). */
    venceEl: date("vence_el", { mode: "string" }).notNull(),
    registradaPor: uuid("registrada_por")
      .notNull()
      .references(() => usuario.id),
    atendidaEn: marcaTiempo("atendida_en"),
    atendidaPor: uuid("atendida_por").references(() => usuario.id),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("cliente_solicitud_cancelacion_canal", enLista("canal", CANALES_SOLICITUD_CANCELACION)),
    check(
      "cliente_solicitud_cancelacion_verificacion",
      sql`length(btrim(${t.verificacion})) BETWEEN 5 AND 300`,
    ),
    check("cliente_solicitud_cancelacion_vence", sql`${t.venceEl} >= ${t.recibidaEl}`),
    check(
      "cliente_solicitud_cancelacion_atendida",
      sql`(${t.atendidaEn} IS NULL) = (${t.atendidaPor} IS NULL)`,
    ),
    // C16: con ficha no se guarda nada más; sin ficha, al menos un dato mientras está pendiente y
    // ninguno después de atenderla.
    check(
      "cliente_solicitud_cancelacion_sin_ficha",
      sql`(${t.tipoDocumento} IS NULL) = (${t.numeroDocumento} IS NULL)
        AND CASE WHEN ${t.clienteId} IS NOT NULL OR ${t.atendidaEn} IS NOT NULL
          THEN num_nonnulls(${t.numeroDocumento}, ${t.correo}, ${t.casoNumero}) = 0
          ELSE num_nonnulls(${t.numeroDocumento}, ${t.correo}, ${t.casoNumero}) > 0 END
        AND (${t.filasVaciadas} IS NOT NULL) = (${t.clienteId} IS NULL AND ${t.atendidaEn} IS NOT NULL)
        AND (${t.filasVaciadas} IS NULL OR ${t.filasVaciadas} >= 0)`,
    ),
    index("cliente_solicitud_cancelacion_cliente_idx").on(t.clienteId),
    index("cliente_solicitud_cancelacion_pendientes")
      .on(t.venceEl)
      .where(sql`${t.atendidaEn} IS NULL`),
    index("cliente_solicitud_cancelacion_registrada_por_idx").on(t.registradaPor),
    index("cliente_solicitud_cancelacion_atendida_por_idx").on(t.atendidaPor),
  ],
);

/**
 * Cada fusión de dos fichas duplicadas (clientes.md, sección 13, F20; migración 0050): quién,
 * cuándo, por qué y la lista exacta de filas movidas por tabla, para poder revertirla con una tarea
 * revisada (F18). Solo se inserta. Sin datos personales: `movidos` guarda ids.
 */
export const clienteFusion = erp.table(
  "cliente_fusion",
  {
    id: idPrimario(),
    origenId: uuid("origen_id")
      .notNull()
      .references(() => cliente.id),
    destinoId: uuid("destino_id")
      .notNull()
      .references(() => cliente.id),
    motivo: text("motivo").notNull(),
    /** `{ tabla: [ids] }` de lo que pasó de la ficha absorbida a la que queda. */
    movidos: jsonb("movidos").notNull(),
    fusionadoPor: uuid("fusionado_por")
      .notNull()
      .references(() => usuario.id),
    fusionadoEn: marcaTiempo("fusionado_en").notNull().defaultNow(),
  },
  (t) => [
    check("cliente_fusion_distintas", sql`${t.origenId} <> ${t.destinoId}`),
    check("cliente_fusion_motivo", sql`length(btrim(${t.motivo})) BETWEEN 5 AND 300`),
    uniqueIndex("cliente_fusion_origen").on(t.origenId),
    index("cliente_fusion_destino_idx").on(t.destinoId),
    index("cliente_fusion_fusionado_por_idx").on(t.fusionadoPor),
  ],
);

/**
 * Historial de cambios de teléfono, correo y dirección (regla 22): solo se inserta (un trigger
 * rechaza UPDATE y DELETE). Los valores son datos personales (Ley 29733): solo los lee quien
 * tiene `clientes.ver_contacto`; el rol de la API de la tienda no tiene acceso.
 */
export const clienteContactoHistorial = erp.table(
  "cliente_contacto_historial",
  {
    id: idPrimario(),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => cliente.id),
    campo: text("campo", { enum: CAMPOS_CONTACTO_HISTORIAL }).notNull(),
    valorAnterior: text("valor_anterior"),
    valorNuevo: text("valor_nuevo"),
    origen: text("origen", { enum: ORIGENES_CONTACTO }).notNull(),
    /** Nulo si lo cambió la propia cliente desde la web. */
    cambiadoPor: uuid("cambiado_por").references(() => usuario.id),
    /** El pedido web con que cambió (origen `web`; migración 0040). */
    pedidoWebId: uuid("pedido_web_id").references((): AnyPgColumn => pedidoWeb.id),
    cambiadoEn: marcaTiempo("cambiado_en").notNull().defaultNow(),
  },
  (t) => [
    check("cliente_contacto_campo_valido", enLista("campo", CAMPOS_CONTACTO_HISTORIAL)),
    check("cliente_contacto_origen_valido", enLista("origen", ORIGENES_CONTACTO)),
    check("cliente_contacto_web_sin_usuario", sql`${t.origen} = 'erp' OR ${t.cambiadoPor} IS NULL`),
    index("cliente_contacto_historial_cliente_idx").on(t.clienteId, t.cambiadoEn),
    index("cliente_contacto_historial_pedido_web_idx").on(t.pedidoWebId),
    check(
      "cliente_contacto_pedido_web_solo_web",
      sql`${t.pedidoWebId} IS NULL OR ${t.origen} = 'web'`,
    ),
  ],
);

/**
 * Tope de descuento manual por rol, en porcentaje del bruto de la línea. El admin no tiene
 * fila: no tiene tope (docs/modulos/pos.md, sección 5).
 */
export const politicaDescuento = erp.table(
  "politica_descuento",
  {
    id: idPrimario(),
    rol: text("rol", { enum: ROLES_USUARIO }).notNull().unique(),
    porcentajeMaximo: numeric("porcentaje_maximo", { precision: 5, scale: 2 }).notNull(),
    ...tiempos(),
    /** Nulo en los topes del seed. */
    createdBy: uuid("created_by").references(() => usuario.id),
  },
  (t) => [
    check("politica_descuento_rol_valido", sql`${t.rol} IN ('vendedora', 'encargada')`),
    check(
      "politica_descuento_porcentaje",
      sql`${t.porcentajeMaximo} >= 0 AND ${t.porcentajeMaximo} <= 100`,
    ),
  ],
);

/**
 * Vínculo verificado entre una cuenta de la tienda web y la ficha («Mis compras»,
 * docs/modulos/mis-compras.md, regla 6; migración 0044). Una fila viva por ficha y por cuenta:
 * si otra cuenta verifica la misma ficha, la fila anterior se cierra (`desvinculado_en`) y se
 * crea otra. Las filas cerradas quedan para la auditoría. La API la escribe solo por las
 * funciones de la 0044.
 */
export const clienteVinculoWeb = erp.table(
  "cliente_vinculo_web",
  {
    id: idPrimario(),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => cliente.id),
    /** La cuenta de la tienda web (su id; el ERP no guarda más de ella). */
    clienteWebId: uuid("cliente_web_id").notNull(),
    vinculadoEn: marcaTiempo("vinculado_en").notNull().defaultNow(),
    desvinculadoEn: marcaTiempo("desvinculado_en"),
  },
  (t) => [
    uniqueIndex("cliente_vinculo_web_cliente_vivo")
      .on(t.clienteId)
      .where(sql`${t.desvinculadoEn} IS NULL`),
    uniqueIndex("cliente_vinculo_web_cuenta_viva")
      .on(t.clienteWebId)
      .where(sql`${t.desvinculadoEn} IS NULL`),
    index("cliente_vinculo_web_cliente_idx").on(t.clienteId),
    check(
      "cliente_vinculo_web_fechas",
      sql`${t.desvinculadoEn} IS NULL OR ${t.desvinculadoEn} >= ${t.vinculadoEn}`,
    ),
  ],
);

/**
 * Código de 6 dígitos que se manda al correo verificable para vincular la cuenta web (reglas 2
 * y 3). Solo se guarda su hash (HMAC con la clave del ERP). Solo se inserta y se marca usado o
 * vencido (un código nuevo vence al anterior de la cuenta). Lo escriben las funciones de la 0044.
 */
export const clienteCodigoWeb = erp.table(
  "cliente_codigo_web",
  {
    id: idPrimario(),
    clienteId: uuid("cliente_id")
      .notNull()
      .references(() => cliente.id),
    clienteWebId: uuid("cliente_web_id").notNull(),
    codigoHash: text("codigo_hash").notNull(),
    /** Lo que se mostró a la clienta (`a**@x.pe`); nunca el correo completo. */
    correoEnmascarado: text("correo_enmascarado").notNull(),
    venceEn: marcaTiempo("vence_en").notNull(),
    intentos: integer("intentos").notNull().default(0),
    usadoEn: marcaTiempo("usado_en"),
    createdAt: marcaTiempo("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("cliente_codigo_web_intentos", sql`${t.intentos} >= 0`),
    check("cliente_codigo_web_vence_despues", sql`${t.venceEn} >= ${t.createdAt}`),
    index("cliente_codigo_web_cuenta_idx").on(t.clienteWebId, t.createdAt),
    index("cliente_codigo_web_cliente_idx").on(t.clienteId, t.createdAt),
  ],
);
