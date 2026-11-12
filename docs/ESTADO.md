# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-12

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 5 (inventario, `docs/modulos/inventario.md`): spec, entregas A (reglas puras) y B (tablas y servicio de kardex) en `main`; C1 (stock, kardex y valorización), C2 (ajustes), C3a (tomas e inventario inicial) y C3b (cámara) en revisión. Sigue C4 (transferencias).

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueo por usuario y límite por IP (20 fallos), sesión con inactividad, CSP con nonce, usuarios, Mi cuenta con PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo, A a E3:** `core/dinero` (`decimal.js`), elección de precio con escalas y lista del cliente (gana el menor), EAN-13 y código interno `29…`; tablas con precio inmutable (migraciones 0002–0004); productos por tallas × colores, códigos de barras, búsqueda, categorías, marcas, tallas y colores; precios por SKU con historial, listas especiales y cambio masivo; carga masiva por Excel (plantilla con hoja de ayuda, vista previa con errores por fila, todo o nada; lo existente se omite y los colores nuevos se agregan); etiquetas en rollos de varias columnas (migración 0005).
- **Paso 5 — inventario, A y B:** reglas puras de kardex, costo promedio, ajustes, transferencias y tomas (89 pruebas); migraciones 0006 y 0007 (kardex de solo inserción); servicio de kardex con candado consultivo y `FOR UPDATE` (ADR 0010); crear, aprobar y rechazar ajustes; `pnpm test:integracion`; `pnpm db:seed:stock`.
- **Documentación:** decisiones técnicas en `docs/adr/` (0001–0010) y convenciones de trabajo en `CLAUDE.md`.
- **Pruebas:** 539 unitarias (538 en core y 1 en el ERP), 21 de integración y 50 e2e en verde (con C1 a C3b).

## En revisión
- **C1** (`feat/inventario-consultas`): menú «Stock» (por SKU y almacén; columnas solo de los almacenes con stock y el propio; la vendedora ve todas las tiendas, solo cantidades), «Kardex» (por SKU y almacén, con documento de origen y saldo anterior; costos solo con `costos.ver`) y «Valorización» (por almacén a una fecha, detalle por SKU con costo estimado marcado; solo admin y operaciones). Consultas en `core/inventario/consultas.ts`, `valorizar` pura (3 pruebas), 6 de integración y 3 e2e. Ayuda `cargarStockDePrueba` para e2e (se niega en producción).
- **C2** (`feat/inventario-ajustes`, apilada sobre C1): menú «Ajustes» (`inventario.ajustar`): lista con pendientes por defecto y «Te toca revisarlo»; nuevo ajuste (merma, dañado, robo u otro; buscar o escanear SKUs; en «otro», sale o entra y observación obligatoria); detalle con stock de ahora, diferencia y lo que queda, efecto en soles solo con `costos.ver`; aprobar o rechazar con motivo, solo otra persona (admin u operaciones). La encargada solo ve los de su tienda. Consultas en `core/inventario/consultas-ajustes.ts`; 1 prueba de integración y 3 e2e.
- **C3a** (`feat/inventario-tomas`, apilada sobre C2): menú «Tomas de inventario» (`inventario.contar`). Abrir toma (completa, cíclica con alcance por categorías o marcas, o inicial; zonas una por línea); contar por zona en celular (lector o teclado, cantidad escrita hasta 999, pitido, borrar la última propia, «Terminé esta zona»); nadie ve el stock del sistema hasta cerrar; cerrar el conteo manda a recuento lo que no cuadra o se movió; cerrar la toma genera el ajuste (conteo o inventario inicial) que aprueba otra persona. Costos del inventario inicial por producto con corrección por SKU y marca de estimado (solo `costos.ver`). El layout del ERP ahora sirve en celular (menú plegable). Servicio y consultas en `core/inventario/servicio-tomas.ts` y `consultas-tomas.ts`; 3 pruebas de integración y 3 e2e. Ayuda `crearLocalDePrueba` (se niega en producción).
- **C3b** (`feat/inventario-camara`, apilada sobre C3a; ADR 0011 en el PR 29): botón «Usar cámara» en el conteo. Usa el `BarcodeDetector` nativo si trae EAN-13 y Code 128 (Chrome en Android); si no, carga `barcode-detector` con el `.wasm` que copia `apps/erp/scripts/copiar-zxing.mjs` a `public/zxing/` (fuera de git y del proxy). CSP con `'wasm-unsafe-eval'` y `camera=(self)`. El mismo código no suma dos veces mientras siga en cuadro (`procesarDeteccion`, 5 pruebas). Prueba del SHA-256 del `.wasm`. **Sin probar en un celular real.**

## Siguiente paso
1. Fusionar la ADR 0011 (PR 29) y, en orden, C1, C2, C3a y C3b.
2. **Probar la cámara con Andrés** en un Android y un iPhone: leer etiquetas EAN-13 internas y de fábrica y un Code 128, con buena y mala luz. Necesita HTTPS en local (ver `CLAUDE.md`).
3. **C4 del paso 5:** transferencias (envío, recepción ciega, faltante por resolver, hoja de transferencia).
4. Costos del inventario inicial por Excel (la spec lo permite; hoy solo por pantalla).
5. **Fotos de producto:** redactar su sección en `docs/modulos/catalogo.md` (almacenamiento, miniaturas, borrar metadatos como el GPS, CSP) y aprobarla antes de programar. Es una entrega aparte del catálogo, no del inventario.
6. **Calibrar con Andrés** la Xprinter XP-TT426B: fila de prueba desde Empresa con su rollo (50 × 38, 2 columnas; medir margen y separación), papel del driver de 110 × 38, que el lector lea el código y si caben más o menos de 22 caracteres por línea (`capacidadNombre` en `core`).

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
