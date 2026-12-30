# 0017. Roles de base de datos con mínimo privilegio

**Estado:** Aceptada (2026-11-26; cuarto rol `aspire_api` agregado el 2026-11-29; quinto, `aspire_respaldo`, el 2026-12-24) · **Módulos:** db, todos

## Contexto

Hoy una sola URL (`DATABASE_URL`) sirve a la app, al worker, a las migraciones y a los seeds, y apunta al usuario `aspire`, dueño de todas las tablas. Las reglas de `.claude/rules/seguridad.md` piden usuarios con mínimo privilegio (app, analytics, migraciones), y la migración 0001 y la ADR 0005 dan por hecho que «el rol de la aplicación solo puede insertar» en `auditoria.registro`. Mientras la app sea dueña de las tablas eso no se cumple: cualquier SQL ejecutado con su conexión puede hacer `ALTER TABLE … DISABLE TRIGGER` o `SET session_replication_role = replica`, y apagar de una vez los triggers de inmutabilidad del kardex, los comprobantes y la auditoría (hallazgo de la revisión del 2026-11-26).

## Decisión

Cinco roles de inicio de sesión, ninguno superusuario, creados por un script de aprovisionamiento (`pnpm db:roles`) que lee las claves del `.env`. Las claves no van en migraciones.

