# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-11

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 3 (acceso) cerrado en `main`. Paso 4 (catálogo): spec **aprobada**.

## Hecho
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo en el ERP.
- **Paso 2:** `docs/modelo-datos.md` aprobado (tiendas + almacén central, precios con IGV, costos en 14,6, tabla `existencia`).
- **Paso 3, en `main` (PR 4 a 7):** permisos en `core` (`autorizar`, separación de funciones), tablas y migraciones 0000–0001, seed base y demo, login con Better Auth (sin rutas HTTP, bloqueo por intentos, sesión con inactividad, CSP con nonce), comandos `db:crear-admin` y `db:seed:usuarios`.
- **Paso 3, pantallas (PR 8 y 9):** menú según permisos, usuarios, Mi cuenta con PIN, empresa, locales, cajas, series SUNAT y auditoría.
- Pruebas: 315 unitarias y 32 e2e en verde. Playwright: 2 workers, 10 s por comprobación y 60 s por prueba (el servidor de desarrollo es lento con más carga).

## Siguiente paso
1. Pendiente del paso 3: el login ignora `?desde=` y siempre manda al inicio; selector de tienda activa cuando lo pida el POS; verificación del PIN con bloqueo (se hace con el POS, paso 7).
2. Paso 4 del roadmap, en 5 entregas: **A. reglas en `core` — hecha** (rama `feat/catalogo-reglas`): `core/dinero` sobre `decimal.js`, `elegirPrecio`, `validarEscalas`, `aplicarPorcentaje`, EAN-13 y código interno `29…`, código de SKU. **B. tablas y seed — hecha** (rama `feat/catalogo-esquema`): migraciones 0002 a 0004, precio inmutable por trigger, seed de tallas, colores y lista base (también en producción) y categorías y marcas demo. **C1 — hecha** (rama `feat/catalogo-productos`): productos por tallas × colores, SKUs, códigos de barras (EAN y generados), búsqueda, categorías, marcas, tallas y colores, y el servicio de precios con historial. **C2 — hecha** (rama `feat/catalogo-precios`): Precios por producto (escalas por SKU o para todos, historial), listas especiales y cambio masivo con vista previa y redondeo a .90. Siguen D (Excel) y E (etiquetas).

## Decisiones abiertas (las toma Andrés)
- Proveedor de facturación electrónica (PSE/OSE): cotizar Nubefact y al menos una alternativa. Confirmar que cubra guía de remisión por API.
- Pasarela de pago para web y tienda (tarjeta + Yape/Plin). Antes de Fase 2.
- Régimen tributario definitivo y fecha de activación del RUC, con el contador.
- Tienda donde se hará el piloto.
- Aprobar la propuesta de colores del ERP en `docs/marca/marca.md` (sección "Aplicación en el ERP").

## Pendientes técnicos
- Logo en SVG: pedirlo al estudio; hoy se usan PNG recortados.
- Librería de aritmética decimal: se elige (con justificación) al empezar el catálogo.
- Pruebas de integración contra la base (hoy solo e2e local; la CI no tiene PostgreSQL).
- Usuarios de PostgreSQL con mínimo privilegio (app, migraciones, analytics): con la infraestructura del VPS.

## Problemas conocidos
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild viejo dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app; se resuelven cuando esas librerías se actualicen.
