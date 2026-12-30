# Módulo: Inicio por rol (entrega 3.2)

**Estado:** **aprobada por Andrés el 2026-12-11** (casos y propuestas I1 a I3).
**Roadmap:** `roadmap-maestro.md`, sección 6.3, entrega 3.2 (dashboard básico de la V1). **Decisión de origen:** ADR 0018 («el inicio será distinto por rol… con contadores de pendientes por módulo»). Sin migración.
**Relacionadas:** `analisis.md` (definiciones de venta neta y margen), `acceso.md` (permisos), avisos del encabezado (facturación, eventos de la tienda, reconciliación, aprobaciones de pedido).

## 1. Qué hace y qué decisión ayuda a tomar

Hoy `/` solo dice si la base está conectada. El inicio pasa a ser la página donde cada persona ve **lo que tiene pendiente** (con un enlace que la lleva a resolverlo) y **los números del día** que le tocan.

**Decisiones que ayuda a tomar:** qué atender primero (aprobaciones, pagos por confirmar, transferencias por recibir) y cómo va el día frente a la semana pasada, sin abrir cinco pantallas.

## 2. Reglas

1. **Tarjetas.** El inicio es una grilla de tarjetas. Hay dos clases:
   - **Pendiente:** un número y un enlace a la pantalla que ya lo lista («3 por aprobar» → `/ventas/por-aprobar`). Si es 0, se muestra en gris («Nada por aprobar»), no se oculta, para que se sepa que se revisó.
   - **Número del día:** un monto o una cantidad con su comparación (sección 3).
2. **Qué tarjetas ve cada quien lo decide el permiso, no el rol.** Una tarjeta aparece si el actor tiene la acción de la pantalla a la que lleva (la misma que usa esa pantalla en el servidor). La tabla de la sección 4 es el resultado esperado con la matriz de hoy; si cambia un permiso, cambia el inicio sin tocar esta spec.
3. **Alcance por tienda.** Los roles con local (`encargada`, `vendedora`) ven solo sus tiendas; si tienen más de una, la tienda activa del encabezado. Los demás ven todas, con el detalle por tienda debajo del total.
4. **Una sola definición.** Cada número sale de una función de `core` (`core/analisis/indicadores.ts`); los pendientes, de la misma consulta que usa la pantalla a la que llevan (o una `contar…` que comparte su filtro). Nunca un SQL propio de la página.
5. **Sin costos ni margen** en el inicio (ni para quien tiene `costos.ver`): eso vive en «Análisis». Así el inicio se puede mirar en el mostrador sin cuidado.
6. **Se calcula al abrir.** Sin tiempo real ni recarga automática; un botón «Actualizar» y la hora de la última lectura.
7. **Rápido.** El inicio entero en menos de 1 s con los datos del seed de historial (una consulta por tarjeta como máximo, en paralelo). Una tarjeta que falla muestra «No se pudo leer» sin tumbar las demás, y el error va al log sin datos personales.
8. El estado de la base (lo de hoy) pasa a un renglón pequeño al pie, solo para `admin`.

## 3. Números del día (definiciones en `core`)

Todo en hora de Lima. «Hoy» = desde las 00:00 de Lima hasta ahora.

- **Venta del día** = suma del `total` (con IGV) de las ventas emitidas hoy que no fueron anuladas, en todos los canales (caja, chat y, cuando exista, web).
- **Devoluciones del día** = suma del total de las notas de crédito emitidas hoy, sea cual sea la fecha de la venta.
- **Venta neta del día** = venta del día − devoluciones del día. Es la misma «venta neta» de `analisis.md` sección 5, pero con IGV y sin costo (el inicio no muestra base imponible).
- **Tickets** = cantidad de ventas del día no anuladas. **Ticket promedio** = venta del día ÷ tickets (sin tickets, no se muestra).
- **Comparación:** contra **el mismo día de la semana pasada hasta la misma hora** (el jueves a las 15:00 se compara con el jueves anterior de 00:00 a 15:00). Se muestra la diferencia en %; si la semana pasada fue 0, «sin comparación».
- **Venta del mes** (solo gerente y admin): del día 1 hasta ahora, contra el mismo tramo del mes anterior (del 1 al mismo día y hora; si el mes anterior es más corto, hasta su último día).

### Casos de prueba (funciones puras sobre listas de ventas y notas)

