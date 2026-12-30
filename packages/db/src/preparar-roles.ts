// Prepara los roles de una base de datos (ADR 0017), con un administrador. Lo usan `pnpm db:roles`
// y `pnpm worktree:preparar`. Crea (o actualiza la clave de) aspire_migrator, aspire_app,
// aspire_analytics y aspire_api, deja al migrador como dueño de los esquemas del ERP y crea los esquemas
// pgboss, analytics y ml. Con `claves.respaldo` crea además aspire_respaldo. Es idempotente. Los permisos de las tablas los da la migración 0015.
import postgres from "postgres";
import { ENTORNO_PRODUCCION, PARAMETRO_ENTORNO } from "./entorno-base";
import {
  ESQUEMAS_DEL_MIGRADOR,
  ROL_ANALYTICS,
  ROL_API,
  ROL_APP,
  ROL_MIGRADOR,
  ROL_RESPALDO,
  type ConfigRoles,
} from "./roles";

/** Crea el rol si no existe y fija su clave. `format('%L')` escapa la clave dentro del SQL. */
async function asegurarRol(sql: postgres.Sql, nombre: string, clave: string): Promise<void> {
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

/** Prepara los roles en la base a la que apunta `config.urlAdmin`. Devuelve el nombre de la base. */
export async function prepararRoles(config: ConfigRoles): Promise<string> {
  const sql = postgres(config.urlAdmin, { max: 1, onnotice: () => undefined });
  try {
    return await prepararConConexion(sql, config);
  } finally {
    await sql.end();
  }
}

async function prepararConConexion(sql: postgres.Sql, config: ConfigRoles): Promise<string> {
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
  if ([ROL_MIGRADOR, ROL_APP, ROL_ANALYTICS, ROL_API, ROL_RESPALDO].includes(admin)) {
    throw new Error(
      "ADMIN_DATABASE_URL debe ser de un administrador, no de uno de los roles del ERP.",
    );
  }

  await asegurarRol(sql, ROL_MIGRADOR, config.claves.migrador);
  await asegurarRol(sql, ROL_APP, config.claves.app);
  await asegurarRol(sql, ROL_ANALYTICS, config.claves.analytics);
  await asegurarRol(sql, ROL_API, config.claves.api);

  if (config.claves.respaldo) await asegurarRol(sql, ROL_RESPALDO, config.claves.respaldo);

  await sql.begin(async (tx) => {
    const q = (texto: string) => tx.unsafe(texto);
    // Conexión y creación de esquemas (el migrador crea erp, auditoria y drizzle en una base nueva).
    await q(`revoke all on database "${base}" from public`);
    await q(
      `grant connect on database "${base}" to ${ROL_MIGRADOR}, ${ROL_APP}, ${ROL_ANALYTICS}, ${ROL_API}`,
    );
    // La API recibe tráfico de fuera: pocas conexiones y consultas cortas, para que un ataque a ella
    // no ahogue la base del ERP.
    await q(`alter role ${ROL_API} connection limit 10`);
    await q(`alter role ${ROL_API} set statement_timeout = '5s'`);
    // El respaldo lee todo (también los datos personales: por eso el archivo sale cifrado), con
    // `pg_read_all_data`, así ninguna tabla nueva se queda fuera de la copia. No escribe nada.
    if (config.claves.respaldo) {
      await q(`grant connect on database "${base}" to ${ROL_RESPALDO}`);
      await q(`grant pg_read_all_data to ${ROL_RESPALDO}`);
      await q(`alter role ${ROL_RESPALDO} connection limit 2`);
      await q(`alter role ${ROL_RESPALDO} set default_transaction_read_only = on`);
    }
    await q(`grant create on database "${base}" to ${ROL_MIGRADOR}`);
    await q(`revoke create on schema public from public`);
    // Los comandos de prueba se niegan a correr en una base con esta marca (ADR 0023).
    if (config.marcarProduccion) {
      await q(`alter database "${base}" set ${PARAMETRO_ENTORNO} = '${ENTORNO_PRODUCCION}'`);
    }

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

  return base;
}
