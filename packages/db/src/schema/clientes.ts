import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  index,
  numeric,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { listaPrecio } from "./catalogo";
import { enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";
import { ROLES_USUARIO, usuario } from "./usuarios";

// docs/modelo-datos.md, secciones 5 (`politica_descuento`) y 6 (`cliente`); docs/modulos/pos.md,
// sección 14.

/**
 * Catálogo SUNAT 06: `0` sin documento, `1` DNI, `4` carné de extranjería, `6` RUC,
 * `7` pasaporte. Mismos valores que `TipoDocumentoIdentidad` en @aspire/core.
 */
export const TIPOS_DOCUMENTO_IDENTIDAD = ["0", "1", "4", "6", "7"] as const;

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
    ...tiempos(),
    /** Nulo solo en VARIOS (seed). */
    createdBy: uuid("created_by").references(() => usuario.id),
  },
  (t) => [
    unique("cliente_documento").on(t.tipoDocumento, t.numeroDocumento),
    check("cliente_tipo_documento_valido", enLista("tipo_documento", TIPOS_DOCUMENTO_IDENTIDAD)),
    // Mismo formato que validarCliente en @aspire/core (el dígito del RUC lo revisa core).
    check(
      "cliente_documento_formato",
      sql`(${t.tipoDocumento} = '0')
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
    index("cliente_lista_precio_idx").on(t.listaPrecioId),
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
