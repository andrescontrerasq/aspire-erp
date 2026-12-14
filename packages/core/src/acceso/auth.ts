import { obtenerDb } from "@aspire/db";
import { cuenta, dosFactores, sesion, usuario, verificacion } from "@aspire/db/schema";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthEndpoint } from "better-auth/api";
import { twoFactor } from "better-auth/plugins/two-factor";
import { username } from "better-auth/plugins/username";
import { DOS_FACTORES } from "./dos-factores";
import { esquemaUsuario, LIMITES_ACCESO } from "./politicas";

/**
 * Quién está a mitad de un ingreso con doble factor (acceso.md, 13.2.6). El plugin twoFactor deja,
 * tras la contraseña correcta, una cookie firmada `two_factor` con un identificador cuyo valor en
 * `verificacion` es el id del usuario. Este endpoint lo lee con las mismas funciones de Better Auth
 * (firma y vencimiento incluidos) para que `core` sume el código fallido al bloqueo de ese usuario.
 * Solo servidor: sin ruta HTTP (ADR 0001).
 */
const retoDosFactores = () =>
  ({
    id: "aspire-reto-dos-factores",
    endpoints: {
      usuarioDelRetoDosFactores: createAuthEndpoint.serverOnly(
        { method: "POST" },
        async (ctx): Promise<{ usuarioId: string | null }> => {
          const cookie = ctx.context.createAuthCookie("two_factor");
          const identificador = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
          if (!identificador) return { usuarioId: null };
          const reto = await ctx.context.internalAdapter.findVerificationValue(identificador);
          if (!reto || reto.expiresAt.getTime() <= Date.now()) return { usuarioId: null };
          return { usuarioId: reto.value };
        },
      ),
    },
  }) satisfies BetterAuthPlugin;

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
 * - Doble factor (acceso.md, sección 13): plugin twoFactor con app autenticadora (TOTP de 6
 *   dígitos cada 30 s) y 10 códigos de respaldo cifrados. Sin «recordar este equipo»: nadie pasa
 *   `trustDevice`, así que el código se pide en cada ingreso. Sin OTP por correo ni SMS.
 */
export function crearAuth({ secret, baseURL, produccion, plugins = [] }: OpcionesAuth) {
  const duracionSegundos = LIMITES_ACCESO.duracionMaximaMs / 1000;
  return betterAuth({
    secret,
    baseURL,
    telemetry: { enabled: false },
    database: drizzleAdapter(obtenerDb(), {
      provider: "pg",
      schema: {
        user: usuario,
        session: sesion,
        account: cuenta,
        verification: verificacion,
        twoFactor: dosFactores,
      },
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
      twoFactor({
        issuer: DOS_FACTORES.emisor,
        totpOptions: { digits: DOS_FACTORES.digitos, period: DOS_FACTORES.periodoSegundos },
        backupCodeOptions: {
          amount: DOS_FACTORES.codigosRespaldo,
          length: 10,
          storeBackupCodes: "encrypted",
        },
        // El reto vence a los 10 minutos: hay que volver a escribir la contraseña.
        twoFactorCookieMaxAge: 600,
      }),
      retoDosFactores(),
      ...plugins,
    ],
  });
}

export type Auth = ReturnType<typeof crearAuth>;