| #     | Entrada                                                                                   | Resultado esperado                                                                               |
| ----- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| IN-01 | Hoy: ventas 100.00 y 59.90; nota de crédito de 30.00 de una venta de ayer                 | Venta **159.90**, devoluciones **30.00**, neta **129.90**, tickets 2, promedio **79.95**.        |
| IN-02 | Venta de 80.00 anulada hoy por comunicación de baja                                       | No suma a la venta ni a los tickets; no es devolución.                                           |
| IN-03 | Venta a las 23:59:59 de ayer y otra a las 00:00:00 de hoy (Lima; 04:59:59 y 05:00:00 UTC) | Solo la segunda es de hoy.                                                                       |
| IN-04 | Hoy jueves a las 15:00: 500.00. Jueves pasado: 400.00 antes de las 15:00 y 300.00 después | Comparación contra **400.00**: **+25 %**.                                                        |
| IN-05 | Semana pasada 0.00                                                                        | «Sin comparación» (no se divide entre cero).                                                     |
| IN-06 | Sin ventas hoy                                                                            | Venta 0.00, tickets 0, sin ticket promedio.                                                      |
| IN-07 | Hoy 31 de marzo: mes anterior es febrero (28 días)                                        | Venta del mes de marzo hasta ahora contra **todo febrero**.                                      |
| IN-08 | Venta por chat pagada hoy de un pedido creado ayer                                        | Cuenta hoy (la fecha es la de la venta, no la del pedido).                                       |
| IN-09 | Redondeo                                                                                  | Los montos se suman con `decimal.js`; el promedio se redondea a 2 decimales, medio hacia arriba. |

## 4. Tarjetas por rol (resultado esperado con la matriz de hoy)

«L» = solo sus tiendas. Cada pendiente lleva a la pantalla que ya existe.

| Tarjeta                                                       | Pantalla (acción)                                   | admin | operaciones | encargada | vendedora | ventas_online | gerente | contador | compras |
| ------------------------------------------------------------- | --------------------------------------------------- | :---: | :---------: | :-------: | :-------: | :-----------: | :-----: | :------: | :-----: |
| Venta del día, neta, tickets y promedio                       | `reportes.ventas`                                   |   ✔   |      ✔      |     L     |     —     |       —       |    ✔    |    ✔     |    —    |
| Venta del mes                                                 | `reportes.ventas` + `compras.liberar` (pregunta I2) |   ✔   |      ✔      |     —     |     —     |       —       |    ✔    |    —     |    —    |
| Mis ventas de hoy (tickets y monto)                           | `ventas.vender`                                     |   —   |      —      |     —     |     L     |       —       |    —    |    —     |    —    |
| Turno de caja abierto o por abrir                             | `caja.abrir_cerrar` / `ventas.vender`               |   ✔   |      —      |     L     |     L     |       —       |    —    |    —     |    —    |
| Descuentos y ajustes por aprobar                              | `ventas.aprobar`, `inventario.aprobar_ajuste`       |   ✔   |      ✔      |     L     |     —     |       —       |    —    |    —     |    —    |
| Ventas bajo costo y cupones por aprobar                       | `ventas.aprobar_bajo_costo`                         |   ✔   |      —      |     —     |     —     |       —       |    —    |    —     |    —    |
| Compras por liberar                                           | `compras.liberar`                                   |   ✔   |      ✔      |     —     |     —     |       —       |    ✔    |    —     |    —    |
| Órdenes por recibir                                           | `compras.recibir`                                   |   ✔   |      ✔      |     L     |     —     |       —       |    —    |    —     |    —    |
| Transferencias por recibir                                    | `transferencias.recibir`                            |   ✔   |      ✔      |     L     |     —     |       —       |    —    |    —     |    —    |
| Pedidos esperando pago (y cuántos vencen en menos de 30 min)  | `pedidos.ver`                                       |   ✔   |      ✔      |     L     |     —     |       ✔       |    ✔    |    —     |    —    |
| Pagos por confirmar                                           | `pedidos.confirmar_pago`                            |   ✔   |      —      |     —     |     —     |       —       |    ✔    |    —     |    —    |
| Pedidos por despachar (central)                               | `pedidos.despachar`                                 |   ✔   |      ✔      |     —     |     —     |       —       |    —    |    —     |    —    |
| Recojos por entregar en la tienda                             | `pedidos.entregar_recojo`                           |   ✔   |      —      |     L     |     L     |       —       |    —    |    —     |    —    |
| Mis aprobaciones respondidas                                  | quien pidió (aviso 2.3)                             |   ✔   |      ✔      |     L     |     —     |       ✔       |    —    |    —     |    —    |
| Comprobantes por revisar (rechazados o en cola)               | `comprobantes.reintentar`                           |   ✔   |      —      |     —     |     —     |       —       |    —    |    ✔     |    —    |
| Facturas de proveedor por registrar (recepciones sin factura) | `compras.ver_documentos`                            |   ✔   |      ✔      |     —     |     —     |       —       |    ✔    |    ✔     |    ✔    |
| Eventos a la tienda fallidos y reconciliación                 | `tienda.eventos`                                    |   ✔   |      ✔      |     —     |     —     |       —       |    —    |    —     |    —    |
| Accesos rápidos (Vender, Nuevo pedido, Nueva orden…)          | la acción de cada pantalla                          |   ✔   |      ✔      |     L     |     L     |       ✔       |    ✔    |    ✔     |    ✔    |

