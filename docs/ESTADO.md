# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-27 (paso 8: D3, spec de pantallas, E1 y E2a fusionadas, #96 a #99; sigue la E2b)

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 8 (facturación SUNAT vía Nubefact, `docs/modulos/facturacion.md`), en `main` de la spec (#91) a la E2a (#99):
- **B** (#92): reglas puras en `packages/core/src/facturacion`.
- **C** (#93): contrato `ProveedorComprobantes`, adaptador Nubefact y el doble `@aspire/sunat/falso`.
- **D1–D2** (#94, #95; migraciones 0020 y 0021): `envio_sunat`, `procesarComprobante` y conciliación.
- **D3** (#96): el comprobante sin terminar es la bandeja de salida; cola `emitir_comprobante` `stately` en `apps/worker`, revisión cada minuto, cobro con tope de 5 s y **`FACTURACION_DESDE` obligatoria**.
- **Spec de pantallas** (#97, sección 8).
- **E1** (#98): ticket con QR y hash, estado SUNAT en «Ventas del turno» y correo al cobrar.
- **E2a** (#99): «Comprobantes» (`/ventas/comprobantes`), con lista, detalle e intentos, y «Reintentar» para admin y contador, auditado.

El POS (paso 7) está completo en `main`.

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueos y límite por IP, sesión con inactividad, CSP con nonce, usuarios, PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo:** dinero con `decimal.js`, precios con escalas y listas, EAN-13 interno `29…`, productos por tallas × colores, carga por Excel y etiquetas en rollos de varias columnas.
- **Paso 5 — inventario, A a C4:** kardex con costo promedio y candado consultivo (ADR 0010), migraciones 0006–0007; Stock, Kardex y Valorización; Ajustes con aprobación de otra persona; Tomas con conteo ciego por zona, recuento e inventario inicial con costos por producto o SKU; escaneo con la cámara (ADR 0011, `barcode-detector` con `.wasm` servido por el ERP); el ERP se usa en celular (menú plegable). Transferencias con recepción ciega por otra persona, faltante en tránsito con ajuste por aprobar, sobrante con ajuste aparte y hoja A4 (`/hojas/transferencia/[id]`, no es la guía); migraciones 0008–0009. `pnpm test:integracion`, `pnpm db:seed:stock`.
- **Documentación:** `docs/adr/` (0001–0015) y convenciones en `CLAUDE.md`.
- **Paso 6 — compras, completo:** spec aprobada, roles `compras` y `gerente` (migración 0010), reglas puras en `packages/core/src/compras`, migración 0011 (proveedores, montos de liberación, candados), servicios de orden, liberación y recepción con su ingreso al kardex (`ingresarCompraEn`) y servicio de la factura del proveedor (cuadre, percepción, diferencias de costo y cantidad; el contador no ve líneas por SKU de la recepción). Pantallas: proveedores, montos de liberación, órdenes de compra, «Por liberar» y hoja A4 de la orden. C2a: «Por recibir», «Recibir orden» ciega para celular, «Recepción registrada» y etiquetas desde la recepción (`/catalogo/etiquetas?recepcion=<id>`). C2b: «Compra sin orden» y «Recepciones» con filtros y detalle. C3: «Facturas de proveedor» (lista, registrar en tres pasos, detalle y anular), «Diferencias de costo» y «Último costo».
- **Paso 7 — POS** (`docs/modulos/pos.md`, once rondas de revisión; lo de cada entrega, en sus secciones «Agregado al implementar»): A, reglas puras con TDD (montos, topes, bajo costo, pagos, devolución, nota de crédito, arqueo, PIN); B1–B3, tablas (migraciones 0012–0014), servicios de turno, venta con kardex y correlativo, aprobaciones, anulación, corrección del pago y devolución; C1, `/caja` (vincular equipo, abrir turno, movimientos) y tienda activa; C2a, `/caja/vender` con lector, cobro y ticket de 80 mm; C2b, descuentos (F3, F6) con PIN o «Por aprobar» (`/ventas/por-aprobar`); C2c, cliente (F2), boleta o factura y pago con nota de crédito.
- **Fusionadas con squash (#62 a #66):** C3a (#62) «Ventas del turno» (`/caja/ventas`: ticket de nuevo, anular y corregir el pago con PIN; Code 128 en el ticket). C3b (#63) «Devolución» (`/caja/devolucion`, la vendedora con el PIN de la encargada), nota de crédito impresa (`/hojas/nota-credito/[id]`) y cambio de talla; el lector de la venta reconoce una nota. C4a (#64) «Cerrar turno» (`/caja/cerrar`): arqueo ciego que dice el medio con diferencia sin el monto, `cerrarTurno` con candado exclusivo del turno (solo pagos sin `reemplazado_en`), reporte de cierre (`/hojas/cierre/[turnoId]`), retiro a bóveda = contado − `fondo_queda` y «Terminar» que cierra la sesión (puntos 45–49). C4b (#65) «Turnos» (`/ventas/turnos`, `listarTurnos` en `core`; el reporte de cierre se reimprime desde ahí con `?desde=turnos`). C5 (#66) «Saldos de notas» (`/ventas/saldos-notas`: vigentes, usados y vencidos; `estadoSaldoNota` con TDD) y «Devoluciones» (`/ventas/devoluciones`: por prenda, con filtros y cuántas por falla), ambas con `reportes.ventas`.
- **Trabajo en paralelo** (ADR 0012 y 0013, PR #51 y #54): cada sesión con su worktree, su base `aspire_wt<n>` y su puerto `300<n>` (`pnpm worktree:preparar <n>` y `worktree:borrar-base <n>`); las e2e corren de una sesión a la vez y el turno lo da la coordinadora; Prettier y ESLint ignoran `.claude/worktrees/`.
- **Primera tanda en paralelo:** `listarPorLiberar` con un número fijo de consultas (#52; de 4–28 s a ~0.4 s con 235 compras), el login vuelve a la página de `?desde=` validada con `rutaDestinoSegura` en `core` (#55) y la lista de copias de Etiquetas en tarjetas en celular (#53).
- **E2e más rápidas** (PR #57 y #58, ADR 0014 y 0015): corren contra el build de producción en el puerto `PORT` + 100, sin reutilizar servidores; `ingresarComo` reutiliza la sesión de cada rol (en memoria, por worker) y los productos y proveedores de prueba se crean con `core`. De 6.2 min con un fallo a 2.0 y 1.8 min, 81/81 dos veces seguidas, y de ~123 ingresos por pantalla a 30. Se corrigió una carrera de `caja.spec.ts`.
- **Roles de base de datos** (ADR 0017, PR #76 a #79, apilados: fusionar en orden): `aspire_migrator`, `aspire_app` y `aspire_analytics`; `pnpm db:roles`, migraciones 0015 (permisos) y 0016 (trigger de devoluciones como dueño), `DATABASE_URL` = app, `MIGRATION_DATABASE_URL`, `ADMIN_DATABASE_URL`. Al fusionar, cada quien actualiza su `.env` y corre `pnpm db:roles && pnpm db:migrate` (ver `CLAUDE.md`). Probado en una base desechable: integración 214 + 2, e2e 107/107 dos veces (2.6 y 2.5 min).
- **Revisión de código, entregas de base de datos** (PR #80 y #81, apilados sobre #79): migración 0017 con 36 índices en claves foráneas; migración 0018 con triggers diferidos que cuadran `existencia` con el último saldo del kardex (el último es el de mayor `id`) y un índice `(almacen_id, sku_id, id)`. Integración 222 + 2 y e2e 107/107 dos veces (3.5 y 2.4 min).
- **Devolución bajo el mínimo** (PR #84, apilado sobre #83): una devolución parcial que vale menos de S/ 0.10 se rechaza con `DEVOLUCION_BAJO_MINIMO`. Unitarias 23/23. Los PR #84 a #86, juntos (la punta de la pila): e2e 107/107 dos veces seguidas; integración 249–250/251 con **una falla intermitente que no viene de ellos**: el check `turno_cierre_despues_de_apertura` rechaza un cierre en el mismo milisegundo que la apertura (el cierre usa la hora de JS, con milisegundos; la apertura la de la base, con microsegundos). Arreglado en el PR #87: el cierre guarda `greatest(hora de la app, abierto_en)`; integración 252/252 tres veces y e2e 107/107 dos veces. Siguen: helper `exigir` para los `?? "0"` de `core` y la prueba inestable `descuentos.spec.ts:106`.
- **Revisión de código, xlsx y comprobante** (PR #82 y #83, apilados): la importación autoriza antes de abrir el `.xlsx` y limita lo que descomprime (20 MB, 100 partes, 100:1); migración 0019: el comprobante solo admite transiciones válidas de `estado_sunat` (pendiente → enviado/aceptado/observado/rechazado; enviado → también pendiente; aceptado y observado → de_baja; rechazado y de_baja terminales) y fija `hash`, `enlace_xml` y `enlace_cdr`. **El grafo depende del PSE/OSE (paso 8): revisarlo al elegirlo.** Integración 251 + 2; e2e 107/107 (una corrida falló en `descuentos.spec.ts:106` por foco de un diálogo, y las dos siguientes pasaron).
- **Menú por módulos y visión** (ADR 0018, rama `feat/menu-modulos`): el menú lateral pasó de 28 enlaces planos a módulos plegables (Análisis, Ventas y caja, Catálogo, Inventario, Compras, Administración); «Mi cuenta» al encabezado. «Análisis» reúne las lecturas para decidir (Turnos, Saldos de notas, Valorización, Diferencias de costo, Último costo). Arrancan abiertos para no romper las e2e. La visión (operar y decidir con datos) quedó en `CLAUDE.md` y en la ADR. Sin tocar permisos ni rutas. Unitarias y e2e 107/107 dos veces seguidas (2.4 min).
- **Pruebas** (rama de la C5, `feat/pos-saldos-devoluciones`): 984 unitarias en `core`, 10 en `db`, 3 del ERP y 2 de `ui`; integración 206/206; e2e 107/107 dos veces seguidas (3.1 y 2.6 min).

## Siguiente paso
1. Paso 8, **E2b**:
   - aviso «N comprobantes por revisar» en el encabezado para admin y contador;
   - cola pausada guardada en la base (migración) con «Reanudar»;
   - QR en la hoja de la nota de crédito, que hoy dice «SIN VALOR TRIBUTARIO».

   Después, la **F**: pasada contra la cuenta demo para confirmar `total_descuento`, VARIOS, la fecha del QR y qué `21` pausan la cola. Antes, en tu `.env`: `NUBEFACT_MODO=falso` para el día a día y `FACTURACION_DESDE` (sin ella el worker de `pnpm dev` no arranca).
2. **Con el contador** (la lista completa y al día está en `docs/modulos/facturacion.md`, sección 11, preguntas 5 a 12; no bloquea la demo, sí la producción). Antes, pregunta 13 de `pos.md`: saldo de nota de crédito vencido, cambio de talla con nota de crédito + venta nueva, texto de la política del ticket (hoy un borrador en `POLITICA_TICKET`) y plazo de la devolución por falla. También: ¿le sirve la lista de facturas de proveedor para el registro de compras? y el costo de las compras sin factura.
3. **Probar con Andrés:** la cámara en un Android y un iPhone (EAN-13 internos y de fábrica, Code 128, buena y mala luz; necesita HTTPS en local, ver `CLAUDE.md`) y la Xprinter con su rollo (fila de prueba desde Empresa, margen y separación, que el lector lea el código, 22 caracteres por línea).
4. Costos del inventario inicial por Excel (la spec lo permite; hoy solo por pantalla).
5. **Fotos de producto:** su sección en `docs/modulos/catalogo.md`, aprobada antes de programar.

## Pendientes que no se olvidan
- **Visión «decidir con datos» (ADR 0018), siguientes entregas con su spec:** inicio distinto por rol con pendientes por módulo; reportes de margen, rotación y compras por proveedor con filtros de periodo, tienda y categoría, comparación y exportación a Excel; íconos del menú. **En pausa hasta tener datos reales del piloto (decisión de Andrés, 2026-11-27):** la spec `docs/modulos/analisis.md` (stock parado a costo, margen real y curva de tallas) queda en borrador; no se programa nada hasta unas 6 a 8 semanas de ventas reales, con inventario inicial a costo real. Mientras tanto, lo que ayuda: costos reales en la carga inicial, productos con categoría, marca, talla y color completos, y comprar con factura.
- **Revisión de código del 2026-11-26** (sin críticos; falta): PIN de la encargada bloqueable por una vendedora (decisión de la ADR 0003); lecturas entre módulos (`caja` lee `venta`, `compras` lee `existencia`); `?? "0"` en costos de transferencias y ventas; devolución parcial con total 0.00; HSTS y `x-forwarded-for` en el Caddyfile de producción.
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
- **2026-11-27:** el worker de un `pnpm dev` encendido se recargó con el código de la D3 y mandó ~415 comprobantes de prueba locales a la cuenta de Nubefact del `.env` (21:50–21:53, hora de Lima); todos rechazados (código 21, RUC «BAJA DE OFICIO»). De ahí `FACTURACION_DESDE`. No correr `pnpm dev` (worker) mientras corre `pnpm test:integracion`: tomaría los comprobantes de las pruebas.
- **La base local se llena con las e2e** (2026-11-27): cada prueba de venta crea su caja con 4 series en TDA1. Con 1,126 cajas, la página del local tardaba más de 10 s y fallaban `caja.spec.ts` y `maestros.spec.ts:37`. Remedio: `pnpm db:reset`, `db:roles`, `db:migrate` y las tres semillas (se pierden los datos locales). Lo durable sería no acumular cajas en las e2e o paginar la página del local.
- **E2e inestables en Windows de vez en cuando** (2026-11-22): con `next dev`, el servidor se cayó alguna vez (código `0xC0000409`) y lanzaba errores de stream. Con el build de producción (ADR 0014) no se ha visto en seis corridas (una parcial). Si una corrida falla, repetirla y anotar si vuelve a pasar.
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app.
