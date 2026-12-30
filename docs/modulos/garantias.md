# Módulo: número de serie y garantía

**Estado:** **aprobada por Andrés el 2026-12-19** (casos GS-01 a GS-40, GS-41 agregado el mismo día, GS-42 el 2026-12-21, y las recomendaciones GS-P1 a GS-P14, secciones 12 y 14). Las preguntas marcadas «contador» tocan comprobantes o el registro contable: se programan con la recomendación y se confirman con el contador (reunión L2, `roadmap-maestro.md`) antes de usarlas con comprobantes reales.
**Roadmap:** `roadmap-maestro.md`, sección 6.10, entrega 10.5 (quinta de la ola 10). Migración tentativa **0058** (después de la 0057 de importaciones).
**Relacionadas:** `catalogo.md` (`controla_serie`, que hoy siempre vale `false`), `inventario.md` (kardex, ajustes, tomas y transferencias), `compras.md` (recepción), `pos.md` (venta, devolución y devolución por falla, puntos 13, 19 y 23 de su revisión), `pedidos-mensaje.md` y `pedido-web.md` (salida de kardex al pagar y despacho), `personalizacion.md` §6.6, `comisiones.md` (las devoluciones restan), `acceso.md` (permisos previstos `series.*` y `garantias.*`), `organizacion.md`, `negocio.md` («a futuro, artículos tecnológicos con número de serie y garantía»).

## 1. Qué registra y qué decisión ayuda a tomar (ADR 0018)

**Registra:**

- **Número de serie:** qué unidad exacta de un producto tecnológico entró, dónde está, a quién se vendió y con qué comprobante. Cada movimiento de una unidad con serie queda amarrado a su movimiento de kardex.
- **Garantía:** el plazo de garantía de cada producto (de la marca o del producto), y cada **caso de garantía**: qué trajo el cliente, qué falla tiene, a quién se envió (proveedor o servicio técnico), cuánto tardó, cómo se resolvió (reparación, cambio o nota de crédito) y cuánto le costó a la empresa.

**Ayuda a decidir:**

- **Qué marcas, modelos y proveedores fallan más** (tasa de fallas): a quién dejar de comprar, qué modelo no reponer, qué negociar con el proveedor.
- **Cuánto tarda en resolverse una garantía**, por proveedor: qué proveedor responde y cuál deja al cliente esperando.
- **Cuánto cuestan las garantías** (unidades perdidas, reparaciones pagadas) frente a lo vendido de esa marca: si el margen del producto aguanta su tasa de fallas.

**Y sirve en el mostrador:** con el número de serie o el comprobante, la tienda sabe en segundos si el producto se vendió aquí, cuándo y si su garantía sigue vigente.

## 2. Alcance

**Entra (10.5), según GS-P1:**

- Plazo de garantía por marca y por producto.
- **Casos de garantía** para cualquier producto (con o sin serie): recepción en tienda, envío al proveedor o servicio técnico, respuesta y resolución (reparación, cambio o nota de crédito), con su efecto en el stock y en el dinero.
- **Número de serie:** activar `controla_serie` en un producto, y capturar la serie al recibir una compra, en tomas y ajustes, al transferir, al vender en caja, al despachar un pedido por chat o web, al devolver y al anular.
- Consulta de garantía por serie o por comprobante.
- Lectura en Análisis → Garantías.

**No entra:**

- Reparación pagada por el cliente (servicio técnico fuera de garantía): sería una venta de servicio con su comprobante; se especifica aparte si se pide (GS-P13).
- Devolución de mercadería al proveedor como documento de compras y la **nota de crédito del proveedor** como documento: siguen fuera (`compras.md` §2). Aquí solo se anota su referencia y monto en el caso.
- Cuentas por cobrar al proveedor por garantías: Fase 2 (cuentas por pagar y cobrar).
- Activación de dispositivos, vinculación con la app y el rol `soporte`: Fase 3 (`acceso.md`).
- Lotes y vencimientos.
- Garantía extendida vendida como producto.

## 3. Entregas propuestas

| Entrega   | Qué                                                                                                                                                                                                                  | Modelo               | Migración |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------- |
| **10.5a** | Esta spec                                                                                                                                                                                                            | Opus                 | —         |
| **10.5b** | Reglas puras en `core/garantias/` y `core/series/`: plazo, estados del caso, cuadre de series con el kardex, unicidad y normalización, tasa de fallas y tiempos; permisos. TDD sobre GS-01 a GS-40                   | Opus                 | —         |
| **10.5c** | Migración **0058** (sección 10) y servicios: casos de garantía con su kardex y nota de crédito; series en recepción, ajustes, tomas, transferencias, venta, despacho, devolución y anulación; activación de la serie | Opus                 | 0058      |
| **10.5d** | Pantallas: consulta de garantía, casos (recepción, bandeja, envío, respuesta, resolución), constancia para el cliente, plazos en marca y producto, Análisis → Garantías; e2e                                         | Sonnet (revisa Opus) | —         |
| **10.5e** | Captura de serie en las pantallas existentes (recepción, transferencias, tomas, caja, despacho, devolución) y activación de la serie en el catálogo. **Solo cuando se cargue el primer producto con serie** (GS-P1)  | Sonnet (revisa Opus) | —         |

La 10.5c hace los servicios de serie completos con su integración (para que el modelo y el cuadre con el kardex queden probados desde el inicio); la 10.5e solo agrega los campos de escaneo en pantallas que ya existen.

## 4. Número de serie

### 4.1 Qué productos la controlan

- Un producto con `controla_serie = true` exige **una serie por unidad** en todos sus SKUs. Lo activa el **admin** desde el producto (sección 4.6). Ropa, calzado e implementos no la usan.
- La serie es la que trae el fabricante en la caja o el equipo (número de serie o IMEI). Se escanea su código de barras o se escribe.
- **Normalización:** se quitan espacios y guiones al inicio y al final, y se pasa a mayúsculas. «sn-0042 » se guarda como «SN-0042». Entre 4 y 40 caracteres, solo letras, números, guion y barra (`SERIE_INVALIDA`).
- **Unicidad:** una serie es única **por producto** (modelo), no en toda la empresa (GS-P3). Dos marcas distintas pueden usar la misma numeración; el mismo modelo, no.

### 4.2 La serie no crea saldos (regla de oro 3)

- El stock sigue siendo la suma de los movimientos de kardex. La serie **no** es un saldo: es la etiqueta de cada unidad que el kardex mueve.
- **Todo movimiento de kardex de un SKU con serie lleva tantas series como unidades mueve.** Un ingreso de 3 unidades lleva 3 series nuevas; una salida de 2 lleva 2 series que estén en ese almacén. Si no cuadra: `SERIES_INCOMPLETAS` y no se mueve nada.
- El **estado y el almacén** de cada serie son un resumen de sus movimientos, igual que `existencia` es el resumen del kardex: solo los escribe la función de kardex, en la misma transacción. No hay pantalla para editarlos.
- **Cuadre** (función pura de `core`, con TDD, y prueba de integración): por almacén y SKU con serie,
  `series en_stock en el almacén = existencia.cantidad + unidades de ventas por chat o web que salieron de ese almacén y aún no tienen serie asignada` (sección 4.4).

Estados de una serie:

| Estado               | Qué significa                                                           | Almacén                       |
| -------------------- | ----------------------------------------------------------------------- | ----------------------------- |
| `en_stock`           | En un almacén de la empresa, disponible                                 | El almacén                    |
| `en_transito`        | En una transferencia enviada y no recibida                              | Tránsito                      |
| `vendida`            | En manos del cliente                                                    | —                             |
| `en_garantia`        | Unidad fallada que volvió a la empresa (sección 6)                      | Almacén de garantía del local |
| `baja`               | Salió por ajuste (dañado, robo, merma) o el proveedor no la repuso      | —                             |
| `devuelta_proveedor` | El proveedor se la llevó y dio una nota de crédito o la cambió por otra | —                             |

### 4.3 Dónde se captura

