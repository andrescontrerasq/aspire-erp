# 0009. Pruebas e2e con Playwright

**Estado:** Aceptada (2026-11-12) · **Aplica a:** `apps/erp` · **Reemplazada en parte por [0020](0020-orquestacion-de-agentes-y-ci-con-postgresql.md)** (2026-12-09): la regla de «dos veces seguidas» pasa a una corrida por PR, y dos al cerrar un módulo o si toca dinero, permisos o comprobantes.

## Contexto

Las pruebas e2e corren contra el servidor de desarrollo de Next en Windows y la base local. Con muchas pruebas en paralelo el servidor se vuelve lento (compila cada ruta la primera vez) y fallaban por tiempo, no por errores.

## Decisión

- `apps/erp/playwright.config.ts`: **2 workers**, **10 s** por comprobación (`expect`) y **60 s** por prueba.
- `e2e/preparar.ts` (global setup) prepara un usuario por rol (`e2e.admin`, `e2e.vendedora`, `e2e.encargada`, `e2e.operaciones`, `e2e.contador`, `e2e.nueva`, `e2e.bloqueo`) con **contraseñas nuevas en cada corrida**, pasadas por variables de entorno. Usa `prepararUsuarioDePrueba` de `core`, que se niega a correr en producción. Requiere `pnpm db:seed:demo`.
- Ayudas compartidas en `e2e/ayudas.ts` (`ingresarComo`, `menu`, `sufijo`, `crearProducto`).
- Lo que crean las pruebas lleva códigos al azar (`E2E…`) y **se acumula** en la base local: los datos no se borran (ADR 0005). `pnpm db:reset` vacía la base si molesta.
- Selectores por rol y etiqueta, exactos cuando el texto se repite; mensajes por `data-testid` (`mensaje-error`, `mensaje-ok`), porque Next agrega su propio `role="alert"`.
- Una tarea se da por terminada con la suite completa en verde **dos veces seguidas**.

## Consecuencias

- La CI no corre e2e (no tiene PostgreSQL). Pendiente: servicio de PostgreSQL en la CI para pruebas de integración y e2e.
- Si Playwright reutiliza un `pnpm dev` ya abierto, arrastra su estado en memoria (por ejemplo, el límite por IP): conviene cerrarlo antes de correr la suite.
