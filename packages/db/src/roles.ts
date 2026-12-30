import { z } from "zod";
import { ENTORNO_PRODUCCION } from "./entorno-base";

/** Roles de base de datos (ADR 0017). Los nombres son constantes: se usan dentro de SQL. */
export const ROL_MIGRADOR = "aspire_migrator";
export const ROL_APP = "aspire_app";
export const ROL_ANALYTICS = "aspire_analytics";
/** La API de la tienda: solo lectura y sin costos, márgenes ni datos de clientes (ADR 0017). */
export const ROL_API = "aspire_api";
/** El respaldo diario del servidor: lee toda la base y no escribe nada (ADR 0017). */
export const ROL_RESPALDO = "aspire_respaldo";

const clave = z.string().min(16, "mínimo 16 caracteres");

const esquemaEnv = z.object({
  ADMIN_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DB_MIGRATOR_PASSWORD: clave,
  DB_APP_PASSWORD: clave,
  DB_ANALYTICS_PASSWORD: clave,
  DB_API_PASSWORD: clave,
  // Solo en producción: sin ella (o vacía) no se crea el rol de respaldo.
  DB_RESPALDO_PASSWORD: z.preprocess((v) => (v === "" ? undefined : v), clave.optional()),
  // «production» marca la base (ADR 0023). En el servidor lo pone el Compose; en desarrollo, vacío.
  ENTORNO_BASE: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.enum([ENTORNO_PRODUCCION, "development"]).optional(),
  ),
});

export type ConfigRoles = {
  /** URL de un administrador (superusuario) de la base que se prepara. */
  urlAdmin: string;
  claves: { migrador: string; app: string; analytics: string; api: string; respaldo?: string };
  /** Si la base queda marcada como de producción. La marca se pone, nunca se quita sola. */
  marcarProduccion: boolean;
};

/** Lee y valida lo que necesita `pnpm db:roles`. Los mensajes nunca incluyen los valores. */
export function leerConfigRoles(env: NodeJS.ProcessEnv = process.env): ConfigRoles {
  const resultado = esquemaEnv.safeParse(env);
  if (!resultado.success) {
    const variables = [...new Set(resultado.error.issues.map((i) => String(i.path[0])))];
    throw new Error(
      `Faltan o son inválidas estas variables del .env: ${variables.join(", ")}. Mira .env.example.`,
    );
  }
  const datos = resultado.data;
  const claves = [
    datos.DB_MIGRATOR_PASSWORD,
    datos.DB_APP_PASSWORD,
    datos.DB_ANALYTICS_PASSWORD,
    datos.DB_API_PASSWORD,
    ...(datos.DB_RESPALDO_PASSWORD ? [datos.DB_RESPALDO_PASSWORD] : []),
  ];
  if (new Set(claves).size !== claves.length) {
    throw new Error("Cada rol necesita su propia contraseña: no repitas valores.");
  }
  return {
    urlAdmin: datos.ADMIN_DATABASE_URL,
    marcarProduccion: datos.ENTORNO_BASE === ENTORNO_PRODUCCION,
    claves: {
      migrador: datos.DB_MIGRATOR_PASSWORD,
      app: datos.DB_APP_PASSWORD,
      analytics: datos.DB_ANALYTICS_PASSWORD,
      api: datos.DB_API_PASSWORD,
      ...(datos.DB_RESPALDO_PASSWORD ? { respaldo: datos.DB_RESPALDO_PASSWORD } : {}),
    },
  };
}

/** Esquemas del ERP cuya propiedad pasa al migrador. `drizzle` guarda el historial de migraciones. */
export const ESQUEMAS_DEL_MIGRADOR = ["erp", "auditoria", "drizzle"] as const;