| Momento                                                                      | Qué se escanea                                                                                                     | Reglas                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Recepción de compra** (con o sin orden; también la de importaciones, 10.4) | Una serie por unidad recibida. La cantidad de la línea es el número de series escaneadas                           | Serie ya existente del mismo producto: `SERIE_DUPLICADA`. En la recepción sin orden las series se guardan con la línea y se crean al entrar al stock (al liberarse); si en ese momento alguna ya existe, la liberación falla con `SERIE_DUPLICADA` y se corrige la línea |
| **Ajuste de ingreso** (sobrante)                                             | Series nuevas                                                                                                      | Igual que la recepción                                                                                                                                                                                                                                                   |
| **Ajuste de salida** (merma, dañado, robo)                                   | Las series que salen                                                                                               | Deben estar `en_stock` en ese almacén. Quedan `baja`                                                                                                                                                                                                                     |
| **Toma de inventario**                                                       | En un SKU con serie, cada serie escaneada cuenta 1                                                                 | Sección 4.5                                                                                                                                                                                                                                                              |
| **Transferencia**                                                            | Al enviar: las series que salen (deben estar `en_stock` en el origen). Al recibir (ciega): las que llegan          | Serie recibida que no venía: no entra (sobrante, como hoy). Serie enviada que no llegó: queda `en_transito` y va al ajuste `diferencia_transferencia`                                                                                                                    |
| **Venta en caja**                                                            | Se escanea el producto y luego la serie, o la serie sola si solo coincide con una unidad `en_stock` de ese almacén | La serie debe estar `en_stock` en el almacén de la caja. Queda `vendida` con la línea de venta                                                                                                                                                                           |
| **Pedido por chat o web**                                                    | Al **despachar** (o entregar en recojo), quien arma el paquete escanea las series                                  | Sección 4.4                                                                                                                                                                                                                                                              |
| **Devolución en caja** (cualquier motivo)                                    | Las series que vuelven, que deben ser de esa venta                                                                 | `SERIE_NO_ES_DE_LA_VENTA`. Vuelven `en_stock` al almacén de la caja (o `en_garantia`, sección 6)                                                                                                                                                                         |
| **Anulación de una venta**                                                   | Ninguna: vuelven solas las series de la venta                                                                      | Vuelven `en_stock`                                                                                                                                                                                                                                                       |

### 4.4 Pedidos por chat y web

- En estos pedidos el kardex sale **al confirmar el pago** (`pedidos-mensaje.md` §2), cuando quien confirma no tiene la unidad en la mano. Por eso la serie se asigna **al despachar**: operaciones (o la tienda, en un recojo) escanea la unidad que mete al paquete.
- Mientras tanto la línea queda «con series por asignar» y el cuadre de la sección 4.2 la cuenta. El pedido **no pasa a `despachado`** sin todas sus series (`SERIES_INCOMPLETAS`).
- Si el pedido se cancela con nota de crédito antes de despachar, no hubo serie y no hay nada que devolver.

### 4.5 Tomas

- En una toma, un SKU con serie se cuenta escaneando series: cada una vale 1. No se escribe cantidad.
- Al cerrar la toma, el sistema compara **series**, no solo cantidades:
  - Serie `en_stock` en el almacén que no apareció: **faltante**. El ajuste `conteo` la saca (`baja`) al aprobarse.
  - Serie que apareció y no existe: **sobrante**. El ajuste la crea al aprobarse (con el costo de la regla de `inventario.md` §4).
  - Serie que apareció pero figura en **otro almacén** o `en_transito`: **no se ajusta**. Se marca «serie en otro lugar» y el ajuste no se puede aprobar hasta resolverla (recibir la transferencia, o un ajuste en el otro almacén) (`SERIE_EN_OTRO_ALMACEN`).
  - Serie que figura `vendida` y aparece en la tienda: tampoco se ajusta; se revisa la venta (posible devolución no registrada).

### 4.6 Activar la serie en un producto que ya tiene stock (GS-P4)

- Producto **sin stock** en ningún almacén (ni en tránsito): el admin marca `controla_serie` y listo. Desde el siguiente ingreso se piden series.
- Producto **con stock:** la activación es un **registro de series existentes**: por cada almacén con stock se escanean exactamente tantas series como unidades tiene. Se confirma todo junto, en una transacción, solo si:
  - cada almacén tiene tantas series como su existencia (`SERIES_NO_CUADRAN`; si el conteo físico no da, primero se hace una toma y su ajuste),
  - no hay unidades en tránsito ni pedidos pagados sin despachar de ese producto (`PRODUCTO_EN_MOVIMIENTO`).
- El registro **no mueve el kardex** (el stock no cambia): crea las series `en_stock` con origen `inicial`. Queda en la auditoría.
- Lo ya vendido antes de activar no tiene serie: su garantía se consulta por comprobante.
- **Desactivar** la serie: solo el admin, con motivo, y solo si el producto no tiene stock (`PRODUCTO_CON_STOCK`) ni casos de garantía abiertos. Las series quedan como historia.

### 4.7 Concurrencia

- Dos cajas venden la misma serie a la vez: el servicio bloquea la fila de la serie (`SELECT … FOR UPDATE`, en orden de serie después de las existencias, siguiendo el orden de candados de `pos.md`). Una venta pasa y la otra recibe `SERIE_NO_DISPONIBLE`.
- Un índice único `(producto_id, serie)` es la red de seguridad contra dos ingresos simultáneos de la misma serie.

### 4.8 Lo que se imprime

- El **ticket** y la constancia de garantía muestran debajo de cada línea con serie: «S/N: SN-0042».
- **En el comprobante electrónico no va la serie** (GS-P5): en los pedidos por chat y web el comprobante se emite antes de saber la serie, y así todos los canales funcionan igual. La relación comprobante → serie queda en el ERP y se ve en la consulta de garantía.

## 5. Plazo de garantía

- **Por marca** (`marca.garantia_meses`) con excepción **por producto** (`producto.garantia_meses`, que manda si está). Sin ninguno de los dos, el producto **no tiene garantía comercial**: igual aplica la garantía legal por falla de fábrica (GS-P2).
- **Garantía del proveedor** (`producto.garantia_proveedor_meses`, opcional): cuánto cubre el proveedor a la empresa. Solo informa: si el caso llega fuera de ese plazo, la pantalla avisa que el proveedor probablemente no lo cubra y el costo será de la empresa.
- **Desde cuándo:** la fecha de la venta en Lima (caja), o la de despacho o entrega en los pedidos por chat y web (como el plazo de devolución, `pedidos-mensaje.md` §13).
- **Hasta cuándo:** el mismo día del mes, N meses después, inclusive; si ese mes no tiene ese día, el último día del mes. Venta del 31 de enero con 1 mes: vence el 28 de febrero (29 en año bisiesto).
- **Plazo legal:** la ley de protección al consumidor da derecho a reparación, cambio o devolución del dinero cuando el producto no es idóneo, pero el plazo exacto para cada tipo de producto no está en las specs. **No se inventa:** el contador o un abogado confirman qué plazo mínimo usar (GS-P2). Mientras tanto, el ERP usa el plazo cargado y deja abrir un caso vencido **por excepción** (GS-P10).
- **Después de un cambio** (reposición de la misma unidad): la unidad nueva **conserva el plazo que le quedaba a la original**, no empieza de cero (GS-P8).

## 6. Caso de garantía

### 6.1 Garantía o devolución por falla del POS (no se duplican flujos)

| Situación                                                                                                                       | Dónde se resuelve                                                  |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Falla evidente, **dentro de los 15 días**, producto sin serie, y la encargada la resuelve en el mostrador (cambio o devolución) | **Devolución por falla del POS** (`pos.md` §9), como hoy. Sin caso |
| Producto **con serie**, a cualquier plazo                                                                                       | **Caso de garantía**: hace falta saber qué unidad volvió           |
| Falla **después de los 15 días** y dentro del plazo de garantía                                                                 | **Caso de garantía**                                               |
| Hay que **revisarlo o mandarlo** al proveedor o al servicio técnico antes de decidir                                            | **Caso de garantía**                                               |

