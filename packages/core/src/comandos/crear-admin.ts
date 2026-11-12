/**
 * Crea el primer admin. Pide los datos en la terminal; la contraseña no se muestra
 * ni queda en el historial. Solo funciona si todavía no existe ningún admin.
 *
 *   pnpm db:crear-admin
 */
import { cerrarDb } from "@aspire/db";
import { crearPrimerAdmin, esquemaClave, esquemaUsuario, existeAdmin } from "../acceso";
import { esErrorDeNegocio } from "../errores";
import { preguntar, preguntarOculto } from "./terminal";

async function main(): Promise<void> {
  console.log("Crear el primer admin de Aspire ERP\n");
  // Antes de pedir datos: así nadie escribe una contraseña para nada.
  if (await existeAdmin()) {
    throw new Error("Ya existe un admin. Entra con él y crea los demás usuarios en Usuarios.");
  }
  const nombre = await preguntar("Nombre completo: ");
  const usuario = (await preguntar("Usuario (minúsculas, sin espacios): ")).toLowerCase();
  const usuarioValido = esquemaUsuario.safeParse(usuario);
  if (!nombre || !usuarioValido.success) {
    throw new Error(usuarioValido.error?.issues[0]?.message ?? "Falta el nombre.");
  }
  const email = await preguntar("Correo (opcional, Enter para omitir): ");

  const clave = await preguntarOculto(
    "Contraseña (al menos 10 caracteres, no se ve al escribir): ",
  );
  const claveValida = esquemaClave.safeParse(clave);
  if (!claveValida.success) throw new Error(claveValida.error.issues[0]?.message);
  if ((await preguntarOculto("Repite la contraseña: ")) !== clave) {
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
