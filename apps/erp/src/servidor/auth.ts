import { crearAuth } from "@aspire/core";
import { nextCookies } from "better-auth/next-js";
import { z } from "zod";

const esquemaEnv = z.object({
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET debe tener al menos 32 caracteres."),
  BETTER_AUTH_URL: z.url(),
});

function leerEnv() {
  const resultado = esquemaEnv.safeParse(process.env);
  if (!resultado.success) {
    // No se muestra el valor recibido: es un secreto.
    throw new Error(
      `Configuración de autenticación incompleta: ${resultado.error.issues
        .map((i) => i.path.join("."))
        .join(", ")}. Revisa .env (ver .env.example).`,
    );
  }
  return resultado.data;
}

const global = globalThis as typeof globalThis & { __aspireAuth?: ReturnType<typeof crearAuth> };

/** Instancia única de Better Auth. Solo se usa en el servidor, vía `auth.api`. */
export function obtenerAuth() {
  if (!global.__aspireAuth) {
    const env = leerEnv();
    global.__aspireAuth = crearAuth({
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      produccion: process.env.NODE_ENV === "production",
      plugins: [nextCookies()],
    });
  }
  return global.__aspireAuth;
}