- La **nota de crédito** de un caso se genera con la **misma función de devolución del POS** (`registrarDevolucion`), con motivo «falla» y el número del caso. Lo único que cambia: el caso reemplaza el plazo de 15 días por el de la garantía, y la mercadería entra al **almacén de garantía** en vez de al de venta. No hay un segundo flujo de notas de crédito.
- La devolución por falla del POS **dentro de los 15 días** también puede mandar la unidad al almacén de garantía (casilla «Va a garantía con el proveedor»): así la unidad no se queda en la tienda como vendible ni hace falta el ajuste `dañado` del paso siguiente. Sin marcarla, todo sigue como hoy.

### 6.2 Estados

```
recibido ─→ en_proveedor ─→ respondido ─→ cerrado
    │                            │
    └───────────────→ cerrado ←──┘
```

- **`recibido`:** la tienda recibió el producto del cliente. Se registra: comprobante o serie (se busca la venta), la línea y la unidad, el cliente con un teléfono de contacto, la **falla descrita**, los **accesorios y el estado** con que llegó (caja, cargador, rayones) y quién lo recibió. Se imprime la **constancia** para el cliente (sección 8).
- **`en_proveedor`:** operaciones lo envió al proveedor o servicio técnico. Se anota a quién (`proveedor_id`), cuándo y la guía o el número de servicio.
- **`respondido`:** llegó la respuesta: **reparado**, **reponer** (el proveedor da una unidad nueva o aprueba el cambio), **no procede** (mal uso, golpe, humedad) o **nota de crédito del proveedor**. Se anota el diagnóstico y el costo de reparación, si lo hubo, y quién lo paga.
- **`cerrado`:** con una **resolución** al cliente (sección 6.3) y la fecha en que se la entregó.
- De `recibido` se puede cerrar directo (la encargada resuelve en la tienda sin enviar).
- **`anulado`:** solo en `recibido` y por error de registro (el admin o la encargada que lo creó, con motivo).
- Un caso cerrado no se edita. Cada cambio de estado queda en `garantia_evento` (solo se inserta) con quién, cuándo y el motivo.
- **Un caso abierto por unidad** (`CASO_YA_ABIERTO`). Una unidad puede tener otro caso después de cerrar el anterior.
- **Cantidad:** un caso es por una línea de venta y una o más unidades iguales (un par de zapatillas = 1 unidad; dos relojes iguales con serie = dos casos).

### 6.3 Resoluciones y su efecto en stock y dinero

| Resolución al cliente                               | Stock (kardex)                                                                                                                                                                         | Dinero                                                                                                                                                                                 | Serie                                                                                     |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Reparado** (vuelve la misma unidad)               | Ninguno: la unidad es del cliente todo el tiempo                                                                                                                                       | Ninguno para el cliente. Si la empresa pagó la reparación, se anota el costo en el caso (gasto, no costo del SKU)                                                                      | Sigue `vendida`                                                                           |
| **Cambio por otra unidad igual** (mismo SKU)        | Sale una unidad buena del almacén de la tienda (`salida_garantia`, al promedio) y entra la fallada al almacén de garantía (`ingreso_garantia`, al costo de la línea de venta original) | **Sin comprobante** (reposición, no venta): el cliente ya pagó ese producto (GS-P6, contador)                                                                                          | La nueva pasa a `vendida` (ligada a la misma venta y al caso); la fallada a `en_garantia` |
| **Cambio por otro producto** (otro SKU o precio)    | El de una devolución con nota de crédito + venta nueva                                                                                                                                 | Nota de crédito y venta nueva pagada con ella (el cambio de talla del POS)                                                                                                             | Como una devolución y una venta                                                           |
| **Nota de crédito** (devolución del dinero o saldo) | `ingreso_devolucion` al almacén de garantía, al costo de la venta                                                                                                                      | Nota de crédito (`07`, motivo `07` o `06`) por la función del POS; el cliente elige **reembolso** (efectivo del turno o el mismo medio de la venta, como la falla del POS) **o saldo** | `en_garantia`                                                                             |
| **No procede**                                      | Ninguno: se devuelve la misma unidad al cliente                                                                                                                                        | Ninguno. Se entrega el diagnóstico escrito                                                                                                                                             | Sigue `vendida`                                                                           |

- **Los comprobantes emitidos no se tocan.** Todo lo que devuelve dinero pasa por nota de crédito.
- La nota de crédito de una garantía **resta a la vendedora** de la venta original, como cualquier devolución (`comisiones.md` §5), y revierte los puntos como cualquier nota (`puntos.md`). El cambio por la misma unidad no resta ni revierte: no hay nota.

### 6.4 La unidad fallada dentro de la empresa

- Cada tienda tiene un **almacén de garantía** (`almacen.tipo = 'garantia'`, uno por local, como el de personalización). Lo que está ahí **no se vende ni se transfiere** a un almacén normal, ni cuenta para el stock disponible, la reposición o la web.
- Mientras está en el proveedor, la unidad **sigue en el almacén de garantía** del kardex; el caso (`en_proveedor`) dice dónde está físicamente. Así el kardex no se mueve por un viaje que puede volver.
- Al llegar la respuesta del proveedor por esa unidad:
  - **El proveedor la repone** (da otra unidad buena): sale la fallada del almacén de garantía (`salida_garantia_proveedor`, `devuelta_proveedor`) y entra la buena al almacén que se elija (`ingreso_garantia_proveedor`, **al mismo costo** de la fallada, con su serie nueva). El costo para la empresa es cero.
  - **El proveedor da una nota de crédito:** sale la fallada (`salida_garantia_proveedor`) y se anotan en el caso la serie, el número y el monto de la nota del proveedor (el documento en sí entra a compras cuando exista, Fase 2). Si la nota no cubre el costo, la diferencia es costo de la garantía.
  - **El proveedor no la cubre:** sale con un ajuste **`dañado`** del almacén de garantía, aprobado como cualquier ajuste (`inventario.md` §6). Su costo es la pérdida de la garantía.
- Una unidad que lleva **más de 60 días** en el almacén de garantía sin caso abierto con el proveedor aparece en «Pendientes» de operaciones (GS-P11).

### 6.5 Cliente que no recoge

- Un caso `respondido` con resolución «reparado» o «no procede» que el cliente no recoge en **90 días** pasa a la lista «Sin recoger» y se le vuelve a avisar. El ERP no hace nada con la unidad: es del cliente. Qué hacer después lo define el negocio con su asesor legal (GS-P12).

## 7. Costo de la garantía (una sola definición, en `core`)

Por caso cerrado:

- **Costo de unidades** = costo de la unidad fallada que salió por ajuste `dañado` + diferencia no cubierta por la nota de crédito del proveedor. Una unidad repuesta por el proveedor cuesta cero. Si la nota del proveedor cubre el costo o más, el costo de unidades es 0.00: **nunca negativo**, y el excedente no se cuenta como ganancia de la garantía en Análisis (GS-41).
- **Costo de reparación** = lo que pagó la empresa (no el proveedor ni el cliente).
- **Costo total del caso** = costo de unidades + costo de reparación. Sin IGV, `numeric(14,2)`.
- Mientras la unidad sigue en el almacén de garantía sin respuesta, su costo se muestra como **«en riesgo»**, aparte, y no suma al costo.
- La nota de crédito al cliente **no** es costo de la garantía: es una devolución (ya resta en la venta neta). Lo que pierde la empresa es la unidad que no recupera.

## 8. Pantallas (en grandes rasgos)

- **Consulta de garantía** (en la barra de la tienda y en el buscador general): escanear una serie o escribir un comprobante. Muestra el producto, la fecha de venta, la tienda, el comprobante, «Garantía vigente hasta el 31/03/2027» o «Vencida desde…», y sus casos anteriores. Botón «Recibir en garantía».
- **Recibir en garantía:** la venta y la unidad ya elegidas, el cliente (si la venta no tenía, se registra con nombre y teléfono, con el aviso de para qué se usa), la falla, los accesorios y el estado. Imprime la **constancia** (ticket de 80 mm o A4): número `GR-000001`, producto, serie, falla, accesorios, fecha y plazo estimado. Sin precios.
- **Garantías** (bandeja): casos por estado, tienda, proveedor y días abiertos, con filtro «vencidos con el proveedor» y «sin recoger». Desde el caso: enviar, anotar la respuesta, resolver y cerrar.
- **Resolver:** elige la resolución; si es cambio, escanea la unidad nueva; si es nota de crédito, abre la devolución del POS con la línea y la unidad ya marcadas.
- **Catálogo:** plazos de garantía en la marca y en el producto; casilla «Controla número de serie» y registro de series existentes (admin, 10.5e).
- **Escaneo de series** en recepción, transferencias, tomas, ajustes, caja, despacho y devolución (10.5e).
- **Análisis → Garantías** (sección 9).

