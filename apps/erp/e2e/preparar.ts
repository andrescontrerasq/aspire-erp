// Prepara los usuarios de las pruebas e2e en la base local, con contraseñas nuevas en cada
// corrida. Las contraseñas viajan a las pruebas por variables de entorno del proceso.
import { cerrarConexion, prepararUsuarioDePrueba } from "@aspire/core";
import { randomBytes } from "node:crypto";
import path from "node:path";

import type { Rol } from "@aspire/core";

interface UsuarioE2E {
  usuario: string;
  email: string | null;
  rol: Rol;
  locales: string[];
  debeCambiarClave: boolean;
}

// Los locales son los del seed demo (pnpm db:seed:demo).
export const USUARIOS_E2E = {
  admin: {
    usuario: "e2e.admin",
    email: "e2e.admin@aspire.test",
    rol: "admin",
    locales: [],
    debeCambiarClave: false,
  },
  nueva: { usuario: "e2e.nueva", email: null, rol: "admin", locales: [], debeCambiarClave: true },
  bloqueo: {
    usuario: "e2e.bloqueo",
    email: null,
    rol: "admin",
    locales: [],
    debeCambiarClave: false,
  },
  vendedora: {
    usuario: "e2e.vendedora",
    email: null,
    rol: "vendedora",
    locales: ["TDA1"],
    debeCambiarClave: false,
  },
  encargada: {
    usuario: "e2e.encargada",
    email: null,
    rol: "encargada",
    locales: ["TDA1"],
    debeCambiarClave: false,
  },
  operaciones: {
    usuario: "e2e.operaciones",
    email: null,
    rol: "operaciones",
    locales: [],
    debeCambiarClave: false,
  },
  contador: {
    usuario: "e2e.contador",
    email: null,
    rol: "contador",
    locales: [],
    debeCambiarClave: false,
  },
  compras: {
    usuario: "e2e.compras",
    email: null,
    rol: "compras",
    locales: [],
    debeCambiarClave: false,
  },
  gerente: {
    usuario: "e2e.gerente",
    email: null,
    rol: "gerente",
    locales: [],
    debeCambiarClave: false,
  },
} as const satisfies Record<string, UsuarioE2E>;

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
        rol: datos.rol,
        locales: [],
        localesPorCodigo: datos.locales,
        claveInicial: clave,
        debeCambiarClave: datos.debeCambiarClave,
      });
      process.env[`E2E_CLAVE_${nombre.toUpperCase()}`] = clave;
    }
  } finally {
    await cerrarConexion();
  }
}
