/**
 * Crea el primer admin. Pide los datos en la terminal; la contraseña no se muestra
 * ni queda en el historial. Solo funciona si todavía no existe ningún admin.
 *
 *   pnpm db:crear-admin
 */
import { cerrarDb } from "@aspire/db";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { crearPrimerAdmin, esquemaClave, esquemaUsuario } from "../acceso";
import { esErrorDeNegocio } from "../errores";

async function preguntar(texto: string, oculto = false): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout, terminal: true });
  if (oculto) {
    // Escribe el texto de la pregunta, pero no lo que se teclea.
    const salida = rl as unknown as { _writeToOutput: (s: string) => void };
    let preguntaMostrada = false;
    salida._writeToOutput = (s: string) => {
      if (!preguntaMostrada) {
        stdout.write(s);
        preguntaMostrada = true;
      } else if (s.includes("\n")) {
        stdout.write("\n");
      }
    };
  }
  try {
    return (await rl.question(texto)).trim();
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  console.log("Crear el primer admin de Aspire ERP\n");
  const nombre = await preguntar("Nombre completo: ");
  const usuario = (await preguntar("Usuario (minúsculas, sin espacios): ")).toLowerCase();
  const usuarioValido = esquemaUsuario.safeParse(usuario);
  if (!nombre || !usuarioValido.success) {
    throw new Error(usuarioValido.error?.issues[0]?.message ?? "Falta el nombre.");
  }
  const email = await preguntar("Correo (opcional, Enter para omitir): ");

  const clave = await preguntar("Contraseña (al menos 10 caracteres): ", true);
  const claveValida = esquemaClave.safeParse(clave);
  if (!claveValida.success) throw new Error(claveValida.error.issues[0]?.message);
  if ((await preguntar("Repite la contraseña: ", true)) !== clave) {
    throw new Error("Las contraseñas no coinciden.");
  }

  await crearPrimerAdmin({ nombre, usuario, email: email || null, claveInicial: clave });
  console.log(`\nListo: el admin "${usuario}" ya puede ingresar al ERP.`);
}

try {
  await main();
} catch (error) {
  console.error(`\nNo se creó el admin: ${error instanceof Error ? error.message : String(error)}`);
  if (!esErrorDeNegocio(error) && !(error instanceof Error)) throw error;
  process.exitCode = 1;
} finally {
  await cerrarDb();
}