## 9. Análisis → Garantías

Para admin y gerente (y operaciones, que negocia con los proveedores; sin costos de venta):

- **Tasa de fallas** por marca, modelo (producto) y proveedor, para un período de ventas:
  `casos procedentes de unidades vendidas en el período ÷ unidades vendidas en el período (netas de devoluciones que no fueron por falla)`, en %, con un decimal.
  - **Procedente** = caso cerrado como reparado, cambio o nota de crédito, o abierto aún. «No procede» y anulados no cuentan.
  - **Proveedor de la unidad:** el de la recepción de su serie; sin serie, el de la última recepción del SKU antes de la venta.
  - La tasa de un período reciente **sube con el tiempo** (las fallas llegan después): la pantalla muestra la antigüedad del período y marca «poca madurez» si aún no pasa la mitad del plazo de garantía.
  - Con menos de **20 unidades** vendidas, la tasa se muestra con el aviso «pocos datos» (GS-P14).
- **Tiempo de resolución:** días desde `recibido` hasta `cerrado` (mediana y el 90 % de los casos), por proveedor y por tienda; y días que pasa cada caso con el proveedor.
- **Costo de las garantías** (sección 7) por marca y proveedor, y como % de la venta sin IGV de esa marca en el período. Aparte, el costo «en riesgo».
- **Para decidir:** una tabla «Marcas y modelos a revisar» con los que superan el doble de la tasa promedio de su categoría.

## 10. Datos (borrador de la migración 0058)

- `marca.garantia_meses` y `producto.garantia_meses`, `producto.garantia_proveedor_meses` (`smallint`, nulos; de 1 a 60).
- `almacen.tipo` agrega `garantia` (uno por local tipo tienda, índice único parcial). La migración y el seed lo crean para cada tienda.
- `numero_serie`: `producto_id`, `sku_id`, `serie` (normalizada), `estado`, `almacen_id` (nulo si no está en un almacén), `venta_linea_id` (la última venta), `origen` (`inicial` | `compra` | `ajuste` | `reposicion_proveedor`), `created_*`, `updated_at`. **Único `(producto_id, serie)`.** Solo la escribe la función de kardex (y la activación).
- `numero_serie_movimiento` (solo se inserta): `numero_serie_id`, `movimiento_kardex_id` (nulo solo en la activación), estado anterior y nuevo, `fecha`. Así cada serie tiene su historia amarrada al kardex.
- `recepcion_linea_serie`: las series de una recepción sin orden que aún no entra al stock.
- `venta_linea_serie_pendiente` o una columna equivalente en `venta_linea`: unidades de chat o web por asignar (sección 4.4).
- `garantia_caso`: `numero` (`GR-000001`), `local_id`, `cliente_id`, `venta_id`, `venta_linea_id`, `sku_id`, `numero_serie_id` (nulo sin serie), `cantidad`, `falla`, `accesorios`, `estado`, `resolucion`, `proveedor_id`, `referencia_envio`, `diagnostico`, `costo_reparacion` `numeric(14,2)` y `paga_reparacion` (`empresa` | `proveedor`), `nota_credito_id`, `nota_proveedor` (serie, número y monto, texto), `venta_cambio_id`, `vence_garantia` (fecha), `por_excepcion` y su motivo, fechas y usuario de cada estado, `created_*`, `updated_at`.
- `garantia_evento` (solo se inserta).
- `movimiento_kardex`: tipos nuevos `ingreso_garantia`, `salida_garantia`, `salida_garantia_proveedor`, `ingreso_garantia_proveedor`, y llave `garantia_caso_id` como un origen más en el `CHECK` de un solo origen. La devolución por garantía usa `ingreso_devolucion` con su `devolucion_linea_id` (como hoy) y almacén de garantía.
- Permisos por columna para `aspire_app`; la app no borra (sin `DELETE`). La API de la tienda y analytics no leen `garantia_caso` (datos personales); analytics lee solo una vista sin cliente para la tasa de fallas. Auditoría en plazos, activación y desactivación de la serie, casos por excepción, anulaciones y costos.

## 11. Roles, permisos y datos personales (revisión manual)

### 11.1 Permisos

| Acción                                                                                                   | Quién                                                                                                                   |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `series.consultar` (consulta de garantía por serie o comprobante)                                        | admin, operaciones, encargada y vendedora (su tienda las ventas con cliente; la serie y el plazo en todas)              |
| Capturar series                                                                                          | Quien ya puede hacer la acción (recibir compra, transferir, contar, vender, despachar, devolver). No hay permiso aparte |
| `series.activar` (controla_serie y registro de series existentes)                                        | admin                                                                                                                   |
| `garantias.recibir` (abrir el caso y la constancia)                                                      | encargada y vendedora (su tienda), admin                                                                                |
| `garantias.gestionar` (enviar al proveedor, anotar la respuesta, costos, salida del almacén de garantía) | operaciones, admin; encargada (los de su tienda)                                                                        |
| `garantias.resolver` (resolver y cerrar con el cliente, incluida la nota de crédito y el reembolso)      | encargada (su tienda), admin                                                                                            |
| `garantias.excepcion` (abrir un caso vencido o sin garantía)                                             | admin                                                                                                                   |
| `garantias.plazos` (plazos en marca y producto)                                                          | admin                                                                                                                   |
| Análisis → Garantías                                                                                     | admin, gerente; operaciones sin montos de venta                                                                         |

- La **nota de crédito** de una garantía pide además `ventas.devolver` (la tiene la encargada), igual que en el POS: no se crea otra puerta para devolver dinero.
- `contador` ve las notas de crédito como siempre; no ve casos. `compras` ve los casos de sus proveedores en lectura (para negociar), sin datos del cliente. `ventas_online` puede consultar la garantía de sus pedidos y recibir el caso de un pedido por chat (lo trae una tienda o un courier).

### 11.2 ¿Hace falta el rol `soporte`? (GS-P9)

**No por ahora.** Los roles siguen a las personas (`organizacion.md` §3): hoy la posventa la hace Operaciones de tienda (encargada y vendedora) y el envío al proveedor, Supply chain (operaciones). Cuando entre alguien dedicado a servicio técnico, o llegue la Fase 3 (dispositivos y app), se crea `soporte` con una migración al `CHECK` del rol y estas acciones.

### 11.3 Datos personales (Ley 29733)

- El caso guarda el **cliente** (ficha existente) y **un teléfono de contacto**. Nada más: ni DNI si la venta no lo tenía, ni dirección.
- Si la venta fue sin cliente (boleta menor a S/ 700), se pide nombre y teléfono **solo para avisarle de su garantía**; la pantalla lo dice y se marca el consentimiento para ese fin.
- Ven el nombre y el teléfono quien tiene `garantias.recibir` o `garantias.resolver` en esa tienda, y el admin. Operaciones y compras ven el caso **sin** nombre ni teléfono (no los necesitan para tratar con el proveedor). La hoja que va al proveedor no lleva datos del cliente.
- La **falla** se describe sin datos personales; el formulario avisa que no se escriban contraseñas ni datos del equipo del cliente (por ejemplo, el PIN de un reloj).
- Nada de esto va a logs, a la API de la tienda ni a analytics.
- **Se borran** (nombre y teléfono; el caso queda) a pedido de la persona o, con el borrado automático encendido, a los 30 días de cerrar o anular el caso (`clientes.md` 14.8, C24 a C27; migración 0064). Un caso abierto frena el borrado. Un caso nuevo de una venta con ficha anonimizada se registra como venta sin cliente.

## 12. Decisiones para Andrés (recomendación primero)

