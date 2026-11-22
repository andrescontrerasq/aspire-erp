# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-22 (POS, entrega C1)
**Última actualización:** 2026-11-15 (POS, entrega B3)

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 7 (POS y caja por turno): spec, A, B1 y B2 en `main`. **B3** (anulación, devolución y nota de crédito) **en revisión** en el PR #48 (`feat/pos-devoluciones`). **C1** (pantallas de la caja: vincular, abrir turno, movimientos y tienda activa) **en revisión** en `feat/pos-caja-turno`. Siguiente: C2 (venta y cobro con ticket).
Paso 7 (POS y caja por turno): spec, entregas A, B1 y B2 en `main`. **Entrega B3** (devolución con nota de crédito, pago con su saldo, anulación y corrección del medio de pago) **en revisión** en `feat/pos-devoluciones`. Siguiente: C1 (vincular equipo, abrir turno, movimientos y tienda activa).

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueos y límite por IP, sesión con inactividad, CSP con nonce, usuarios, PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo:** dinero con `decimal.js`, precios con escalas y listas, EAN-13 interno `29…`, productos por tallas × colores, carga por Excel y etiquetas en rollos de varias columnas.
- **Paso 5 — inventario, A a C4:** kardex con costo promedio y candado consultivo (ADR 0010), migraciones 0006–0007; Stock, Kardex y Valorización; Ajustes con aprobación de otra persona; Tomas con conteo ciego por zona, recuento e inventario inicial con costos por producto o SKU; escaneo con la cámara (ADR 0011, `barcode-detector` con `.wasm` servido por el ERP); el ERP se usa en celular (menú plegable). Transferencias con recepción ciega por otra persona, faltante en tránsito con ajuste por aprobar, sobrante con ajuste aparte y hoja A4 (`/hojas/transferencia/[id]`, no es la guía); migraciones 0008–0009. `pnpm test:integracion`, `pnpm db:seed:stock`.
- **Documentación:** `docs/adr/` (0001–0011) y convenciones en `CLAUDE.md`.
- **Paso 6 — compras, completo:** spec aprobada, roles `compras` y `gerente` (migración 0010), reglas puras en `packages/core/src/compras`, migración 0011 (proveedores, montos de liberación, candados), servicios de orden, liberación y recepción con su ingreso al kardex (`ingresarCompraEn`) y servicio de la factura del proveedor (cuadre, percepción, diferencias de costo y cantidad; el contador no ve líneas por SKU de la recepción). Pantallas: proveedores, montos de liberación, órdenes de compra, «Por liberar» y hoja A4 de la orden. C2a: «Por recibir», «Recibir orden» ciega para celular, «Recepción registrada» y etiquetas desde la recepción (`/catalogo/etiquetas?recepcion=<id>`). C2b: «Compra sin orden» y «Recepciones» con filtros y detalle. C3: «Facturas de proveedor» (lista, registrar en tres pasos, detalle y anular), «Diferencias de costo» y «Último costo».
- **Paso 7 — POS:** spec aprobada (`docs/modulos/pos.md`, cuatro rondas de revisión). Entrega A: `packages/core/src/ventas` y `caja` (montos con descuento y redondeo a S/ 0.10, topes y aprobadores, bajo costo, pagos y vuelto, devolución con saldo, nota de crédito, arqueo), PIN con bloqueo y precios en múltiplos de S/ 0.10. B1: tablas, triggers de inmutables y seed (migraciones 0012–0014; lo agregado, en `modelo-datos.md`, sección 9). B2: servicios de equipo, turno, venta y aprobaciones (PIN con bloqueo y aprobación remota), con integración.
- **Pruebas:** 924 unitarias en `core` y 3 unitarias del ERP en verde; e2e con 5 nuevas de la caja (`e2e/caja.spec.ts`). Integración: 137 (19 de la B2); falla una de compras por tiempo (ver «Problemas conocidos»).

