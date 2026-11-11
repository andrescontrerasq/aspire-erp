// Prepara los usuarios de las pruebas e2e en la base local, con contraseñas nuevas en cada
// corrida. Las contraseñas viajan a las pruebas por variables de entorno del proceso.
import { cerrarConexion, prepararUsuarioDePrueba } from "@aspire/core";
import { randomBytes } from "node:crypto";
import path from "node:path";

export const USUARIOS_E2E = {
  admin: { usuario: "e2e.admin", email: "e2e.admin@aspire.test", debeCambiarClave: false },
  nueva: { usuario: "e2e.nueva", email: null, debeCambiarClave: true },
  bloqueo: { usuario: "e2e.bloqueo", email: null, debeCambiarClave: false },
} as const;

export type ClaveUsuarioE2E = keyof typeof USUARIOS_E2E;

export function claveDe(nombre: ClaveUsuarioE2E): string {
  const clave = process.env[`E2E_CLAVE_${nombre.toUpperCase()}`];
  if (!clave) throw new Error(`Falta la contraseña e2e de ${nombre}: ¿corrió preparar.ts?`);
  return clave;
}

export default async function preparar(): Promise<void> {
  try {
    process.loadEnvFile(path.resolve(import.meta.dirname, "../../../.env"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  try {
    for (const [nombre, datos] of Object.entries(USUARIOS_E2E)) {
      const clave = randomBytes(12).toString("base64url");
      await prepararUsuarioDePrueba({
        nombre: `E2E ${nombre}`,
        usuario: datos.usuario,
        email: datos.email,
        rol: "admin",
        locales: [],
        claveInicial: clave,
        debeCambiarClave: datos.debeCambiarClave,
      });
      process.env[`E2E_CLAVE_${nombre.toUpperCase()}`] = clave;
    }
  } finally {
    await cerrarConexion();
  }
}
