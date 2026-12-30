# 0012. Sesiones de Claude en paralelo: un worktree, una base y un puerto por sesión

**Estado:** Aceptada (2026-11-22) · **Módulos:** entorno de desarrollo (no afecta producción)

## Contexto

Para avanzar varias entregas a la vez, una sesión coordinadora reparte tareas a otras sesiones de Claude Code. Cada una trabaja en su propio worktree de git (su carpeta y su rama). Sin más, todas compartirían el PostgreSQL local (`aspire_dev`) y el puerto 3000:

- Playwright reutiliza un servidor que ya escucha en el puerto (`reuseExistingServer`): una sesión probaría, sin enterarse, el código de otra rama.
- Las migraciones de una rama romperían la base de las demás, y las pruebas de integración y e2e de dos sesiones se pisarían los datos.
- El worktree nuevo no trae el `.env` (está en `.gitignore`) ni `node_modules`.

## Decisión

- **`.worktreeinclude`** en la raíz copia el `.env` a cada worktree que crea Claude Code.
- **`pnpm worktree:preparar <n>`** (n = 1 a 9, uno por sesión activa) crea la base `aspire_wt<n>` en el mismo PostgreSQL y reescribe el `.env` **del worktree** (nunca el del checkout principal: el comando se niega a correr fuera de un worktree): `DATABASE_URL` apunta a esa base, `BETTER_AUTH_URL` y `PORT` usan el puerto `300<n>`. Las demás líneas (secretos) se conservan sin mostrarse. Luego se migra y se siembra como siempre.
- **Playwright toma el puerto de `PORT`** (por defecto 3000): `playwright.config.ts` lee el `.env` y le pasa `PORT` a `next dev`, que lo respeta. El script `dev` del ERP sigue siendo `next dev` (sin `--port`); para abrir a mano el ERP de un worktree se usa `pnpm --filter @aspire/erp dev --port 300<n>` (o esos argumentos en `.claude/launch.json`).
  - Se probó un script que cargaba el `.env` y lanzaba `next dev`: funcionaba, pero las e2e completas salieron más lentas e inestables que con `next dev` directo y no se pudo descartar la causa, así que se quitó. `node --env-file` tampoco sirve: Next lo pasa a `NODE_OPTIONS` al relanzarse y Node lo rechaza allí.
- **`pnpm worktree:borrar-base <n>`** borra solo `aspire_wt<n>`, al cerrar el worktree.
- El límite de ingresos por IP vive en la memoria de cada servidor: cada worktree tiene el suyo.

## Alternativas descartadas

- **Una sola base, con turnos para las e2e:** las migraciones de una rama siguen rompiendo a las demás, y depende de que nadie se olvide.
- **Un contenedor de PostgreSQL por worktree:** más memoria y más puertos, para el mismo resultado que una base por worktree.
- **Variables en la terminal de cada sesión:** no persisten entre comandos de Claude, así que se perderían.
- **Que la sesión edite su `.env` a mano:** las reglas de seguridad prohíben que Claude lea o modifique `.env` reales; el comando lo hace sin exponer los valores.

## Consecuencias

- Para que una sesión pueda correr pruebas de integración o e2e, sus primeros pasos son `pnpm install`, `pnpm worktree:preparar <n>`, `pnpm db:migrate`, `pnpm db:seed:demo` y `pnpm db:seed:usuarios`.
- El coordinador asigna el número `n` y no lo repite entre sesiones activas.
- Las bases `aspire_wt*` se quedan en el volumen local hasta borrarlas; `pnpm db:reset` las borra todas.