| Rol                | Quién lo usa                                         | Qué puede                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aspire_migrator`  | `db:migrate`                                         | Es dueño de los esquemas `erp` y `auditoria` y de todo lo que hay en ellos. Hace DDL.                                                                                                                                                                                                                                                                                                                                               |
| `aspire_app`       | ERP, worker y seeds (`DATABASE_URL`)                 | Sin DDL ni propiedad. `SELECT/INSERT/UPDATE` en `erp`; en las tablas inmutables solo lo que sus triggers ya permiten. `SELECT/INSERT` en `auditoria.registro`. `USAGE` en esquemas y secuencias. Dueño solo del esquema `pgboss`.                                                                                                                                                                                                   |
| `aspire_analytics` | `analytics/` (aún no existe)                         | `SELECT` en el esquema `analytics`; `ALL` en `ml`. Nada en `erp` ni en `auditoria`.                                                                                                                                                                                                                                                                                                                                                 |
| `aspire_api`       | `apps/api`, la API de la tienda (`API_DATABASE_URL`) | **Solo lectura, por columna, de lo que necesitan sus rutas** (outbox, tokens, precios vigentes, publicación, existencias —solo la cantidad—, reservas, almacenes y la unidad guardada de Empresa) y `UPDATE` de una sola columna: `token_servicio.ultimo_uso_en`. Nada de costos, márgenes, proveedores, clientes, usuarios ni auditoría; sin secuencias ni DDL; solo ve el esquema `erp`. Máximo 10 conexiones y 5 s por consulta. |
| `aspire_respaldo`  | El respaldo diario del servidor                      | **Solo lectura de toda la base** (`pg_read_all_data`), en modo de solo lectura y con 2 conexiones como máximo. No escribe ni crea nada.                                                                                                                                                                                                                                                                                             |

Detalles:

- **Nadie borra.** `aspire_app` no recibe `DELETE` en ninguna tabla del esquema `erp` salvo las pocas que hoy se borran de verdad (se listan en la migración con su motivo). `TRUNCATE` no se otorga.
- **Los permisos de las tablas se declaran en una migración** (`GRANT`/`REVOKE`), idempotente, y `ALTER DEFAULT PRIVILEGES` da a la app `SELECT/INSERT/UPDATE` en las tablas nuevas de `erp` y `USAGE` en sus secuencias. Una tabla nueva inmutable hace su `REVOKE` en su propia migración, junto a su trigger. El script `db:roles` (no la migración) crea roles, esquemas y propiedad, porque necesita un administrador.
- **`pgboss`:** pg-boss crea y migra sus propias tablas al arrancar, así que su esquema es de `aspire_app` y queda separado de `erp`. Los roles no se pisan: `aspire_app` no puede crear objetos en `erp` ni en `auditoria`.
- **Dos URL:** `DATABASE_URL` es la de `aspire_app` y `MIGRATION_DATABASE_URL` la de `aspire_migrator`. Solo `drizzle.config.ts` lee la segunda; la app nunca la ve. Los seeds y los comandos de `core` pasan por `core` y corren como `aspire_app`: no necesitan DDL. `db:roles` y `worktree:preparar` usan una tercera, `ADMIN_DATABASE_URL`, que ni la app ni las migraciones leen.
- **Desarrollo y worktrees:** `pnpm db:roles` crea los roles en el PostgreSQL local (el usuario `aspire` del compose hace de administrador) y `worktree:preparar` crea la base `aspire_wt<n>` con ese administrador y corre el mismo aprovisionamiento en ella (los roles son del servidor, pero la propiedad y los permisos son de cada base).
- **`aspire_api` (2026-11-29, W1c1 de la tienda):** `apps/api` es lo único del ERP que recibe tráfico de fuera (ADR 0019). Si usara `aspire_app`, quien la comprometiera podría leer costos y datos de clientes. Con un rol propio de solo lectura y por columna, la base no se los da: es la segunda barrera de «costos y márgenes nunca salen». Ninguna tabla ni columna nueva es legible por la API hasta que una migración lo otorgue (no hereda los privilegios por defecto de `aspire_app`). El proceso de la API se conecta con `API_DATABASE_URL`, nunca con `DATABASE_URL`. Una prueba de integración (`rol-api.integracion.test.ts`) fija la lista exacta de columnas legibles y falla si se agrega una.
- **`aspire_respaldo` (2026-12-24, aprobado por Andrés con el plan de despliegue):** `pg_dump` necesita leer todo, incluidos los datos personales; con un rol propio, el contenedor de respaldo no guarda la clave del superusuario. `pg_read_all_data` cubre las tablas nuevas sin tocar migraciones: una tabla olvidada sería una copia incompleta. Solo se crea si `DB_RESPALDO_PASSWORD` tiene valor (en desarrollo no hace falta; en el Compose de producción es obligatoria).
- **pg-boss se actualiza solo con `aspire_app`:** `infra/probar-despliegue.sh` lo comprueba en cada PR: devuelve el esquema `pgboss` tres versiones y reinicia el worker, que lo migra.
- **Producción:** el administrador del servidor corre `db:roles` una vez; no hay superusuario en la app.

## Alternativas descartadas

- **Dejar un solo usuario y confiar en `core` y en los triggers:** un trigger lo apaga quien es dueño de la tabla; era justo la brecha.
- **Un rol por módulo:** granularidad que no se justifica con una sola empresa y un solo equipo; los módulos ya se separan en `core`.
- **Row-level security:** el control por rol y tienda vive en `core` (ADR 0002); duplicarlo en la base complica las consultas sin cerrar la brecha de arriba.
- **Contraseñas dentro de la migración:** quedarían en el repositorio.

## Consecuencias

- Toda migración con una tabla inmutable nueva debe incluir su `REVOKE` (lo que no se revoca, la app lo hereda de los privilegios por defecto). La prueba de integración de la entrega 4 lista las tablas y falla si una inmutable conserva `UPDATE` o `DELETE`.
- Las pruebas de integración y las e2e corren con `aspire_app`; las migraciones con `aspire_migrator`; los seeds también con `aspire_app`.
- Cada desarrollador corre `pnpm db:roles` una vez en `aspire_dev` y actualiza su `.env` con las cuatro URL (`API_DATABASE_URL` incluida) y las cuatro claves. Los worktrees nuevos salen listos de `worktree:preparar`.
- Un trigger que bloquea con `FOR UPDATE` una tabla de solo inserción necesita `SECURITY DEFINER` con `search_path` fijo, porque `FOR UPDATE` exige `UPDATE` y la app no lo tiene (caso real: `devolucion_linea_validar`, migración 0016).
- Revisión manual en cada PR que toque estos permisos.
