# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-11

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 3 del roadmap: spec de acceso **aprobada** (rama `feat/acceso-spec`, sale de `feat/db-modelo-datos`).
Paso 2 (modelo de datos) aprobado, en el PR 3. Paso 1 y logo ya están en `main`.

## Hecho en la última sesión
- Entregas B y C de acceso: tablas, migraciones, seed, login con Better Auth. `BETTER_AUTH_SECRET` agregado al `.env` local.
- Spec de acceso aprobada y entrega A: `autorizar`, `localesPermitidos`, `estaVigente` y `validarCambioUsuario` en `packages/core/src/acceso`.
- Repositorio privado en GitHub: `andrescontrerasq/aspire-erp`. Docs iniciales en `main`.
- Reglas movidas a `.claude/rules/` (antes estaban en `.Claude/` y no se cargaban).
- Manual de marca resumido en `docs/marca/marca.md`. El PDF (416 MB) queda solo en local, fuera de git.
- Esqueleto: pnpm + Turborepo, `apps/erp` (Next.js 16), `apps/worker` (pg-boss), `packages/db` (Drizzle, sin tablas), `packages/core`, `packages/ui` (tokens de marca + Button), `packages/sunat` (solo interfaz), PostgreSQL 18 en Docker, CI y Dependabot.
- Verificado: lint, typecheck, test (9 pruebas) y formato en verde; el ERP muestra "Base de datos: Conectada"; el worker arranca; `db:generate` y `db:migrate` funcionan.
- Entorno local listo: `.env` propio, base con `pnpm db:reset` y `pnpm test:e2e` en verde.
- Logo oficial en el ERP: componente `Logo` (`@aspire/ui/logo`) e íconos de pestaña (PR 2).
- Proyecto movido a `C:\dev\Aspire-ERP`: OneDrive se había llevado la carpeta Documentos a la nube. Fuera de OneDrive no se sincronizan `node_modules`, `.git` ni `.env`.
- `.gitignore` reforzado: certificados (`.pfx`, `.p12`, `.pem`, `.key`), credenciales y respaldos de base de datos nunca se suben.
- `docs/modelo-datos.md` aprobado: tiendas + almacén central, escalas por SKU, mismo precio en todas las tiendas, precios con IGV, una vendedora por venta, costos unitarios en 14,6, tabla `existencia` como resumen del kardex, fecha de nacimiento del cliente con consentimiento.

## Siguiente paso
1. Fusionar el PR 3 (`feat/db-modelo-datos`) en `main`.
2. Acceso según `docs/modulos/acceso.md`, en 4 entregas: **A. permisos en `core` — hecha** (rama `feat/acceso-permisos`, 210 pruebas en verde). **B. tablas y seed — hecha** (rama `feat/acceso-esquema`): migraciones 0000 (organización, usuarios de Better Auth, auditoría) y 0001 (auditoría solo inserción), `pnpm db:seed` y `db:seed:demo`, validación de RUC y series en `core`. **C. login — hecha** (rama `feat/acceso-login`): Better Auth 1.7.20 sin rutas HTTP, usuario o correo, bloqueo por intentos, sesión con inactividad, cambio obligatorio de contraseña, CSP con nonce, `pnpm db:crear-admin` y `db:seed:usuarios`; 10 pruebas e2e en verde (también contra la build de producción). D en dos partes: **D1 — hecha** (rama `feat/acceso-pantallas`): menú según permisos, usuarios (listar, crear, editar, restablecer contraseña, desactivar y reactivar, borrar PIN) y Mi cuenta con PIN; 16 pruebas e2e. Sigue **D2**: empresa, locales, cajas, series y auditoría.

## Decisiones abiertas (las toma Andrés)
- Proveedor de facturación electrónica (PSE/OSE): cotizar Nubefact y al menos una alternativa. Confirmar que cubra guía de remisión por API.
- Pasarela de pago para web y tienda (tarjeta + Yape/Plin). Antes de Fase 2.
- Régimen tributario definitivo y fecha de activación del RUC, con el contador.
- Tienda donde se hará el piloto.
- Aprobar la propuesta de colores del ERP en `docs/marca/marca.md` (sección "Aplicación en el ERP").

## Pendientes técnicos
- Logo en SVG: pedirlo al estudio; hoy se usan PNG recortados.
- Librería de aritmética decimal: se elige (con justificación) al empezar el catálogo.
- CSP con nonce: se agrega con la autenticación (paso 3).
- Usuarios de PostgreSQL con mínimo privilegio (app, migraciones, analytics): con la infraestructura del VPS.

## Problemas conocidos
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild viejo dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app; se resuelven cuando esas librerías se actualicen.
