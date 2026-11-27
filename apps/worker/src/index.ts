import { leerUrlBaseDatos } from "@aspire/db";
import { PgBoss } from "pg-boss";

// Procesa trabajos en segundo plano: envío a SUNAT, guías de remisión y correos.
// Las colas se registran cuando se construye cada módulo (paso 8 del roadmap en adelante).

// El esquema pgboss lo crea `pnpm db:roles` y es de aspire_app (ADR 0017): la app no puede crear
// esquemas en la base, así que pg-boss no debe intentarlo.
const boss = new PgBoss({
  connectionString: leerUrlBaseDatos(),
  schema: "pgboss",
  createSchema: false,
});

boss.on("error", (error) => {
  console.error("[worker] error de pg-boss:", error);
});

await boss.start();
console.info("[worker] listo. Sin colas registradas todavía.");

let deteniendo = false;

async function detener(senal: NodeJS.Signals): Promise<void> {
  if (deteniendo) return;
  deteniendo = true;
  console.info(`[worker] ${senal} recibido, terminando trabajos en curso…`);
  await boss.stop({ graceful: true });
  process.exit(0);
}

process.on("SIGINT", (s) => void detener(s));
process.on("SIGTERM", (s) => void detener(s));
