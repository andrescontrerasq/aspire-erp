# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-14

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 6 (compras locales): spec, entregas A0 a C1b en `main`. La C2 se partió en dos: **C2a (recibir contra una orden y etiquetas) en revisión**. Siguen la C2b (compra sin orden y consulta de recepciones) y la C3 (facturas y consultas).

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueos y límite por IP, sesión con inactividad, CSP con nonce, usuarios, PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo:** dinero con `decimal.js`, precios con escalas y listas, EAN-13 interno `29…`, productos por tallas × colores, carga por Excel y etiquetas en rollos de varias columnas.
- **Paso 5 — inventario, A a C4:** kardex con costo promedio y candado consultivo (ADR 0010), migraciones 0006–0007; Stock, Kardex y Valorización; Ajustes con aprobación de otra persona; Tomas con conteo ciego por zona, recuento e inventario inicial con costos por producto o SKU; escaneo con la cámara (ADR 0011, `barcode-detector` con `.wasm` servido por el ERP); el ERP se usa en celular (menú plegable). Transferencias con recepción ciega por otra persona, faltante en tránsito con ajuste por aprobar, sobrante con ajuste aparte y hoja A4 (`/hojas/transferencia/[id]`, no es la guía); migraciones 0008–0009. `pnpm test:integracion`, `pnpm db:seed:stock`.
- **Documentación:** `docs/adr/` (0001–0011) y convenciones en `CLAUDE.md`.
- **Paso 6 — compras, hasta la C1b:** spec aprobada, roles `compras` y `gerente` (migración 0010), reglas puras en `packages/core/src/compras`, migración 0011 (proveedores, montos de liberación, candados), servicios de orden, liberación y recepción con su ingreso al kardex (`ingresarCompraEn`) y servicio de la factura del proveedor (cuadre, percepción, diferencias de costo y cantidad; el contador no ve líneas por SKU de la recepción). Pantallas: proveedores, montos de liberación, órdenes de compra, «Por liberar» y hoja A4 de la orden.
- **Pruebas:** 803 unitarias en `core`, 99 de integración, 3 unitarias del ERP y 69 e2e en verde (con la C2a; e2e dos veces seguidas).

## En revisión
- **C2a de compras** (`feat/compras-recepciones-orden`), sin migración:
  - Pantallas: Compras → «Por recibir» (órdenes emitidas o recibidas en parte de los locales donde se puede recibir), «Recibir orden» ciega y para celular (escaneo, búsqueda o «+1» desde los productos de la orden, sin cantidades ni costos; guía del proveedor) y «Recepción registrada» (lo que entró, el estado de la orden y lo que no entró). Botón «Recibir» en el detalle de la orden.
  - Etiquetas: `/catalogo/etiquetas?recepcion=<id>` carga una copia por unidad que entró (hasta 100 por SKU, el tope de una impresión).
  - `core`: `listarOrdenesPorRecibir` (`compras.recibir`), `obtenerRecepcionParaEtiquetas` (`etiquetas.imprimir` en el local; solo ya ingresadas), `notaLoQueNoEntro` (lo de más o fuera de la orden queda en la observación de la recepción), `leerPreciosBase` del catálogo y talla y color en `obtenerOrdenParaRecibir`.
  - `ListaEscaneo` pasó a `componentes/` (la usan transferencias y compras); en celular ya no corre la página.

## Siguiente paso
1. Fusionar la C2a. El costo de las compras sin factura conviene confirmarlo con el contador.
2. C2b: compra sin orden (formulario), lista y detalle de recepciones con liberar o rechazar (la compra sin orden de «Por liberar» aún no tiene enlace) y su e2e de S/ 800. Luego la C3 (facturas de proveedor y consultas, con el e2e del contador y la encargada).
3. **Probar con Andrés:** la cámara en un Android y un iPhone (EAN-13 internos y de fábrica, Code 128, buena y mala luz; necesita HTTPS en local, ver `CLAUDE.md`) y la Xprinter con su rollo (fila de prueba desde Empresa, margen y separación, que el lector lea el código, 22 caracteres por línea).
4. Costos del inventario inicial por Excel (la spec lo permite; hoy solo por pantalla).
5. **Fotos de producto:** su sección en `docs/modulos/catalogo.md`, aprobada antes de programar.

## Pendientes que no se olvidan
- Login: ignora `?desde=` y siempre manda al inicio.
- Tienda activa (selector) y verificación del PIN con bloqueo: con el POS (paso 7).
- Asignar una lista de precios a un cliente: con el módulo de clientes.
- Devolución: que vuelva a entrar al costo de la venta original (sugerido al revisar las pruebas del paso 5): decidir en la spec del POS.
- Guía de remisión electrónica de las transferencias (motivo 04): con la facturación (paso 8); desde entonces será obligatoria para enviar.
- Andrés debe crear su propio usuario admin desde Usuarios (en local ya hay admins demo).
- Los PR de C4 (#31), B1, B3 (#37), C1a (#38) y C1b (#39) se fusionaron con *merge commit*, no con squash: revisar el botón por defecto en GitHub.
- La pantalla de Etiquetas se ve apretada en celular (la tabla de copias); hoy se imprime desde la PC de la Xprinter.
- `pnpm test:e2e` con un `pnpm dev` ya encendido falla en masa por el límite de ingresos por IP (en memoria, 20 fallos en 15 min): corre las e2e con el servidor apagado para que Playwright levante uno limpio.
- Compras de más de S/ 5,000 creadas por operaciones o por el admin: hoy se pueden enviar a liberación aunque no haya tres personas para liberarlas (tabla de la sección 5 de `compras.md`). Decidir si se avisa al enviar.

## Decisiones abiertas (las toma Andrés)
- Proveedor de facturación electrónica (PSE/OSE): cotizar Nubefact y al menos una alternativa; confirmar guía de remisión por API.
- Pasarela de pago para web y tienda (tarjeta + Yape/Plin). Antes de Fase 2.
- Régimen tributario definitivo y fecha de activación del RUC, con el contador.
- Tienda donde se hará el piloto.
- Aprobar la propuesta de colores del ERP en `docs/marca/marca.md` (sección "Aplicación en el ERP").

## Pendientes técnicos
- Logo en SVG: pedirlo al estudio; hoy se usan PNG recortados.
- PostgreSQL en la CI para pruebas de integración y e2e (hoy solo locales).
- Usuarios de PostgreSQL con mínimo privilegio (app, migraciones, analytics): con la infraestructura del VPS.

## Problemas conocidos
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app.