| #                              | Pregunta                                                                                                         | Recomendación                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GS-P1**                      | ¿Se construye ya o se deja preparado? Hoy se vende sobre todo ropa y calzado y aún no hay un producto con serie. | **Construir ya lo útil para la ropa y el calzado y dejar la serie lista sin pantallas.** Ya: plazos por marca y producto, casos de garantía para cualquier producto, almacén de garantía, costo y Análisis (10.5b, 10.5c y 10.5d). La serie: reglas, tablas y servicios en 10.5b y 10.5c (la migración es la misma y el cuadre con el kardex queda probado), pero sus pantallas de escaneo (10.5e) **esperan al primer producto tecnológico**. Ejemplo de lo que sirve hoy: una zapatilla que se despega a los 2 meses ya no entra en la devolución de 15 días del POS; con el caso se recibe, va al proveedor y queda medido cuánto falla esa marca. Alternativas: todo ya (10.5e incluida), o nada hasta tener tecnología. |
| **GS-P2** (contador o abogado) | ¿Qué plazos de garantía?                                                                                         | **Cargar el de cada marca** según lo que ofrece el proveedor, y que el contador o un abogado confirmen el **plazo legal mínimo** por tipo de producto (no está en las specs y no se inventa). Ejemplo: si un reloj trae 12 meses de la marca, se carga 12 en la marca; si la ley pide más para algo, se pone en el producto.                                                                                                                                                                                                                                                                                                                                                                                                 |
| **GS-P3**                      | ¿La serie es única por producto o en toda la empresa?                                                            | **Por producto (modelo).** Dos marcas pueden numerar igual («000123»); el mismo modelo no. Una serie única en toda la empresa rechazaría una unidad buena solo porque otra marca usa el mismo número.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **GS-P4**                      | Si se activa la serie en un producto que ya tiene stock, ¿qué pasa?                                              | **Registro de series existentes**: se escanea cada unidad de cada almacén y solo se activa si cuadra con el stock, sin tránsito ni pedidos sin despachar. Ejemplo: 4 relojes en TDA1 y 2 en el central → 6 series; si en TDA1 se encuentran 3, primero toma y ajuste. Alternativa descartada: activar sin series para lo que ya hay (dejaría unidades sin rastro y rompería el cuadre).                                                                                                                                                                                                                                                                                                                                      |
| **GS-P5**                      | ¿La serie va en el comprobante electrónico?                                                                      | **No: va en el ticket y en el ERP.** En chat y web el comprobante se emite al pagar, antes de saber qué unidad sale; ponerla solo en caja haría dos reglas. Alternativa: agregarla a la descripción en caja (y el contador confirmar que no hace falta en los demás).                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **GS-P6** (contador)           | El cambio por otra unidad igual, ¿lleva comprobante?                                                             | **No: es una reposición sin comprobante**; sale la buena y entra la fallada, con el caso como documento. El cliente no paga de nuevo. Alternativa: nota de crédito + venta nueva por el mismo monto (dos comprobantes por un cambio, más trabajo, mismo resultado). El contador confirma.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **GS-P7**                      | ¿Cuándo se usa la devolución por falla del POS y cuándo un caso?                                                 | **POS:** falla evidente dentro de 15 días, sin serie, resuelta en el mostrador. **Caso:** con serie, fuera de los 15 días, o si hay que revisarlo o enviarlo (sección 6.1). La nota de crédito del caso usa la misma función del POS.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **GS-P8**                      | Tras un cambio, ¿el plazo empieza de nuevo?                                                                      | **No: conserva el que le quedaba a la original.** Ejemplo: reloj de 12 meses cambiado al mes 10 → le quedan 2 meses. Alternativa: plazo nuevo completo (más generoso, más costo). Si la ley pide otra cosa, lo dice GS-P2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **GS-P9**                      | ¿Hace falta el rol `soporte`?                                                                                    | **No por ahora**: encargada y vendedora reciben, operaciones gestiona con el proveedor, encargada resuelve. Se crea cuando haya alguien de servicio técnico o en la Fase 3.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **GS-P10**                     | ¿Se recibe un producto con garantía vencida o sin garantía?                                                      | **Sí, solo por excepción del admin con motivo** (queda auditado y la Análisis lo separa). Ejemplo: cliente frecuente con un reloj vencido hace 5 días. Sin la excepción: `GARANTIA_VENCIDA`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **GS-P11**                     | ¿Cuándo avisar de una unidad olvidada en el almacén de garantía?                                                 | **A los 60 días** sin caso con el proveedor, en «Pendientes» de operaciones.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **GS-P12** (abogado)           | ¿Qué se hace con lo que el cliente no recoge?                                                                    | **A los 90 días** pasa a «Sin recoger» y se le avisa de nuevo; el ERP no lo da de baja ni lo vende. Qué hacer después (y el aviso en la constancia) lo define el negocio con su asesor legal.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **GS-P13**                     | ¿Se cobra reparación fuera de garantía?                                                                          | **No en la 10.5.** Sería una venta de servicio con comprobante; se especifica aparte si aparece la necesidad.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **GS-P14**                     | ¿Desde cuántas unidades se confía en la tasa de fallas?                                                          | **20 unidades vendidas** en el período; con menos se muestra con el aviso «pocos datos».                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## 13. Casos de prueba (los aprueba Andrés)

**Datos de los casos.** Tiendas TDA1 y TDA2, almacén central CEN. Reloj deportivo **«Pulso X2»** (marca ficticia **Kova**, `controla_serie`), precio **S/ 599.00**, costo promedio sin IGV **S/ 300.000000**, garantía de la marca **12 meses**, proveedor **Distribuidora Andina**. Zapatilla **«Runner Pro»** (marca ficticia **Trotto**, sin serie), precio **S/ 289.90**, costo **S/ 140.000000**, garantía de la marca **6 meses** (plazos de ejemplo; los reales los da GS-P2). Montos sin IGV salvo que se diga.

### 13.1 Serie y kardex

| #     | Caso                                                                              | Resultado                                                                                                        |
| ----- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| GS-01 | Recepción en CEN de 3 Pulso X2 con series «sn-0001 », «SN-0002», «SN-0003»        | Ingreso de 3 al kardex; series `SN-0001`, `SN-0002`, `SN-0003` `en_stock` en CEN, origen `compra`                |
| GS-02 | Recepción de 3 Pulso X2 escaneando solo 2 series                                  | `SERIES_INCOMPLETAS`; no entra nada                                                                              |
| GS-03 | Recepción de un Pulso X2 con serie `SN-0002`, que ya existe                       | `SERIE_DUPLICADA`; no entra nada                                                                                 |
| GS-04 | Recepción de un reloj de **otro modelo** con serie `SN-0002`                      | Entra: la unicidad es por producto (GS-P3)                                                                       |
| GS-05 | Serie «AB» (2 caracteres) o con «#»                                               | `SERIE_INVALIDA`                                                                                                 |
| GS-06 | Transferencia CEN → TDA1 de `SN-0001` y `SN-0002`; TDA1 recibe solo `SN-0001`     | `SN-0001` `en_stock` en TDA1; `SN-0002` sigue `en_transito`, en el ajuste `diferencia_transferencia` en borrador |
| GS-07 | Al recibir esa transferencia, TDA1 escanea `SN-0003`, que no venía                | No entra (sobrante, como hoy); `SN-0003` sigue `en_stock` en CEN                                                 |
| GS-08 | Venta en caja de TDA1 de `SN-0001`                                                | Salida de kardex de 1; `SN-0001` `vendida` con la línea; el ticket dice «S/N: SN-0001»                           |
| GS-09 | Venta en caja de TDA1 de `SN-0003`, que está en CEN                               | `SERIE_NO_DISPONIBLE`                                                                                            |
| GS-10 | Dos cajas de TDA1 cobran `SN-0004` a la vez                                       | Una venta pasa; la otra `SERIE_NO_DISPONIBLE` y no mueve stock                                                   |
| GS-11 | Pedido por chat de 1 Pulso X2 pagado desde CEN (2 en stock, 2 series en CEN)      | Existencia CEN 1; series `en_stock` 2; cuadre: 2 = 1 + 1 por asignar ✔                                           |
| GS-12 | Ese pedido se despacha sin escanear serie                                         | `SERIES_INCOMPLETAS`; sigue `pagado`                                                                             |
| GS-13 | Se despacha escaneando `SN-0005`                                                  | `SN-0005` `vendida` con la línea del pedido; cuadre 1 = 1 + 0 ✔                                                  |
| GS-14 | Devolución en caja de una venta de `SN-0001` escaneando `SN-0007` (de otra venta) | `SERIE_NO_ES_DE_LA_VENTA`                                                                                        |
| GS-15 | Anulación en el mismo turno de la venta de `SN-0001`                              | `SN-0001` vuelve `en_stock` en TDA1 con el reingreso del kardex                                                  |
| GS-16 | Ajuste `dañado` de 1 Pulso X2 en TDA1 sin elegir serie                            | `SERIES_INCOMPLETAS`; eligiendo `SN-0001`, sale y queda `baja`                                                   |

