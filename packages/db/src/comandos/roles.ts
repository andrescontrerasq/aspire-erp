// Prepara los roles de la base de datos (ADR 0017). Corre con un administrador, una vez por base:
//   pnpm db:roles
// Lee ADMIN_DATABASE_URL y las claves de los roles del .env (la de respaldo es opcional). No imprime URLs ni claves.
import { prepararRoles } from "../preparar-roles";
import {
  ROL_ANALYTICS,
  ROL_API,
  ROL_APP,
  ROL_MIGRADOR,
  ROL_RESPALDO,
  leerConfigRoles,
} from "../roles";

async function main(): Promise<{ base: string; roles: string[]; produccion: boolean }> {
  const config = leerConfigRoles();
  const roles = [ROL_MIGRADOR, ROL_APP, ROL_ANALYTICS, ROL_API];
  if (config.claves.respaldo) roles.push(ROL_RESPALDO);
  return { base: await prepararRoles(config), roles, produccion: config.marcarProduccion };
}

main()
  .then(({ base, roles, produccion }) => {
    console.log(`Roles listos en la base ${base}: ${roles.join(", ")}.`);
    if (produccion) console.log("Base marcada como de producción: no acepta datos de prueba.");
    console.log("Siguiente: pnpm db:migrate (aplica los permisos de las migraciones 0015 y 0027).");
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
