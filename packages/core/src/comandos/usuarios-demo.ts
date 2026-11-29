/**
 * Solo desarrollo: un usuario de prueba por rol, con contraseñas generadas al azar.
 * Las contraseñas se escriben en `.usuarios-demo.local.txt` (raíz, ignorado por git),
 * nunca en el código ni en la consola. Requiere `pnpm db:seed:demo` antes.
 *
 *   pnpm db:seed:usuarios
 */
import { cerrarDb } from "@aspire/db";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { prepararUsuarioDePrueba, type Rol } from "../acceso";

const USUARIOS: { usuario: string; nombre: string; rol: Rol; locales?: string[] }[] = [
  { usuario: "demo.admin", nombre: "Admin Demo", rol: "admin" },
  { usuario: "demo.operaciones", nombre: "Operaciones Demo", rol: "operaciones" },
  { usuario: "demo.encargada", nombre: "Encargada Demo", rol: "encargada", locales: ["TDA1"] },
  { usuario: "demo.vendedora", nombre: "Vendedora Demo", rol: "vendedora", locales: ["TDA1"] },
  { usuario: "demo.contador", nombre: "Contador Demo", rol: "contador" },
  { usuario: "demo.compras", nombre: "Compras Demo", rol: "compras" },
  { usuario: "demo.gerente", nombre: "Gerente Demo", rol: "gerente" },
  { usuario: "demo.ventas_online", nombre: "Ventas Online Demo", rol: "ventas_online" },
];

const ARCHIVO = path.resolve(import.meta.dirname, "../../../../.usuarios-demo.local.txt");

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("No se usa en producción.");

  const lineas = ["# Usuarios demo (solo desarrollo). Se regeneran con pnpm db:seed:usuarios.", ""];
  for (const u of USUARIOS) {
    const clave = randomBytes(12).toString("base64url");
    await prepararUsuarioDePrueba({
      nombre: u.nombre,
      usuario: u.usuario,
      rol: u.rol,
      locales: [],
      localesPorCodigo: u.locales ?? [],
      claveInicial: clave,
      debeCambiarClave: false,
    });
    lineas.push(`${u.rol.padEnd(12)} ${u.usuario.padEnd(18)} ${clave}`);
  }
  await writeFile(ARCHIVO, `${lineas.join("\n")}\n`, { encoding: "utf8", mode: 0o600 });
  console.log(`Usuarios demo listos (${USUARIOS.length}). Contraseñas en .usuarios-demo.local.txt`);
}

try {
  await main();
} finally {
  await cerrarDb();
}
