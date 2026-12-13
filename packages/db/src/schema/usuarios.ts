import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { enLista, erp, idPrimario, marcaTiempo, tiempos } from "./comunes";

// Tablas de Better Auth (usuario, sesión, cuenta, verificación). Las propiedades en TypeScript
// usan los nombres que espera Better Auth (name, email, userId…); las columnas en la base van
// en español. Los id los genera PostgreSQL (uuidv7): Better Auth se configura sin generar id.

export const ROLES_USUARIO = [
  "admin",
  "operaciones",
  "encargada",
  "vendedora",
  "contador",
  "compras",
  "gerente",
  "ventas_online",
] as const;
export const CONTEXTOS_SESION = ["erp", "pos"] as const;

export const usuario = erp.table(
  "usuario",
  {
    id: idPrimario(),
    // Campos de Better Auth
    name: text("nombre").notNull(),
    /** Obligatorio para Better Auth. Quien no tiene correo recibe uno interno que no se usa. */
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verificado").notNull().default(false),
    image: text("imagen"),
    /** Plugin username de Better Auth: siempre en minúsculas. */
    username: text("usuario").notNull().unique(),
    displayUsername: text("usuario_visible"),
    // Campos propios (docs/modulos/acceso.md)
    rol: text("rol", { enum: ROLES_USUARIO }).notNull(),
    activo: boolean("activo").notNull().default(true),
    /** Último día (calendario de Lima) en que puede entrar. Nulo = sin fin. */
    vigenteHasta: date("vigente_hasta", { mode: "string" }),
    debeCambiarClave: boolean("debe_cambiar_clave").notNull().default(true),
    intentosFallidos: integer("intentos_fallidos").notNull().default(0),
    bloqueadoHasta: marcaTiempo("bloqueado_hasta"),
    /** Hash del PIN de aprobación (encargada y admin). Nunca el PIN en texto. */
    pinAprobacionHash: text("pin_aprobacion_hash"),
    pinIntentosFallidos: integer("pin_intentos_fallidos").notNull().default(0),
    pinBloqueadoHasta: marcaTiempo("pin_bloqueado_hasta"),
    /** Plugin twoFactor de Better Auth: el usuario confirmó su app autenticadora (acceso.md, 13). */
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    ...tiempos(),
    createdBy: uuid("created_by").references((): AnyPgColumn => usuario.id),
  },
  (t) => [
    check("usuario_rol_valido", enLista("rol", ROLES_USUARIO)),
    check("usuario_formato_usuario", sql`${t.username} ~ '^[a-z0-9._]{3,30}$'`),
    check(
      "usuario_intentos_no_negativos",
      sql`${t.intentosFallidos} >= 0 AND ${t.pinIntentosFallidos} >= 0`,
    ),
    check(
      "usuario_pin_solo_aprobadores",
      sql`${t.pinAprobacionHash} IS NULL OR ${t.rol} IN ('admin', 'encargada')`,
    ),
  ],
);

export const sesion = erp.table(
  "sesion",
  {
    id: idPrimario(),
    expiresAt: marcaTiempo("expira_en").notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip"),
    userAgent: text("agente"),
    userId: uuid("usuario_id")
      .notNull()
      .references(() => usuario.id, { onDelete: "cascade" }),
    /** `erp` (oficina, 2 h sin uso) o `pos` (caja, 15 min sin uso). */
    contexto: text("contexto", { enum: CONTEXTOS_SESION }).notNull().default("erp"),
    ultimaActividadEn: marcaTiempo("ultima_actividad_en").notNull().defaultNow(),
    ...tiempos(),
  },
  (t) => [
    index("sesion_usuario_idx").on(t.userId),
    check("sesion_contexto_valido", enLista("contexto", CONTEXTOS_SESION)),
  ],
);

export const cuenta = erp.table(
  "cuenta",
  {
    id: idPrimario(),
    accountId: text("cuenta_id").notNull(),
    providerId: text("proveedor_id").notNull(),
    userId: uuid("usuario_id")
      .notNull()
      .references(() => usuario.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: marcaTiempo("access_token_expira_en"),
    refreshTokenExpiresAt: marcaTiempo("refresh_token_expira_en"),
    scope: text("scope"),
    /** Hash de la contraseña (lo calcula Better Auth). */
    password: text("clave_hash"),
    ...tiempos(),
  },
  (t) => [index("cuenta_usuario_idx").on(t.userId)],
);

export const verificacion = erp.table(
  "verificacion",
  {
    id: idPrimario(),
    identifier: text("identificador").notNull(),
    value: text("valor").notNull(),
    expiresAt: marcaTiempo("expira_en").notNull(),
    ...tiempos(),
  },
  (t) => [index("verificacion_identificador_idx").on(t.identifier)],
);

/**
 * Doble factor con app autenticadora (plugin twoFactor de Better Auth; acceso.md, sección 13).
 * Los nombres de la tabla y sus columnas son los del plugin (spec 13.3). `secret` y
 * `backup_codes` van cifrados con `BETTER_AUTH_SECRET`: nunca se leen fuera de Better Auth,
 * nunca se registran ni se auditan. Una fila por usuario; `verified` es falso mientras la
 * configuración está a medias.
 */
export const dosFactores = erp.table(
  "two_factor",
  {
    id: idPrimario(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => usuario.id),
    verified: boolean("verified").notNull().default(true),
    /** Contador y bloqueo propios del plugin (defensa adicional; el que manda es el del usuario). */
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: marcaTiempo("locked_until"),
  },
  (t) => [uniqueIndex("two_factor_user_id_idx").on(t.userId)],
);
