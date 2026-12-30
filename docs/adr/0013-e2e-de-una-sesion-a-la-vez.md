# 0013. Las e2e corren de una sesión a la vez

**Estado:** Aceptada (2026-11-22) · **Complementa:** [0012](0012-worktrees-en-paralelo.md) · **Módulos:** entorno de desarrollo (no afecta producción)

## Contexto

Con la ADR 0012, cada sesión en paralelo tiene su worktree, su base y su puerto, pero todas comparten la misma laptop. En la primera tanda (tres sesiones), las tres corrieron `pnpm test:e2e` a la vez: tres servidores de `next dev` compilando rutas y tres Chromium con 2 workers cada uno. Cada corrida completa pasó de ~6 minutos a ~24, se agotaron las esperas de 10 s de la ADR 0009, y las tres sesiones vieron fallos que no venían de su cambio. Bajar a 1 worker hacía pasar las pruebas, pero ya no es la configuración de la ADR 0009.

## Decisión

- **Solo una sesión a la vez corre `pnpm test:e2e`.** El turno lo da la sesión coordinadora: cuando una sesión termina sus dos corridas (en verde o no), la coordinadora le avisa a la siguiente.
- Mientras espera su turno, una sesión sí puede correr `format:check`, `lint`, `typecheck`, `test` y `test:integracion`, que pesan mucho menos, y puede abrir su PR diciendo en **Pruebas** que las e2e están pendientes.
- Las e2e se corren siempre con la configuración de `playwright.config.ts` (2 workers). Una corrida con `--workers=1` u otros ajustes no cuenta para la regla de las dos corridas seguidas en verde.
- Una corrida que falló mientras otra sesión también corría e2e no cuenta: se repite en su turno.

## Alternativas descartadas

- **Un candado automático entre worktrees** (un archivo o un candado consultivo en PostgreSQL que `test:e2e` espera antes de empezar): evita olvidos, pero es código y una espera invisible para unas pocas sesiones al mes. Se revisa si el turno a mano falla.
- **Bajar a 1 worker en paralelo:** cambia la configuración aprobada en la ADR 0009, y aun así cada corrida tarda mucho más.
- **E2e solo en la CI:** la CI todavía no tiene PostgreSQL (pendiente técnico).

## Consecuencias

- Con tres sesiones, la última espera dos turnos de e2e, unos 25 a 30 minutos. El trabajo de código sigue en paralelo; solo la verificación final va en fila.
- La sesión coordinadora lleva el orden y lo dice en el brief de cada sesión.