### 13.2 Tomas y activación

| #     | Caso                                                                                      | Resultado                                                                                               |
| ----- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| GS-17 | Toma en TDA1: sistema `SN-0010`, `SN-0011`; se escanean `SN-0010` y `SN-0099` (no existe) | Ajuste `conteo`: sale `SN-0011` (`baja`), entra `SN-0099` nueva; cantidad final 2                       |
| GS-18 | Toma en TDA1 escanea `SN-0020`, que figura en CEN                                         | No se ajusta: «serie en otro lugar»; el ajuste no se aprueba hasta resolverla (`SERIE_EN_OTRO_ALMACEN`) |
| GS-19 | Activar la serie en un producto con 4 en TDA1 y 2 en CEN, escaneando 4 y 2 series         | Se activa; 6 series `en_stock` origen `inicial`; **ningún** movimiento de kardex; auditoría             |
| GS-20 | La misma activación escaneando 3 en TDA1                                                  | `SERIES_NO_CUADRAN`; no se activa nada                                                                  |
| GS-21 | Activar con 1 unidad en tránsito o un pedido pagado sin despachar                         | `PRODUCTO_EN_MOVIMIENTO`                                                                                |
| GS-22 | Desactivar la serie con 2 unidades en stock                                               | `PRODUCTO_CON_STOCK`                                                                                    |

### 13.3 Plazo

| #     | Caso                                                               | Resultado                                                                                                         |
| ----- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| GS-23 | Pulso X2 vendido el 31/03/2026, 12 meses                           | Vence el 31/03/2027; el caso del 31/03/2027 a las 23:59 (Lima) se recibe                                          |
| GS-24 | Venta del 31/01/2026 con 1 mes de garantía                         | Vence el 28/02/2026                                                                                               |
| GS-25 | Runner Pro con la marca en 6 meses y el producto en 3              | Manda el producto: 3 meses                                                                                        |
| GS-26 | Producto sin plazo en marca ni producto, con falla                 | Sin garantía comercial: `GARANTIA_NO_APLICA`; dentro de 15 días, la devolución por falla del POS sigue disponible |
| GS-27 | Pedido por chat pagado el 10/01 y despachado el 12/01, 6 meses     | Vence el 12/07                                                                                                    |
| GS-28 | Caso el 01/04/2027 de la venta del GS-23                           | `GARANTIA_VENCIDA`; el admin lo abre por excepción con motivo (`por_excepcion`)                                   |
| GS-29 | Reloj cambiado el 31/01/2027 (venta original 31/03/2026, 12 meses) | La unidad nueva vence el 31/03/2027 (GS-P8)                                                                       |

### 13.4 Casos, stock y dinero

| #     | Caso                                                                                                                                                                  | Resultado                                                                                                                                                                                                                                                                                                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GS-30 | Runner Pro vendida el 10/01 a S/ 289.90; falla el 02/04 (pasaron 15 días). Devolución por falla en el POS sin caso                                                    | El POS la rechaza por plazo; la pantalla ofrece «Recibir en garantía»                                                                                                                                                                                                                                                                        |
| GS-31 | Mismo producto: caso recibido, resuelto con **nota de crédito** y reembolso en efectivo                                                                               | Nota de crédito de S/ 289.90 (función del POS, motivo falla, con el número del caso); egreso del turno S/ 289.90; `ingreso_devolucion` de 1 al **almacén de garantía de TDA1** al costo de la venta (140.00); el stock vendible de TDA1 no cambia                                                                                            |
| GS-32 | Pulso X2 `SN-0001` (vendido a costo 300.00) se cambia por `SN-0008`                                                                                                   | `salida_garantia` de `SN-0008` de TDA1 al promedio; `ingreso_garantia` de `SN-0001` al almacén de garantía a 300.00; sin comprobante; `SN-0008` `vendida` ligada a la misma venta y al caso; `SN-0001` `en_garantia`                                                                                                                         |
| GS-33 | El proveedor repone `SN-0001` con `SN-0050`                                                                                                                           | Sale `SN-0001` (`devuelta_proveedor`) y entra `SN-0050` a CEN a 300.00 (`reposicion_proveedor`); costo del caso 0.00                                                                                                                                                                                                                         |
| GS-34 | El proveedor no cubre `SN-0001`                                                                                                                                       | Ajuste `dañado` del almacén de garantía; costo de unidades 300.00                                                                                                                                                                                                                                                                            |
| GS-35 | El proveedor da una nota de crédito de 250.00 por `SN-0001`                                                                                                           | Sale `SN-0001`; costo de unidades 50.00                                                                                                                                                                                                                                                                                                      |
| GS-36 | Reparado por el servicio técnico; la empresa paga S/ 45.00                                                                                                            | Sin kardex ni nota de crédito; costo de reparación 45.00; `SN-0001` sigue `vendida`                                                                                                                                                                                                                                                          |
| GS-37 | Respuesta «no procede» (golpe)                                                                                                                                        | Se devuelve la unidad al cliente; sin kardex ni dinero; el caso no cuenta en la tasa de fallas                                                                                                                                                                                                                                               |
| GS-38 | Se abre un segundo caso para `SN-0001` con uno abierto                                                                                                                | `CASO_YA_ABIERTO`                                                                                                                                                                                                                                                                                                                            |
| GS-41 | El proveedor da una nota de crédito de 320.00 por `SN-0001` (costo 300.00)                                                                                            | Sale `SN-0001`; costo de unidades **0.00**, nunca negativo; los 20.00 de excedente no son ganancia de la garantía en Análisis                                                                                                                                                                                                                |
| GS-42 | La encargada devuelve `SN-0001` en el POS por falla con «Va a garantía con el proveedor» (sin caso); 61 días después operaciones la manda al proveedor, que la repone | Entra al almacén de garantía al costo de la venta y queda registrada como unidad en garantía, **sin caso**; sale en «Pendientes» a los 60 días; cuenta como falla en la tasa de su modelo; se liquida igual que la de un caso (repone, nota de crédito o no cubre): sale `SN-0001` (`devuelta_proveedor`) y entra la repuesta al mismo costo |

### 13.5 Análisis y permisos

| #     | Caso                                                                                                              | Resultado                                                                                                 |
| ----- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| GS-39 | Kova en ene–jun: 40 vendidos (2 devueltos sin falla), 3 casos procedentes y 1 «no procede»                        | Tasa = 3 ÷ 38 = **7,9 %**; con 15 vendidos se mostraría con «pocos datos»                                 |
| GS-40 | Una vendedora intenta resolver un caso con nota de crédito; operaciones abre un caso y ve el teléfono del cliente | `NO_AUTORIZADO` en ambos: la vendedora recibe, no resuelve; operaciones ve el caso sin nombre ni teléfono |

## 13b. Agregado al implementar la 10.5b (2026-12-19)

Reglas puras en `packages/core/src/series/reglas.ts` y `packages/core/src/garantias/reglas.ts`, con una prueba por caso aprobado (GS-01 a GS-40 en lo que tienen de regla pura).

