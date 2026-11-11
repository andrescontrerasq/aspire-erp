# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-11

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 1 del roadmap terminado: esqueleto del monorepo (rama `feat/infra-esqueleto-monorepo`).

## Hecho en la última sesión
- Repositorio privado en GitHub: `andrescontrerasq/aspire-erp`. Docs iniciales en `main`.
- Reglas movidas a `.claude/rules/` (antes estaban en `.Claude/` y no se cargaban).
- Manual de marca resumido en `docs/marca/marca.md`. El PDF (416 MB) queda solo en local, fuera de git.
- Esqueleto: pnpm + Turborepo, `apps/erp` (Next.js 16), `apps/worker` (pg-boss), `packages/db` (Drizzle, sin tablas), `packages/core`, `packages/ui` (tokens de marca + Button), `packages/sunat` (solo interfaz), PostgreSQL 18 en Docker, CI y Dependabot.
- Verificado: lint, typecheck, test (9 pruebas) y formato en verde; el ERP muestra "Base de datos: Conectada"; el worker arranca; `db:generate` y `db:migrate` funcionan.

## Siguiente paso
1. Revisar y fusionar la rama del esqueleto a `main`.
2. Copiar `.env.example` a `.env` con una clave local propia.
3. Paso 2 del roadmap: escribir `docs/modelo-datos.md` (modelo de datos de la V1) y aprobarlo antes de crear tablas.

## Decisiones abiertas (las toma Andrés)
- Proveedor de facturación electrónica (PSE/OSE): cotizar Nubefact y al menos una alternativa. Confirmar que cubra guía de remisión por API.
- Pasarela de pago para web y tienda (tarjeta + Yape/Plin). Antes de Fase 2.
- Régimen tributario definitivo y fecha de activación del RUC, con el contador.
- Tienda donde se hará el piloto.
- Aprobar la propuesta de colores del ERP en `docs/marca/marca.md` (sección "Aplicación en el ERP").

## Pendientes técnicos
- Logo en SVG/PNG: copiarlo a `packages/ui/assets/`.
- Navegadores de Playwright no instalados: `pnpm --filter @aspire/erp exec playwright install chromium` antes de `pnpm test:e2e`.
- Librería de aritmética decimal: se elige (con justificación) al empezar el catálogo.
- CSP con nonce: se agrega con la autenticación (paso 3).
- Usuarios de PostgreSQL con mínimo privilegio (app, migraciones, analytics): con la infraestructura del VPS.

## Problemas conocidos
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild viejo dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app; se resuelven cuando esas librerías se actualicen.
