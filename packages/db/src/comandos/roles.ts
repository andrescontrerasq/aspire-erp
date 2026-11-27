// Prepara los roles de la base de datos (ADR 0017). Corre con un administrador, una vez por base:
//   pnpm db:roles
// Crea (o actualiza la clave de) aspire_migrator, aspire_app y aspire_analytics, deja al migrador
// como dueño de los esquemas del ERP y crea los esquemas pgboss, analytics y ml. Es idempotente.
// Los permisos de las tablas los da la migración 0015. No imprime URLs ni claves.
import postgres from "postgres";
import {
  ESQUEMAS_DEL_MIGRADOR,
  ROL_ANALYTICS,
  ROL_APP,
  ROL_MIGRADOR,
  leerConfigRoles,
} from "../roles";

const config = leerConfigRoles();
const sql = postgres(config.urlAdmin, { max: 1, onnotice: () => undefined });

/** Crea el rol si no existe y fija su clave. `format('%L')` escapa la clave dentro del SQL. */
async function asegurarRol(nombre: string, clave: string): Promise<void> {
  const [existe] = await sql`select 1 as ok from pg_roles where rolname = ${nombre}`;
  const verbo = existe ? "alter" : "create";
  const [fila] = await sql<{ ddl: string }[]>`
    select format(
      ${`${verbo} role %I login nosuperuser nocreatedb nocreaterole noreplication nobypassrls password %L`},
      ${nombre}::text, ${clave}::text
    ) as ddl`;
  if (!fila) throw new Error(`No se pudo preparar el rol ${nombre}.`);
  await sql.unsafe(fila.ddl);
}

/** SQL que pasa a `rol` la propiedad de los esquemas dados y de todo lo que contienen. */
function traspasarPropiedad(esquemas: readonly string[], rol: string): string {
  const lista = esquemas.map((e) => `'${e}'`).join(", ");
  return `
    do $$
    declare r record;
    begin
      for r in select nspname from pg_namespace where nspname in (${lista}) loop
        execute format('alter schema %I owner to ${rol}', r.nspname);
      end loop;
      for r in
        select n.nspname, c.relname, c.relkind
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in (${lista}) and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
          and not exists (select 1 from pg_depend d
                          where d.objid = c.oid and d.classid = 'pg_class'::regclass and d.deptype in ('a', 'i'))
      loop
        execute format('alter %s %I.%I owner to ${rol}',
          case r.relkind when 'S' then 'sequence' when 'v' then 'view'
                         when 'm' then 'materialized view' when 'f' then 'foreign table'
                         else 'table' end,
          r.nspname, r.relname);
      end loop;
      for r in
        select p.oid::regprocedure as firma
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in (${lista}) and p.prokind in ('f', 'p')
      loop
        execute format('alter routine %s owner to ${rol}', r.firma);
      end loop;
    end
    $$`;
}

async function main(): Promise<void> {
  const [datos] = await sql<
    { base: string; admin: string; esSuperusuario: boolean }[]
  >`select current_database() as base, current_user as admin,
           (select rolsuper from pg_roles where rolname = current_user) as "esSuperusuario"`;
  if (!datos) throw new Error("No se pudo leer la base de datos de destino.");
  const { base, admin, esSuperusuario } = datos;
  if (!esSuperusuario) {
    throw new Error(
      "ADMIN_DATABASE_URL debe ser de un superusuario (en desarrollo, el usuario del compose).",
    );
  }
  if ([ROL_MIGRADOR, ROL_APP, ROL_ANALYTICS].includes(admin)) {
    throw new Error(
      "ADMIN_DATABASE_URL debe ser de un administrador, no de uno de los tres roles.",
    );
  }

  await asegurarRol(ROL_MIGRADOR, config.claves.migrador);
  await asegurarRol(ROL_APP, config.claves.app);
  await asegurarRol(ROL_ANALYTICS, config.claves.analytics);

  await sql.begin(async (tx) => {
    const q = (texto: string) => tx.unsafe(texto);
    // Conexión y creación de esquemas (el migrador crea erp, auditoria y drizzle en una base nueva).
    await q(`revoke all on database "${base}" from public`);
    await q(`grant connect on database "${base}" to ${ROL_MIGRADOR}, ${ROL_APP}, ${ROL_ANALYTICS}`);
    await q(`grant create on database "${base}" to ${ROL_MIGRADOR}`);
    await q(`revoke create on schema public from public`);

    // Si la base ya existía con otro dueño, todo lo del ERP pasa al migrador.
    await q(traspasarPropiedad(ESQUEMAS_DEL_MIGRADOR, ROL_MIGRADOR));

    // pg-boss crea y migra sus propias tablas: su esquema es de la app y está aparte de erp.
    await q(`create schema if not exists pgboss authorization ${ROL_APP}`);
    await q(traspasarPropiedad(["pgboss"], ROL_APP));

    // analytics: el ERP publica vistas; el rol de analítica solo las lee. ml es suyo.
    await q(`create schema if not exists analytics authorization ${ROL_MIGRADOR}`);
    await q(`create schema if not exists ml authorization ${ROL_ANALYTICS}`);
    await q(`grant usage on schema analytics to ${ROL_ANALYTICS}`);
    await q(`grant select on all tables in schema analytics to ${ROL_ANALYTICS}`);
    await q(
      `alter default privileges for role ${ROL_MIGRADOR} in schema analytics grant select on tables to ${ROL_ANALYTICS}`,
    );
  });

  console.log(`Roles listos en la base ${base}: ${ROL_MIGRADOR}, ${ROL_APP}, ${ROL_ANALYTICS}.`);
  console.log("Siguiente: pnpm db:migrate (aplica los permisos de la migración 0015).");
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