- **Pasan a la 10.5c:** los permisos `series.*` y `garantias.*` en `core/acceso/permisos.ts` y la exportación de `garantias` y `series` en `core/index.ts` (no se tocaron para no chocar con la 10.4b, que trabaja en esos archivos en paralelo). También va en la 10.5c que la devolución del POS (`calcularDevolucion`) acepte el plazo de la garantía en vez de los 15 días cuando la abre un caso (sección 6.1).
- **Lecturas de la spec (sin regla nueva):**
  - Nota del proveedor mayor o igual al costo de la unidad: costo 0.00. Aprobado por Andrés como caso GS-41 (sección 14).
  - Un caso `respondido` con respuesta «no procede» y aún sin cerrar tampoco cuenta en la tasa de fallas (GS-37), aunque esté abierto.
  - Los avisos de 60 y 90 días se cumplen ese mismo día («a los 60 días», GS-P11; «a los 90 días», GS-P12), en días de calendario de Lima.
  - Desactivar la serie también exige que no haya unidades en tránsito (son stock). Con casos abiertos el error es `GARANTIAS_ABIERTAS`; sin motivo, `MOTIVO_REQUERIDO`.
  - En una toma, una serie que figura vendida se lista para revisar la venta y no bloquea la aprobación (solo bloquea «serie en otro lugar», `SERIE_EN_OTRO_ALMACEN`). Una serie en baja, en garantía o devuelta al proveedor que aparece se trata como «en otro lugar».
  - Tiempo de resolución: la mediana lleva un decimal y el 90 % se toma por rango (el caso en la posición ⌈0,9·n⌉).
  - Errores nuevos con código propio: `PLAZO_INVALIDO`, `PEDIDO_SIN_DESPACHAR`, `TRANSICION_INVALIDA`, `RESOLUCION_REQUERIDA`, `CANTIDAD_INVALIDA` y `CANTIDAD_EXCEDE` (cantidad del caso).

## 13c. Agregado al implementar la 10.5c (2026-12-21)

Migración 0058, servicios en `packages/core/src/series/` y `packages/core/src/garantias/`, permisos en `core/acceso/permisos.ts` y Análisis → Garantías en `core/analisis/servicio-garantias.ts`. Sin pantallas (10.5d y 10.5e).

- **Cómo viajan las series:** `registrarMovimientos` recibe las series de cada movimiento y las aplica en la misma transacción (`numero_serie` y su historial `numero_serie_movimiento`, ligado a la fila del kardex). Así venta, anulación, devolución, ajustes, tomas, transferencias, recepciones (con y sin orden, e importación), pedidos por chat y web y garantía usan una sola puerta. Las series se bloquean después de las existencias y en orden de serie (4.7).
- **Recepción:** las series escaneadas se guardan con la línea (`recepcion_linea_serie`) y se crean cuando la mercadería entra al stock (al recibir contra una orden, o al liberarse la recepción sin orden).
- **Pedidos por chat y web:** la salida al pagar deja la serie «por asignar» (`venta_linea_serie_pendiente`); el despacho y la entrega de un recojo reciben las series por SKU y no pasan sin ellas (`SERIES_INCOMPLETAS`). La cancelación de un pedido pagado antes del despacho quita lo que estaba por asignar.
- **Tomas:** un SKU con serie se cuenta escaneando la serie (cada lectura vale 1; `SERIE_REQUERIDA`, `SERIE_DUPLICADA`). Al cerrar, su línea del ajuste `conteo` se arma por series (faltantes salen, sobrantes entran, «en otro lugar» bloquea la aprobación).
- **Almacén de garantía:** la 0058 lo crea en cada tienda existente; si falta, se crea al primer uso (como el de personalización). Un ajuste manual en ese almacén solo puede sacar (dañado, merma): nada entra a mano (`ALMACEN_GARANTIA`). No es origen ni destino de transferencias ni lleva stock mínimo.
- **Caso cerrado y la unidad con el proveedor:** el caso con el cliente se cierra antes de que responda el proveedor por la unidad fallada; esa respuesta (repone, nota del proveedor, no cubre) se registra después sobre el caso cerrado (`liquidarUnidad`). Un trigger de la 0058 deja cambiar, en un caso cerrado, solo esas columnas (destino de la unidad, nota del proveedor, ajuste dañado, serie repuesta, proveedor y venta del cambio).
- **«No cubre»:** crea el ajuste `dañado` en borrador en el almacén de garantía, que se aprueba como cualquier ajuste; el caso queda con destino `danado` desde que se crea el ajuste.
- **Permiso `garantias.ver`** (nuevo, solo lectura): admin, operaciones, compras y ventas_online en todas; encargada y vendedora en su tienda. Es el «compras ve los casos en lectura» de 11.1.
- **Datos personales (11.3):** el caso guarda siempre un teléfono de contacto y el nombre solo si la venta fue a VARIOS (con el consentimiento). Ven nombre y teléfono quien tiene `garantias.recibir` o `garantias.resolver` en esa tienda; la auditoría del caso no los guarda.
- **Auditoría:** enviar, responder, liquidar la unidad y anotar la venta del cambio se registran como `modificar` con el detalle (la lista de acciones de auditoría no cambia). El historial propio del caso está en `garantia_evento`.
- **Análisis → Garantías:** el costo se cuenta por los casos **cerrados en el período** (fecha de cierre); la tasa, por las unidades **vendidas** en el período. Proveedor de la unidad: el de la recepción de su serie; sin serie, el de la última recepción liberada del SKU antes de la venta. Operaciones lo ve sin el % sobre la venta.
- **Personalización:** un producto con serie no se puede mandar a personalizar todavía (el movimiento pide series que la personalización no captura). Entra con la 10.5e si hace falta.
- **Devolución por falla del POS a garantía (GS-42, aprobado el 2026-12-21):** la casilla de 6.1 deja la unidad registrada en `garantia_unidad` (una fila por línea devuelta, con su costo de venta), sin caso. `liquidarUnidadDevuelta` la liquida con la misma lógica que `liquidarUnidad` (el kardex lleva `garantia_unidad_id` en vez del caso); sale en `unidadesOlvidadas` y cuenta en la tasa de fallas (`tasaDeFallas`, `fallasSinCaso`) y en el costo de Análisis, por la fecha en que entró a garantía.

## 13d. Agregado al implementar la 10.5d (2026-12-22)

Pantallas y e2e en `apps/erp` (sin migración ni reglas nuevas). Sin pantallas de escaneo de serie (10.5e, GS-P1).

- **Rutas:** `/garantias` (bandeja con filtro por estado, «Sin recoger» y pendientes), `/garantias/consulta` (serie o comprobante), `/garantias/recibir` (formulario; la excepción del admin con motivo solo aparece si la unidad está vencida o sin garantía), `/garantias/[id]` (detalle, historial y las acciones que el rol y la tienda permiten), `/garantias/almacen` (unidades en el almacén de garantía y su liquidación), `/hojas/garantia/[id]` (constancia en A4 o, con `?formato=rollo`, en 80 mm) y `/analisis/garantias`. Los plazos van en «Categorías y tallas» (por marca) y en la ficha del producto (también el del proveedor), solo para el admin.
- **Menú:** «Garantías» en Ventas y caja, «Almacén de garantía» en Inventario (con el número de unidades olvidadas, GS-P11, en la insignia) y «Garantías» en Análisis. La consulta es un botón de la bandeja.
- **Devolución del POS:** casilla «Va a garantía con el proveedor» cuando el motivo es falla (GS-42), y un enlace «Recibir en garantía» a la consulta con el comprobante (GS-30).
- **Lecturas nuevas en `core`** (solo lecturas, en `garantias/servicio-lecturas.ts`, con su prueba de integración): `unidadesEnAlmacenGarantia` (casos y devoluciones por falla, con el costo en riesgo solo para quien tiene `costos.ver`), `detalleCasoGarantia` (el caso con nombres, historial y costo; sin nombre ni teléfono del cliente para operaciones y compras), nombres y días abiertos en `bandejaGarantias`, y `plazosGarantiaMarcas` y `plazosGarantiaProducto`.
- **Nota de crédito:** desde el caso se usa la misma función de la devolución del POS (`cerrarCasoConNotaCredito`) con el equipo de caja vinculado y su turno abierto; la nota se ve desde el caso. No se pide PIN de aprobación en esta pantalla: quien resuelve (encargada, admin) ya tiene `ventas.devolver`.
- **Pendiente para la coordinadora:** las tarjetas de pendientes del inicio (D2) las arma `pendientesInicio` en `core`; aquí los avisos de 60 y 90 días salen en la insignia del menú, en la bandeja y en el almacén. Falta sumarlos a esa lectura.
- **Límites que quedan:** quien tiene `garantias.gestionar` pero no `proveedores.gestionar` (la encargada) no ve la lista de proveedores para enviar un caso: lo envía operaciones. La unidad de una devolución por falla no muestra su serie (la tabla `garantia_unidad` no la guarda; sigue en el kardex).

