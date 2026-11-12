# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-12

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 5 (inventario, `docs/modulos/inventario.md`): spec aprobada el 2026-11-12; entregas A (reglas puras) y B (tablas y servicio de kardex) en revisión. Siguen las pantallas (C1 a C4).

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueo por usuario y límite por IP (20 fallos), sesión con inactividad, CSP con nonce, usuarios, Mi cuenta con PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo, A a E3:** `core/dinero` (`decimal.js`), elección de precio con escalas y lista del cliente (gana el menor), EAN-13 y código interno `29…`; tablas con precio inmutable (migraciones 0002–0004); productos por tallas × colores, códigos de barras, búsqueda, categorías, marcas, tallas y colores; precios por SKU con historial, listas especiales y cambio masivo; carga masiva por Excel (plantilla con hoja de ayuda, vista previa con errores por fila, todo o nada; lo existente se omite y los colores nuevos se agregan); etiquetas en rollos de varias columnas (migración 0005).
- **Documentación:** decisiones técnicas en `docs/adr/` (0001–0010; la 0010 está propuesta) y convenciones de trabajo en `CLAUDE.md`.
- **Pruebas:** 530 unitarias, 11 de integración y 41 e2e en verde (con las entregas A y B de inventario).

## En revisión
- **Spec de inventario** (`docs/inventario-spec`): conteo ciego por zona con recuento, inventario inicial por conteo físico con costo por producto o SKU (costo estimado marcado si no se conoce), transferencias con recepción ciega y faltante «por resolver», cámara en Android y iPhone. Cambios al modelo en `docs/modelo-datos.md`, sección 7.
- **Entrega A** (`feat/inventario-core`, apilada sobre la spec): `core/inventario` con funciones puras y 89 pruebas: `aplicarMovimiento` (costo promedio con 6 decimales sobre el promedio guardado, stock insuficiente), `resolverCostoIngreso`, `ordenDeBloqueo`, ajustes manuales y su aprobación, costos del inventario inicial, envío y recepción ciega de transferencias, y tomas (apertura, alcance, lecturas, cierre del conteo y recuento). Precisiones aprobadas: alcance cíclico por categoría o marca, sin recuento en la toma inicial, tope de 999 por lectura, costo 0 solo fuera del inventario inicial, recepción vacía rechazada, tránsito sale a su propio promedio.

- **Entrega B** (`feat/inventario-tablas`, apilada sobre A): migraciones 0006 (tablas de kardex, existencia, ajustes, transferencias y tomas) y 0007 (kardex de solo inserción); servicio de kardex (`bloquearExistencias` con candado consultivo y `FOR UPDATE`, `registrarMovimientos`); crear, aprobar y rechazar ajustes con auditoría; `pnpm test:integracion` (11 pruebas: concurrencia, existencia = suma del kardex, triggers y CHECK); `pnpm db:seed:stock` (3 productos demo con stock en CEN, TDA1 y TDA2). ADR 0010 propuesta.

## Siguiente paso
1. Fusionar en orden: spec de inventario, entrega A y entrega B. Aprobar la ADR 0010.
2. **C1 del paso 5:** pantallas de stock por SKU, kardex y valorización.
3. **Fotos de producto:** redactar su sección en `docs/modulos/catalogo.md` (almacenamiento, miniaturas, borrar metadatos como el GPS, CSP) y aprobarla antes de programar. Es una entrega aparte del catálogo, no del inventario.
4. **Calibrar con Andrés** la Xprinter XP-TT426B: fila de prueba desde Empresa con su rollo (50 × 38, 2 columnas; medir margen y separación), papel del driver de 110 × 38, que el lector lea el código y si caben más o menos de 22 caracteres por línea (`capacidadNombre` en `core`).

## Pendientes que no se olvidan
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
