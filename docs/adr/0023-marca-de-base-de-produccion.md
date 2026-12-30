# 0023. Marca de «base de producción» en la propia base

**Estado:** Propuesta (2026-12-30) · **Módulo:** infraestructura y pruebas

## Contexto

Los seeds demo, las pruebas de integración y las e2e escriben en la base a la que apunta el `.env`. Hasta ahora solo miraban `NODE_ENV`, que describe el equipo donde corre el comando y no la base. Con una laptop cuyo `.env` apunte por error a producción (un túnel, una copia del archivo), `NODE_ENV` está vacío y nada impedía crear usuarios demo o ventas de prueba en la base real. Las pruebas de integración no revisaban nada.

## Decisión

- La base de producción lleva un parámetro propio de PostgreSQL, `aspire.entorno = production`, guardado con `ALTER DATABASE … SET`. Toda conexión nueva lo recibe y cualquier rol lo lee con `current_setting`.
- Lo pone `db:roles` cuando `ENTORNO_BASE=production`. El Compose de producción lo fija en la tarea `roles`, que ya se corre al instalar, en cada actualización y al restaurar: no hay un paso nuevo que recordar. Correr `db:roles` sin la variable **no** quita la marca.
- `exigirBaseDePruebas` (`packages/db`) se niega por `NODE_ENV` o por la marca. La llaman `db:seed:demo`, `db:seed:usuarios`, `db:seed:stock`, `db:seed:historial` y las ayudas que preparan datos de prueba, que también usan las e2e.
- En las pruebas de integración lo revisa un `setupFiles` de Vitest antes de cada archivo, para las tres URL del `.env`. Vale también al correr un solo archivo o desde el editor.
- `infra/probar-despliegue.sh` lo comprueba en cada PR: marca una base y ve que los seeds la rechazan con `NODE_ENV=development`.

## Alternativas descartadas

- **Una columna o tabla:** pide una migración y `aspire_app` podría cambiarla. El parámetro de la base solo lo cambia su dueño o un superusuario.
- **Mirar el nombre o el host de la URL:** un túnel se ve como `localhost`, y un nombre se copia.
- **Marcar las bases de prueba en vez de la real:** más estricto, pero obliga a marcar cada base local, de worktree y de la CI.

## Consecuencias

- La marca es de la base, no de los datos: el respaldo no la lleva. Una base restaurada queda marcada porque antes se corre `roles` (`despliegue.md`, sección 7). Restaurar datos reales en una laptop sigue prohibido.
- No protege de un `psql` a mano ni de un `pnpm dev` que apunte a producción: solo de los comandos de prueba.
- Para quitarla, si alguna vez hace falta, un superusuario corre `ALTER DATABASE <base> RESET aspire.entorno`.
