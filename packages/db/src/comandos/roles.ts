// Prepara los roles de la base de datos (ADR 0017). Corre con un administrador, una vez por base:
//   pnpm db:roles
// Lee ADMIN_DATABASE_URL y las cuatro claves del .env. No imprime URLs ni claves.
import { prepararRoles } from "../preparar-roles";
import { ROL_ANALYTICS, ROL_API, ROL_APP, ROL_MIGRADOR, leerConfigRoles } from "../roles";

prepararRoles(leerConfigRoles())
  .then((base) => {
    console.log(
      `Roles listos en la base ${base}: ${ROL_MIGRADOR}, ${ROL_APP}, ${ROL_ANALYTICS}, ${ROL_API}.`,
    );
    console.log("Siguiente: pnpm db:migrate (aplica los permisos de las migraciones 0015 y 0027).");
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