## 13e. Agregado al implementar la 10.5e (2026-12-30)

**Cambio de lo aprobado en GS-P1:** el 2026-12-30 Andrés pidió «empieza a terminar lo que falta» tras la reunión con el contador; la coordinación eligió construir ya la 10.5e (en vez de esperar al primer producto tecnológico) y se le avisó en el chat del proyecto. Sin migración. Se entrega en partes, cada una con su PR.

**Parte 1 (recepciones, importación, transferencias, ajustes y ficha del producto):**
- **Ficha del producto:** tarjeta «Número de serie» con el estado, el aviso de descuadre y, para el admin (`series.activar`), «Activar» (con el registro de series existentes por SKU y almacén, sección 4.6) o «Desactivar» (con motivo). No se ofrece si el producto paga ICBPER.
- **Campo de series** (`componentes/campo-series.tsx`): se escanea o escribe y Enter agrega; se guarda sin espacios ni guiones en los bordes y en mayúsculas; no repite; muestra «n de m series».
- **Recepción contra orden e importación:** al escanear un SKU con serie aparece su fila de series y la cantidad es el número de series escaneadas (sección 4.3).
- **Compra sin orden — regla nueva:** las series se exigen completas **al registrar** la compra (una por unidad de la línea, `SERIES_INCOMPLETAS`), no recién al liberar. Antes se guardaba con las que hubiera y la liberación fallaba sin poder corregir la línea. La serie repetida se sigue detectando al liberar (`SERIE_DUPLICADA`), como dice la sección 4.3.
- **Ajustes:** cada línea de un SKU con serie pide las series que entran o salen.
- **Transferencias:** al enviar se escanean las series que salen; al recibir (ciega), las que llegan.
- **Guía electrónica:** una transferencia con serie **todavía no emite guía desde el ERP** (`GUIA_CON_SERIE`, `facturacion.md` 13.6): SUNAT pide la serie en la descripción y esas series se capturarían al emitir. Mientras tanto se usa «Registrar guía hecha en SUNAT». Queda como parte 5.

**Parte 2 (tomas):**
- **Conteo:** al escanear el código de un producto con serie la pantalla pasa a «Serie de …» y cada serie que se escanea cuenta 1 (sin cantidad). «Otro producto» vuelve al código. Una serie repetida en la misma ronda se rechaza («ya se contó»).
- **Ajuste de la toma:** el detalle del ajuste muestra por línea las series que entran, las que salen y las que figuran en otro lugar (que impiden aprobar, 4.5). La comparación ya la hacía `core` al cerrar (13c).

**Parte 3 (caja):**
- **Venta:** el lector acepta la serie sola: si coincide con una única unidad `en_stock` en el almacén de la caja, agrega su producto con esa serie (4.3). Si se escanea el código del producto, suma la unidad y la línea muestra «n de m series»; la serie siguiente completa esa unidad sin sumar otra. Una serie repetida en la venta se avisa. Bajar la cantidad quita las últimas series. `core` sigue validando al cobrar.
- **Devolución:** en una línea con serie se escanean las que vuelven; se muestran las vendidas en esa compra como ayuda. `core` rechaza la que no es de la venta (`SERIE_NO_ES_DE_LA_VENTA`).
- **Ticket (GS-P5):** cada línea con serie imprime «Serie: …» o «Series: …». No va en el comprobante electrónico.
- **Anulación:** sin pantalla nueva: las series vuelven solas (ya en `core`).
- `core`: `buscarParaVender` (serie sola y `controlaSerie`), `buscarVentaParaDevolver` (`controlaSerie` y `seriesVendidas` por línea) y `leerTicket` (series por línea). Solo lecturas.

**Parte 4 (despacho y recojo de pedidos por chat y web):**
- El detalle del pedido pagado lista las unidades con serie por asignar (`seriesPorAsignarDeVenta`, solo lectura dentro de `obtenerPedido` y `obtenerPedidoWeb`). En «Despachar» y en «Entregar el recojo» se escanea una serie por unidad; `core` las valida (`en_stock` en el almacén de salida, completas: GS-12). Un recojo sin productos con serie sigue con el botón de siempre.

**Pendiente (decidido por Andrés, 2026-12-30):** la parte 5, guía electrónica con series, **se deja para cuando llegue el primer producto con serie**. Mientras tanto, las transferencias con serie usan «Registrar guía hecha en SUNAT». Necesitará una migración y probar el formato contra el demo de Nubefact en local.

## 14. Revisión

- **2026-12-19:** spec escrita (Opus, 10.5a).
- **2026-12-19 (Andrés):** aprobados los casos GS-01 a GS-40 y las decisiones GS-P1 a GS-P14 tal como están recomendadas en la sección 12:
  - **GS-P1 (elegida de forma explícita, «Lo útil ya, serie sin pantallas»):** se construyen ya los plazos, los casos de garantía, el almacén de garantía, el costo y Análisis → Garantías (10.5b, 10.5c y 10.5d). La serie entra con reglas, tablas y servicios en la 10.5b y la 10.5c; la 10.5e (pantallas de escaneo) **espera al primer producto tecnológico**.
  - **GS-P2:** plazo de cada marca, con excepción por producto; el plazo legal mínimo lo confirman el contador o un abogado.
  - **GS-P3:** la serie es única por producto (modelo).
  - **GS-P4:** activar la serie con stock exige el registro de series existentes que cuadre con el stock, sin tránsito ni pedidos sin despachar.
  - **GS-P5:** la serie va en el ticket y en el ERP, no en el comprobante electrónico.
  - **GS-P6 (elegida de forma explícita, «Sin comprobante»):** el cambio por otra unidad igual es una reposición sin comprobante.
  - **GS-P7:** devolución por falla del POS para lo evidente, hasta 15 días y sin serie; caso de garantía para el resto.
  - **GS-P8 (elegida de forma explícita, «Los 2 meses que quedaban»):** tras un cambio, la unidad nueva conserva el plazo que le quedaba a la original.
  - **GS-P9:** sin rol `soporte` por ahora.
  - **GS-P10:** caso vencido o sin garantía solo por excepción del admin, con motivo.
  - **GS-P11:** aviso a los 60 días de una unidad en el almacén de garantía sin caso con el proveedor.
  - **GS-P12:** a los 90 días, lista «Sin recoger» y nuevo aviso; el ERP no da de baja ni vende la unidad.
  - **GS-P13:** sin reparación cobrada fuera de garantía en la 10.5.
  - **GS-P14:** tasa de fallas con aviso «pocos datos» bajo 20 unidades vendidas.
  - **GS-P2, GS-P6 y GS-P12** se confirman con el contador o el abogado antes de usarlas con comprobantes reales o con clientes.
- **2026-12-21 (Andrés, al implementar la 10.5c):** caso nuevo **GS-42**. La unidad que la devolución por falla del POS manda al almacén de garantía se liquida con el proveedor (repone, nota de crédito o no cubre) con la misma lógica que la de un caso cerrado, sin crear un caso falso; sale en el aviso de 60 días y cuenta en la tasa de fallas (opción elegida: «Igual que un caso»).
- **2026-12-19 (Andrés, al implementar la 10.5b):** caso nuevo **GS-41**. Si la nota de crédito del proveedor cubre el costo de la unidad o más, el costo de unidades de la garantía es S/ 0.00, nunca negativo; el excedente no se cuenta como ganancia de la garantía en Análisis (opción elegida: «Costo S/ 0.00»).
