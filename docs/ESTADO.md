# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-22 (C2c del POS: cliente, factura y pago con nota de crédito, PR apilado sobre la C2b)

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 7 (POS y caja por turno): spec, A, B1, B2, B3 y C1 en `main`; C2a (#59), C2b (#60, apilada sobre la C2a) y C2c (apilada sobre la C2b) en sus PR. La C2 va en tres entregas: C2a (vender y cobrar con ticket), C2b (descuentos, aprobaciones y «Por aprobar») y C2c (cliente, factura y nota de crédito).

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueos y límite por IP, sesión con inactividad, CSP con nonce, usuarios, PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo:** dinero con `decimal.js`, precios con escalas y listas, EAN-13 interno `29…`, productos por tallas × colores, carga por Excel y etiquetas en rollos de varias columnas.
- **Paso 5 — inventario, A a C4:** kardex con costo promedio y candado consultivo (ADR 0010), migraciones 0006–0007; Stock, Kardex y Valorización; Ajustes con aprobación de otra persona; Tomas con conteo ciego por zona, recuento e inventario inicial con costos por producto o SKU; escaneo con la cámara (ADR 0011, `barcode-detector` con `.wasm` servido por el ERP); el ERP se usa en celular (menú plegable). Transferencias con recepción ciega por otra persona, faltante en tránsito con ajuste por aprobar, sobrante con ajuste aparte y hoja A4 (`/hojas/transferencia/[id]`, no es la guía); migraciones 0008–0009. `pnpm test:integracion`, `pnpm db:seed:stock`.
- **Documentación:** `docs/adr/` (0001–0015) y convenciones en `CLAUDE.md`.
- **Paso 6 — compras, completo:** spec aprobada, roles `compras` y `gerente` (migración 0010), reglas puras en `packages/core/src/compras`, migración 0011 (proveedores, montos de liberación, candados), servicios de orden, liberación y recepción con su ingreso al kardex (`ingresarCompraEn`) y servicio de la factura del proveedor (cuadre, percepción, diferencias de costo y cantidad; el contador no ve líneas por SKU de la recepción). Pantallas: proveedores, montos de liberación, órdenes de compra, «Por liberar» y hoja A4 de la orden. C2a: «Por recibir», «Recibir orden» ciega para celular, «Recepción registrada» y etiquetas desde la recepción (`/catalogo/etiquetas?recepcion=<id>`). C2b: «Compra sin orden» y «Recepciones» con filtros y detalle. C3: «Facturas de proveedor» (lista, registrar en tres pasos, detalle y anular), «Diferencias de costo» y «Último costo».
- **Paso 7 — POS:** spec aprobada (`docs/modulos/pos.md`, cuatro rondas de revisión). Entrega A: `packages/core/src/ventas` y `caja` (montos con descuento y redondeo a S/ 0.10, topes y aprobadores, bajo costo, pagos y vuelto, devolución con saldo, nota de crédito, arqueo), PIN con bloqueo y precios en múltiplos de S/ 0.10. B1: tablas, triggers de inmutables y seed (migraciones 0012–0014; lo agregado, en `modelo-datos.md`, sección 9). B2: servicios de equipo, turno, PIN, aprobaciones y venta con kardex y correlativo, todo o nada. B3 (PR #48): devolución con nota de crédito, pago con su saldo (una nota por venta), anulación con PIN de otra persona y corrección del medio de pago. C1 (PR #50): `/caja` con vincular y desvincular equipo, abrir turno con el fondo, movimientos de caja, equipos por caja en Maestros → Locales y selector de tienda activa en la barra del ERP. C2a (rama `feat/pos-venta-cobro`): `/caja/vender` con lector (escanear de nuevo suma), cantidad, stock, «Atendió», F4 y Esc; cobro con varios medios, billetes rápidos y vuelto calculado con `validarPagos`; ticket de 80 mm en `/hojas/ticket/[id]` con «SIN VALOR TRIBUTARIO» y la política en borrador; el carrito sobrevive a la sesión vencida (`sessionStorage`). Servicios `cotizarVenta`, `buscarParaVender`, `listarQuienesAtienden` y `leerTicket`. C2b (rama `feat/pos-venta-descuentos`): descuento por línea (F3) y sobre el total (F6) con vista previa, aprobación con PIN eligiendo a quien aprueba o solicitud al admin con espera en la caja, y «Por aprobar» (`/ventas/por-aprobar`) para el celular del admin; aprobaciones de varias líneas con un solo PIN y `listarAprobadores` (puntos 32–36 de `pos.md`). C2c (rama `feat/pos-venta-cliente`): módulo `clientes` en `core` (buscar por documento exacto y registro rápido con `clientes.gestionar`; la caja no recibe teléfono ni correo), F2 «Cliente» con registro en el mismo diálogo, boleta o factura (con RUC pasa a factura), aviso de S/ 700 que bloquea el cobro, F4 que espera la cotización en lugar de perderse, pago con nota de crédito entera en el cobro y su número en el ticket (puntos 37–40 de `pos.md`).
- **Trabajo en paralelo** (ADR 0012 y 0013, PR #51 y #54): cada sesión con su worktree, su base `aspire_wt<n>` y su puerto `300<n>` (`pnpm worktree:preparar <n>` y `worktree:borrar-base <n>`); las e2e corren de una sesión a la vez y el turno lo da la coordinadora; Prettier y ESLint ignoran `.claude/worktrees/`.
- **Primera tanda en paralelo:** `listarPorLiberar` con un número fijo de consultas (#52; de 4–28 s a ~0.4 s con 235 compras), el login vuelve a la página de `?desde=` validada con `rutaDestinoSegura` en `core` (#55) y la lista de copias de Etiquetas en tarjetas en celular (#53).
- **E2e más rápidas** (PR #57 y #58, ADR 0014 y 0015): corren contra el build de producción en el puerto `PORT` + 100, sin reutilizar servidores; `ingresarComo` reutiliza la sesión de cada rol (en memoria, por worker) y los productos y proveedores de prueba se crean con `core`. De 6.2 min con un fallo a 2.0 y 1.8 min, 81/81 dos veces seguidas, y de ~123 ingresos por pantalla a 30. Se corrigió una carrera de `caja.spec.ts`.
- **Pruebas** (rama de la C2c): 963 unitarias en `core`, 10 en `db`, 3 del ERP y 2 de `ui`; integración 175/175; e2e 92/92 dos veces seguidas (2.1 y 2.1 min, con `pnpm dev` de otra sesión encendido al lado).

## Siguiente paso
1. Fusionar la C2a (#59), la C2b (#60) y la C2c, en ese orden. Después C3 (ventas del turno, anulación y devolución; la nota de crédito impresa con un código que el cobro pueda escanear) y C4 (cierre con arqueo; contar solo los pagos sin `reemplazado_en`).
2. **Con el contador** (pregunta 13 de `pos.md`): saldo de nota de crédito vencido, cambio de talla con nota de crédito + venta nueva, texto de la política del ticket (hoy un borrador en `POLITICA_TICKET`) y plazo de la devolución por falla. También: ¿le sirve la lista de facturas de proveedor para el registro de compras? y el costo de las compras sin factura.
3. **Probar con Andrés:** la cámara en un Android y un iPhone (EAN-13 internos y de fábrica, Code 128, buena y mala luz; necesita HTTPS en local, ver `CLAUDE.md`) y la Xprinter con su rollo (fila de prueba desde Empresa, margen y separación, que el lector lea el código, 22 caracteres por línea).
4. Costos del inventario inicial por Excel (la spec lo permite; hoy solo por pantalla).
5. **Fotos de producto:** su sección en `docs/modulos/catalogo.md`, aprobada antes de programar.

## Pendientes que no se olvidan
- Asignar una lista de precios a un cliente: con el módulo de clientes.
- Guía de remisión electrónica de las transferencias (motivo 04): con la facturación (paso 8); desde entonces será obligatoria para enviar.
- Andrés debe crear su propio usuario admin desde Usuarios (en local ya hay admins demo).
- Los PR de C4 (#31), B1, B3 (#37), C1a (#38), C1b (#39), C2a (#40), C2b (#41) C3 (#42) y #51 se fusionaron con *merge commit*, no con squash: revisar el botón por defecto en GitHub.
- Compras de más de S/ 5,000 creadas por operaciones o por el admin: hoy se pueden enviar a liberación aunque no haya tres personas para liberarlas (tabla de la sección 5 de `compras.md`). Decidir si se avisa al enviar.

## Decisiones abiertas (las toma Andrés)
- Proveedor de facturación electrónica (PSE/OSE): cotizar Nubefact y al menos una alternativa; confirmar guía de remisión por API.
- Pasarela de pago para web y tienda (tarjeta + Yape/Plin). Antes de Fase 2.
- Régimen tributario definitivo y fecha de activación del RUC, con el contador.
- Tienda donde se hará el piloto.
- B3: una sola nota de crédito por venta (¿Andrés quiere varias?).
- Aprobar la propuesta de colores del ERP en `docs/marca/marca.md` (sección "Aplicación en el ERP").

## Pendientes técnicos
- Logo en SVG: pedirlo al estudio; hoy se usan PNG recortados.
- PostgreSQL en la CI para pruebas de integración y e2e (hoy solo locales).
- Usuarios de PostgreSQL con mínimo privilegio (app, migraciones, analytics): con la infraestructura del VPS.
- Propuestas de la revisión del 2026-11-22, en pausa por decisión de Andrés: bases de prueba desechables (`<base>_e2e` y `<base>_integracion`, copiadas de una plantilla que se rehace cuando cambian las migraciones o los seeds) y un job de la CI con PostgreSQL, integración, `next build` y e2e. En seguridad: una marca de «base de producción» que revisen los comandos de prueba (hoy solo `NODE_ENV`), hash de relleno en el login para no delatar usuarios por el tiempo de respuesta, snapshot de las exportaciones de `core` y acciones de la CI fijadas por SHA.

## Problemas conocidos
- **E2e inestables en Windows de vez en cuando** (2026-11-22): con `next dev`, el servidor se cayó alguna vez (código `0xC0000409`) y lanzaba errores de stream. Con el build de producción (ADR 0014) no se ha visto en seis corridas (una parcial). Si una corrida falla, repetirla y anotar si vuelve a pasar.
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app.
