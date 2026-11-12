# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-12

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 4 (catálogo, `docs/modulos/catalogo.md`): entregas A, B, C1 y C2 en `main`; D1 (reglas del Excel en `core`) y D2 (pantalla del Excel) en revisión. Falta E (etiquetas).

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueo por usuario y límite por IP (20 fallos), sesión con inactividad, CSP con nonce, usuarios, Mi cuenta con PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo, A a C2:** `core/dinero` (`decimal.js`), elección de precio con escalas y lista del cliente (gana el menor), EAN-13 y código interno `29…`; tablas con precio inmutable (migraciones 0002–0004); productos por tallas × colores, códigos de barras, búsqueda, categorías, marcas, tallas y colores; precios por SKU con historial, listas especiales y cambio masivo.
- **Documentación:** decisiones técnicas en `docs/adr/` (0001–0009) y convenciones de trabajo en `CLAUDE.md`.
- **Pruebas:** 396 unitarias y 36 e2e en verde (con D1 y D2).

## En revisión
- **D1** (PR 17, `feat/catalogo-importar-excel-core`): lectura de la hoja y vista previa como funciones puras, servicio que vuelve a validar y carga todo o nada, y cambios de la spec del 2026-11-11.
- **D2** (apilado sobre D1, `feat/catalogo-importar-excel-pantalla`): `/catalogo/productos/importar` con plantilla (hoja «Productos» vacía + hoja «Ayuda» con ejemplo y valores válidos), subida, vista previa y confirmación; `read-excel-file` y `write-excel-file`; 4 e2e nuevos.

## Siguiente paso
1. Fusionar D1 y luego D2, en orden.
2. Andrés confirma la plantilla con la fila de ejemplo en la hoja «Ayuda» (la spec decía "una fila de ejemplo", sin decir dónde).
3. **Entrega E:** etiquetas para la Xprinter XP-TT426B (`bwip-js`); probar con Andrés y sus rollos reales para fijar el tamaño.
4. Luego, paso 5 del roadmap: inventario y kardex (spec primero).

## Pendientes que no se olvidan
- Recuento de inventario: va en el paso 5 como toma de inventario con ajuste por kardex (quizá con carga por lector o Excel); no por la importación del catálogo.
- Login: ignora `?desde=` y siempre manda al inicio.
- Tienda activa (selector) y verificación del PIN con bloqueo: con el POS (paso 7).
- Asignar una lista de precios a un cliente: con el módulo de clientes.
- Andrés debe crear su propio usuario admin desde Usuarios (en local ya hay admins demo); la contraseña que se vio en pantalla no se usa.

## Decisiones abiertas (las toma Andrés)
- Proveedor de facturación electrónica (PSE/OSE): cotizar Nubefact y al menos una alternativa; confirmar guía de remisión por API.
- Pasarela de pago para web y tienda (tarjeta + Yape/Plin). Antes de Fase 2.
- Régimen tributario definitivo y fecha de activación del RUC, con el contador.
- Tienda donde se hará el piloto.
- Aprobar la propuesta de colores del ERP en `docs/marca/marca.md` (sección "Aplicación en el ERP").

## Pendientes técnicos
- Logo en SVG: pedirlo al estudio; hoy se usan PNG recortados.
- PostgreSQL en la CI para pruebas de integración y e2e (hoy solo e2e local).
- Usuarios de PostgreSQL con mínimo privilegio (app, migraciones, analytics): con la infraestructura del VPS.

## Problemas conocidos
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app.
