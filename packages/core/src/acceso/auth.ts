import { obtenerDb } from "@aspire/db";
import { cuenta, sesion, usuario, verificacion } from "@aspire/db/schema";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { username } from "better-auth/plugins/username";
import { esquemaUsuario, LIMITES_ACCESO } from "./politicas";

export interface OpcionesAuth {
  secret: string;
  baseURL: string;
  produccion: boolean;
  /** Plugins de la app (por ejemplo `nextCookies()`, que debe ir al final). */
  plugins?: BetterAuthPlugin[];
}

/**
 * Configuración de Better Auth (docs/modulos/acceso.md, sección 3).
 * - No hay registro público: los usuarios los crea el admin.
 * - La app no publica las rutas HTTP de Better Auth; llama a `auth.api` desde el servidor,
 *   así el bloqueo por intentos y la auditoría no se pueden saltar.
 * - La sesión dura como máximo 12 h y no se renueva sola; la inactividad (15 min en caja,
 *   2 h en oficina) la controla `revisarSesion`.
 */
export function crearAuth({ secret, baseURL, produccion, plugins = [] }: OpcionesAuth) {
  const duracionSegundos = LIMITES_ACCESO.duracionMaximaMs / 1000;
  return betterAuth({
    secret,
    baseURL,
    telemetry: { enabled: false },
    database: drizzleAdapter(obtenerDb(), {
      provider: "pg",
      schema: { user: usuario, session: sesion, account: cuenta, verification: verificacion },
    }),
    user: {
      // Campos propios que Better Auth debe conocer. Nunca vienen del cliente (input: false):
      // los usuarios los crea `core` (crearUsuario), no el registro de Better Auth.
      additionalFields: {
        rol: { type: "string", required: true, input: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: duracionSegundos,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
    },
    advanced: {
      cookiePrefix: "aspire",
      useSecureCookies: produccion,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure: produccion },
      // Los id los genera PostgreSQL (uuidv7).
      database: { generateId: false },
    },
    plugins: [
      username({
        minUsernameLength: 3,
        maxUsernameLength: 30,
        usernameValidator: (valor) => esquemaUsuario.safeParse(valor).success,
      }),
      ...plugins,
    ],
  });
}

export type Auth = ReturnType<typeof crearAuth>;
