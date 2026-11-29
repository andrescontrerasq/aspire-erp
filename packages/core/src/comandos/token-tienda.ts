/**
 * Administra los tokens de servicio de la tienda (docs/modulos/tienda.md, sección 11). Corre con el
 * rol de la app, como `pnpm db:crear-admin`:
 *
 *   pnpm db:token-tienda crear <nombre>       crea un token y lo muestra UNA sola vez
 *   pnpm db:token-tienda desactivar <nombre>  lo desactiva (no se borra ni se reactiva)
 *   pnpm db:token-tienda listar               nombre, estado y último uso (nunca el token)
 *
 * Para rotar: crea el token nuevo, ponlo en la tienda y, cuando ya lo usa, desactiva el viejo.
 */
import { cerrarDb } from "@aspire/db";
import { esErrorDeNegocio } from "../errores";
import {
  crearTokenServicio,
  desactivarTokenServicio,
  listarTokensServicio,
} from "../tienda/servicio-tokens";

async function main(): Promise<void> {
  const [orden, ...resto] = process.argv.slice(2);
  const nombre = resto.join(" ").trim();

  if (orden === "crear" && nombre) {
    const { token } = await crearTokenServicio({ nombre });
    console.log(`Token «${nombre}» creado. Cópialo ahora: no se vuelve a mostrar.\n`);
    console.log(token);
    console.log(
      "\nGuárdalo solo en la configuración de la tienda; el ERP guarda únicamente su hash.",
    );
    return;
  }
  if (orden === "desactivar" && nombre) {
    const hecho = await desactivarTokenServicio(nombre);
    console.log(
      hecho ? `Token «${nombre}» desactivado.` : `No hay un token activo llamado «${nombre}».`,
    );
    if (!hecho) process.exitCode = 1;
    return;
  }
  if (orden === "listar") {
    const tokens = await listarTokensServicio();
    if (tokens.length === 0) console.log("No hay tokens de servicio.");
    for (const t of tokens) {
      const uso = t.ultimoUsoEn ? t.ultimoUsoEn.toISOString() : "nunca";
      console.log(`${t.activo ? "activo    " : "desactivado"}  ${t.nombre}  (último uso: ${uso})`);
    }
    return;
  }
  throw new Error("Uso: pnpm db:token-tienda crear <nombre> | desactivar <nombre> | listar");
}

main()
  .catch((error: unknown) => {
    console.error(
      esErrorDeNegocio(error) ? error.message : error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  })
  .finally(() => {
    void cerrarDb();
  });
