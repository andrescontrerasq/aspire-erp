/**
 * Quita el doble factor de un usuario desde el servidor (docs/modulos/acceso.md, regla 13.2.7):
 * para cuando el único admin perdió su celular y sus códigos de respaldo. Cierra sus sesiones; en su
 * siguiente ingreso configura la app de nuevo. Queda en la auditoría (sin usuario, origen «comando»).
 * Corre con el rol de la app, como `pnpm db:crear-admin`. Si hay otro admin, que lo quite él desde
 * la ficha del usuario, con su PIN.
 *
 *   pnpm db:quitar-2fa <usuario>
 */
import { cerrarDb } from "@aspire/db";
import { esquemaUsuario, quitarDosFactoresPorComando } from "../acceso";
import { esErrorDeNegocio } from "../errores";

async function main(): Promise<void> {
  const usuario = esquemaUsuario.safeParse((process.argv[2] ?? "").trim().toLowerCase());
  if (!usuario.success) throw new Error("Uso: pnpm db:quitar-2fa <usuario>");
  await quitarDosFactoresPorComando(usuario.data);
  console.log(
    `Listo: se quitó el doble factor de "${usuario.data}" y se cerraron sus sesiones. ` +
      "En su siguiente ingreso configura su app de nuevo.",
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `\nNo se quitó el doble factor: ${error instanceof Error ? error.message : String(error)}`,
  );
  if (!esErrorDeNegocio(error) && !(error instanceof Error)) throw error;
  process.exitCode = 1;
} finally {
  await cerrarDb();
}