- El `contador` ve la venta del día (tiene `reportes.ventas`) pero ningún stock ni costo, como hoy.
- La **vendedora** no ve el total de la tienda, solo lo suyo (pregunta I1).
- Cuando exista el stock mínimo (ola 6) y el stock parado (3.3), el gerente y operaciones suman «Por reponer» y «Stock parado» con enlace a «Análisis»; no se adelantan aquí.

### Casos de prueba de las tarjetas (integración, con el seed demo)

| #     | Entrada                                                               | Resultado esperado                                                                               |
| ----- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| IN-10 | Encargada de TDA1 con un descuento por aprobar en TDA1 y otro en TDA2 | Ve **1**.                                                                                        |
| IN-11 | Admin con lo mismo                                                    | Ve **2**, con el detalle por tienda.                                                             |
| IN-12 | Vendedora                                                             | No ve venta de la tienda, ni aprobaciones, ni compras; ve sus ventas y los recojos de su tienda. |
| IN-13 | Contador                                                              | Ve venta del día y comprobantes por revisar; no ve pedidos ni stock.                             |
| IN-14 | El número de cada pendiente                                           | Coincide con las filas de la pantalla a la que lleva, con el mismo actor.                        |
| IN-15 | Ninguna tarjeta                                                       | Trae costo, margen ni datos personales (nombre de cliente, teléfono).                            |

## 5. Pantalla

- Saludo con el nombre y la tienda activa; debajo, los **accesos rápidos** (el primero, la acción principal del rol, como botón primario), luego los **pendientes** (los que tienen algo, arriba) y luego los **números del día**.
- Desde el 2026-12-18 (revisión de diseño, D2): solo los pendientes con algo (o que no se pudieron leer) van como tarjeta; los que están en 0 siguen a la vista en una línea «✓ Al día: Por aprobar · Órdenes por recibir…», cada uno con su enlace. Así se sabe que se revisaron (sección 2) sin que pesen igual que lo urgente. Si nada pide algo, «Todo al día».
- Celular: una columna; escritorio: dos o tres. Colores y tipografía de `docs/marca/marca.md`.
- Los avisos del encabezado (facturación, eventos, aprobaciones) se quedan donde están: el inicio no los reemplaza.

## 6. Preguntas para Andrés

- **I1. ¿La vendedora ve el total de la tienda?** **Propuesta: no**, solo sus tickets y su monto del día (hoy no tiene `reportes.ventas`). Alternativa: que vea el total sin comparación.
- **I2. ¿Quién ve la venta del mes?** **Propuesta:** admin, gerente y operaciones (los que deciden compras). La encargada solo el día de su tienda.
- **I3. Comparación.** **Propuesta:** mismo día de la semana pasada hasta la misma hora (IN-04), porque el sábado no se parece al lunes. Alternativa: contra ayer.

## 7. Entregas

1. **Spec** (este documento), aprobada.
2. **Indicadores en `core/analisis/indicadores.ts` con TDD** (Opus): casos IN-01 a IN-09; y `resumenInicio(actor)` que arma las tarjetas con las funciones de cada módulo (IN-10 a IN-15).
3. **Pantalla** (Sonnet): `/` con las tarjetas, e2e con un usuario demo por rol.

**Terminado cuando:** cada rol demo ve su inicio con datos del seed de historial (roadmap 6.3).

**Agregado al implementar (2026-12-11):** la tarjeta «Turno de caja abierto o por abrir» no se hizo: el estado del turno ya está en «Caja», a un clic desde los accesos rápidos; se agrega si hace falta. «Recojos por entregar» solo la ve quien tiene `pedidos.ver`; la vendedora lo tiene desde la entrega 4.2 (pedido-web.md, PW10) y desde entonces la ve, como dice IN-12. Las demás tarjetas de pedidos siguen sin mostrársele. La tarjeta de eventos fallidos lleva al inicio porque el aviso con «Reintentar» está en el encabezado.

## 8. Revisión

- 2026-12-11: borrador con definiciones, tarjetas por rol, casos y preguntas I1 a I3.
- 2026-12-11: **Andrés aprueba** los casos y las propuestas I1 a I3.
- 2026-12-18: revisión de diseño (D2, que Andrés eligió hacer después de D1 y D3): pendientes en 0 en una línea «Al día» en vez de tarjetas, acción principal arriba como botón primario y la variación en verde oscuro con ▲▼ (el verde claro sobre blanco no se leía). Las reglas y los números no cambian.