## En revisión
- **POS, B3** (PR #48): anulación, devolución con nota de crédito, pago con nota y corrección del medio de pago. Queda abierta una decisión: una sola nota de crédito por venta (¿Andrés quiere varias?).
- **POS, C1** (`feat/pos-caja-turno`): `/caja` con cabecera propia, vincular y desvincular este equipo (admin), abrir turno con el fondo, movimientos de caja; equipos de cada caja en Maestros → Locales; selector de tienda activa en la barra del ERP (Stock, Valorización y Recepciones la usan por defecto). Puntos 28 y 29 de la revisión de `pos.md` y «Agregado al implementar la C1». `Campo` pone ahora la etiqueta siempre encima del campo (antes un campo angosto subía a su línea).

## Siguiente paso
1. Fusionar la B3 y la C1 (las dos tocan `pos.md` y este archivo: la segunda tendrá conflictos de texto). Luego la **C2**: pantalla de venta y cobro con ticket.
- **Paso 7 — POS:** spec aprobada (`docs/modulos/pos.md`, cuatro rondas de revisión). Entrega A: `packages/core/src/ventas` y `caja` (montos con descuento y redondeo a S/ 0.10, topes y aprobadores, bajo costo, pagos y vuelto, devolución con saldo, nota de crédito, arqueo), PIN con bloqueo y precios en múltiplos de S/ 0.10. B1: tablas, triggers de inmutables y seed (migraciones 0012–0014; lo agregado, en `modelo-datos.md`, sección 9). B2: servicios de equipo (token de 256 bits), turno, PIN (cada intento en su propia transacción), aprobaciones con PIN y remotas, y venta con kardex y correlativo, todo o nada («Agregado al implementar la B2» en `pos.md`).
- **Pruebas:** 946 unitarias en `core` y 3 unitarias del ERP en verde. Integración: 151 (14 nuevas de la B3); falla una de compras por tiempo (ver «Problemas conocidos»).

## En revisión
- **POS, entrega B3** (`feat/pos-devoluciones`): devolución en la caja con nota de crédito (serie 07 B o F según el comprobante, reingreso al costo de la venta, reembolso solo por falla como salida del turno), búsqueda de la venta por comprobante, pago con el saldo de la nota (bloqueada al cobrar, una por venta), anulación con PIN de otra persona (reingreso al costo, comprobante por dar de baja) y corrección del medio de pago (pago nuevo que reemplaza al anterior). Decisiones 26 y 27 en la revisión de `pos.md`; lo técnico, en «Agregado al implementar la B3». Ayudas de prueba compartidas en `pruebas/pos.ts`.

## Siguiente paso
1. Fusionar la B3. Luego las pantallas del POS: **C1** (vincular equipo, abrir turno, movimientos y selector de tienda activa), C2 (venta y cobro con ticket), C3 (ventas del turno, anulación y devolución) y C4 (cierre con arqueo; contar solo los pagos sin `reemplazado_en`).
2. **Con el contador** (pregunta 13 de `pos.md`): saldo de nota de crédito vencido, cambio de talla con nota de crédito + venta nueva, texto de la política del ticket y plazo de la devolución por falla. También: ¿le sirve la lista de facturas de proveedor para el registro de compras? y el costo de las compras sin factura.
3. **Probar con Andrés:** la cámara en un Android y un iPhone (EAN-13 internos y de fábrica, Code 128, buena y mala luz; necesita HTTPS en local, ver `CLAUDE.md`) y la Xprinter con su rollo (fila de prueba desde Empresa, margen y separación, que el lector lea el código, 22 caracteres por línea).
4. Costos del inventario inicial por Excel (la spec lo permite; hoy solo por pantalla).
5. **Fotos de producto:** su sección en `docs/modulos/catalogo.md`, aprobada antes de programar.

## Pendientes que no se olvidan
- Login: ignora `?desde=` y siempre manda al inicio.
- Asignar una lista de precios a un cliente: con el módulo de clientes.
- Guía de remisión electrónica de las transferencias (motivo 04): con la facturación (paso 8); desde entonces será obligatoria para enviar.
- Andrés debe crear su propio usuario admin desde Usuarios (en local ya hay admins demo).
- Los PR de C4 (#31), B1, B3 (#37), C1a (#38), C1b (#39), C2a (#40), C2b (#41) y C3 (#42) se fusionaron con *merge commit*, no con squash: revisar el botón por defecto en GitHub.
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
- **`listarPorLiberar` (compras) hace una consulta por documento:** con los datos que acumulan las pruebas en la base local (215 compras por liberar), la prueba «S/ 2,950 creada por compras…» tarda ~4.7 s y pasa el límite de 5 s. No es de la B2. Arreglar la consulta (o `pnpm db:reset` en local, que borra los datos).
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app.
