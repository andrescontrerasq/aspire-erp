# 0014. Las e2e corren contra el build de producción

**Estado:** Aceptada (2026-11-22) · **Complementa:** [0009](0009-pruebas-e2e.md) y [0012](0012-worktrees-en-paralelo.md) · **Módulos:** pruebas e2e y entorno de desarrollo (no afecta producción)

## Contexto

- Las e2e corrían contra `next dev`. Cada ruta se compila la primera vez que una prueba la pide (por eso la ADR 0009 subió las esperas a 10 s y 60 s), y en Windows ese servidor se cayó más de una vez (`0xC0000409`).
- `next dev` no es lo que corre en producción: su CSP permite `unsafe-eval` y estilos `unsafe-inline`, y las cookies de la sesión y de la caja van sin `Secure`. Un problema con la CSP o con las cookies de producción no se veía hasta producción.
- Playwright reutilizaba cualquier servidor que ya escuchara en el puerto (`reuseExistingServer`). Con un `pnpm dev` abierto, las e2e corrían contra él y arrastraban su límite de ingresos por IP.
- Medición en la laptop (i5-7300HQ, 4 hilos, 8 GB; 81 pruebas, 2 workers, la misma base), 2026-11-22: con `next dev`, **6.2 min** y un fallo; con el build, **3.3 min** contando un build de 15 s, y **2.5 y 2.0 min** en las dos corridas seguidas con el build en caché (81/81 en verde). La suma de los tiempos de cada prueba bajó de 11.2 a 3.6–4.5 min, y las más largas (compras con cuatro personas) de 38–49 s a 7–13 s. El build en frío tarda ~40 s; si el código no cambió, Turbo lo trae del caché en menos de un segundo.

## Decisión

- `playwright.config.ts` levanta el ERP con **`next build` + `next start`**. El build pasa por Turbo (`turbo run build --filter=@aspire/erp`): si el código no cambió, usa el build guardado, y nunca se prueba un build viejo.
- El servidor de las e2e usa **su propio puerto, `PORT` + 100** (3100 en el checkout principal y `310<n>` en el worktree `n`), con `BETTER_AUTH_URL` a juego, y **nunca reutiliza** un servidor encendido (`reuseExistingServer: false`). Un `pnpm dev` abierto ya no estorba y cada corrida empieza con el límite por IP limpio.
- Turbo no guarda `.next/dev/**` entre las salidas del build: ahí vive el estado de `next dev` (Next 16, ~1.4 GB en la laptop), que no es parte del build.
- Las pruebas no son entradas del build: Turbo deja fuera `e2e/`, `playwright.config.ts` y los `*.test.ts(x)`, así que editar un spec no recompila. Un cambio en `core`, `db` o `ui` sí lo invalida (el build depende de sus tareas).
- La CSP y las cookies no se aflojan para las pruebas: las e2e prueban la configuración de producción tal cual.
- Lo demás de la ADR 0009 no cambia: 2 workers, esperas de 10 s y 60 s, datos propios y dos corridas seguidas en verde. Bajar las esperas se evalúa aparte, con mediciones.

## Alternativas descartadas

- **Seguir con `next dev` y pedir cada ruta antes de las pruebas:** quita parte de la compilación, pero sigue probando la CSP y las cookies de desarrollo, con el mismo servidor que se cae.
- **Un script que construye y arranca el servidor:** la ADR 0012 ya quitó un intermedio parecido para `next dev` porque volvía las e2e lentas e inestables; un comando directo basta.
- **`next build` sin Turbo:** la segunda de las dos corridas seguidas recompilaría sin necesidad.
- **El mismo puerto de `pnpm dev`, sin reutilizar:** obliga a apagar el `pnpm dev` (o la vista previa del navegador) cada vez que se corren las e2e.

## Consecuencias

- La primera corrida después de un cambio de código incluye el build; la siguiente sin cambios, no.
- Un error que solo aparece al compilar sale en las e2e y no en producción.
- Las e2e levantan el ERP en `310<n>`; `300<n>` sigue siendo el puerto para abrir a mano el ERP del worktree (`CLAUDE.md`).
- Pendiente: el mismo build en la CI, con PostgreSQL (pendiente técnico de `ESTADO.md`).
