# Estado del proyecto

Bitácora viva. Se reescribe al cerrar cada sesión. Máximo una pantalla: si crece, resume.

**Última actualización:** 2026-11-15 (spec del POS)

## Fase actual
V1 — piloto en 1 tienda (objetivo: mes 3).

## Módulo actual
Paso 7 (POS y caja por turno): **spec aprobada** (`docs/modulos/pos.md`) **en revisión** en `feat/pos-spec`. Siguiente: entrega A (reglas puras en `core`, con TDD: las pruebas se muestran y se aprueban antes del código).

## Hecho (todo en `main`)
- **Paso 1:** monorepo, entorno local, CI, Dependabot, logo.
- **Paso 2:** `docs/modelo-datos.md` aprobado.
- **Paso 3 — acceso** (`docs/modulos/acceso.md`): permisos en `core`, login con Better Auth sin rutas HTTP, bloqueos y límite por IP, sesión con inactividad, CSP con nonce, usuarios, PIN, empresa, locales, cajas, series SUNAT y auditoría.
- **Paso 4 — catálogo:** dinero con `decimal.js`, precios con escalas y listas, EAN-13 interno `29…`, productos por tallas × colores, carga por Excel y etiquetas en rollos de varias columnas.
- **Paso 5 — inventario, A a C4:** kardex con costo promedio y candado consultivo (ADR 0010), migraciones 0006–0007; Stock, Kardex y Valorización; Ajustes con aprobación de otra persona; Tomas con conteo ciego por zona, recuento e inventario inicial con costos por producto o SKU; escaneo con la cámara (ADR 0011, `barcode-detector` con `.wasm` servido por el ERP); el ERP se usa en celular (menú plegable). Transferencias con recepción ciega por otra persona, faltante en tránsito con ajuste por aprobar, sobrante con ajuste aparte y hoja A4 (`/hojas/transferencia/[id]`, no es la guía); migraciones 0008–0009. `pnpm test:integracion`, `pnpm db:seed:stock`.
- **Documentación:** `docs/adr/` (0001–0011) y convenciones en `CLAUDE.md`.
- **Paso 6 — compras, completo:** spec aprobada, roles `compras` y `gerente` (migración 0010), reglas puras en `packages/core/src/compras`, migración 0011 (proveedores, montos de liberación, candados), servicios de orden, liberación y recepción con su ingreso al kardex (`ingresarCompraEn`) y servicio de la factura del proveedor (cuadre, percepción, diferencias de costo y cantidad; el contador no ve líneas por SKU de la recepción). Pantallas: proveedores, montos de liberación, órdenes de compra, «Por liberar» y hoja A4 de la orden. C2a: «Por recibir», «Recibir orden» ciega para celular, «Recepción registrada» y etiquetas desde la recepción (`/catalogo/etiquetas?recepcion=<id>`). C2b: «Compra sin orden» y «Recepciones» con filtros y detalle. C3: «Facturas de proveedor» (lista, registrar en tres pasos, detalle y anular), «Diferencias de costo» y «Último costo».
- **Pruebas:** 803 unitarias en `core`, 103 de integración, 3 unitarias del ERP y 74 e2e en verde (con la C3; e2e dos veces seguidas).

## En revisión
- **Spec del POS** (`feat/pos-spec`, solo documentos), aprobada el 2026-11-15 en cuatro rondas. Decisiones clave: equipo de caja vinculado por el admin; quién atendió y quién cobró; bajo costo y descuento sobre el 15 % aprobados por el admin desde el celular («Por aprobar»); topes 5 % / 15 % / sin tope, y quien vende siempre tiene el 5 %; descuento sobre el total repartido por línea; **total con descuento redondeado hacia arriba a S/ 0.10 y precios en múltiplos de S/ 0.10**; devolución en 15 días **sin dinero** (nota de crédito entera, en una sola compra, vence a los 15 días; liquidación solo en la misma visita; falla sí con dinero); productos sin cambio (`admite_cambio`); fondo fijo de S/ 100. Cambios en `catalogo.md` (puntos 13 y 14) y resumen en `modelo-datos.md` (sección 9).

## Siguiente paso
1. Fusionar la spec del POS. Luego la **entrega A**: pruebas de las reglas puras (montos con descuento y redondeo, reparto del descuento total, topes y aprobaciones, bajo costo, comprobante y cliente, pagos, devolución y saldo, arqueo y fondo, PIN con bloqueo) para aprobarlas antes del código.
2. **Con el contador** (pregunta 13 de `pos.md`): saldo de nota de crédito vencido, cambio de talla con nota de crédito + venta nueva y texto de la política del ticket. También: ¿le sirve la lista de facturas de proveedor para el registro de compras? y el costo de las compras sin factura.
3. **Probar con Andrés:** la cámara en un Android y un iPhone (EAN-13 internos y de fábrica, Code 128, buena y mala luz; necesita HTTPS en local, ver `CLAUDE.md`) y la Xprinter con su rollo (fila de prueba desde Empresa, margen y separación, que el lector lea el código, 22 caracteres por línea).
4. Costos del inventario inicial por Excel (la spec lo permite; hoy solo por pantalla).
5. **Fotos de producto:** su sección en `docs/modulos/catalogo.md`, aprobada antes de programar.

## Pendientes que no se olvidan
- Login: ignora `?desde=` y siempre manda al inicio.
- Tienda activa (selector) y verificación del PIN con bloqueo: con el POS (paso 7).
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
- `pnpm audit`: 2 avisos moderados solo en herramientas de desarrollo (esbuild dentro de drizzle-kit; minimatch dentro de eslint-config-next). No afectan a la app.
