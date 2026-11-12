# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-12

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 4 (catálogo, `docs/modulos/catalogo.md`): entregas A a D2 en `main`; E1, E2 y E3 (etiquetas) en revisión. Con ellas se cierra el paso 4, salvo calibrar en la Xprinter.

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueo por usuario y límite por IP (20 fallos), sesión con inactividad, CSP con nonce, usuarios, Mi cuenta con PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo, A a D2:** `core/dinero` (`decimal.js`), elección de precio con escalas y lista del cliente (gana el menor), EAN-13 y código interno `29…`; tablas con precio inmutable (migraciones 0002–0004); productos por tallas × colores, códigos de barras, búsqueda, categorías, marcas, tallas y colores; precios por SKU con historial, listas especiales y cambio masivo; carga masiva por Excel (plantilla con hoja de ayuda, vista previa con errores por fila, todo o nada; lo existente se omite y los colores nuevos se agregan).
- **Documentación:** decisiones técnicas en `docs/adr/` (0001–0009) y convenciones de trabajo en `CLAUDE.md`.
- **Pruebas:** 446 unitarias y 41 e2e en verde (con E1, E2 y E3).

## En revisión
- **E1** (`feat/catalogo-etiquetas-core`, apilado sobre el PR 19 de este estado): `armarEtiquetas` y nombre corto como funciones puras (29 pruebas), `prepararEtiquetas` y tamaño del rollo en Empresa. Nombre corto = nombre recortado (decisión 11, 2026-11-12).
- **E2** (`feat/catalogo-etiquetas-pantalla`, apilado sobre E1): menú «Etiquetas» (`/catalogo/etiquetas`: búsqueda o escaneo, copias), botón en la ficha, página de impresión `/etiquetas/imprimir` (una página por etiqueta del tamaño del rollo, código con `bwip-js`), tamaño y etiqueta de prueba en Empresa; 5 e2e nuevos.
- **E3** (`feat/catalogo-etiquetas-rollo`, apilado sobre E2): rollos de varias columnas (decisión 12: el de Aspire trae 2 × 50 × 38 mm en 110 mm). Columnas, margen y separación en Empresa (migración 0005), impresión por filas y fila de prueba.

## Siguiente paso
1. Fusionar en orden: PR 19, E1, E2 y E3.
2. **Calibrar con Andrés** en la Xprinter XP-TT426B y sus rollos: fila de prueba desde Empresa con su rollo (50 × 38, 2 columnas; medir margen y separación), papel del driver de 110 × 38, revisar que el lector lea el código y si caben más o menos de 22 caracteres por línea (`capacidadNombre` en `core`).
3. Luego, paso 5 del roadmap: inventario y kardex (spec primero).

## Pendientes que no se olvidan
- Recuento de inventario (paso 5): toma de inventario con conteo ciego por zona, escaneando con lector o celular, recuento de diferencias y ajuste aprobado por kardex; también conteos cíclicos. No va por la importación del catálogo.
- Fotos de producto: en la spec del paso 5 se decide si entra una versión mínima (por producto y color, miniatura en búsqueda, conteo, ficha y POS). El catálogo web sigue en Fase 2. Hoy la spec del catálogo las deja fuera de la V1.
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
