# Módulo: compras locales (proveedores, orden de compra, recepción y factura del proveedor)

**Estado:** aprobada por Andrés el 2026-11-12, con los roles nuevos `compras` y `gerente` y la liberación por monto.
**Roadmap:** V1, paso 6. **Tablas:** `docs/modelo-datos.md`, secciones 6 (`proveedor`) y 8 (con los cambios de la sección 12 de esta spec).

## 1. Objetivo

Que toda la mercadería comprada a mayoristas locales entre al stock por un documento, con su **costo real**, y que la factura del proveedor quede registrada con su IGV para el contador. Desde aquí el costo promedio deja de ser el del inventario inicial (a veces estimado) y pasa a ser el de las compras de verdad.

## 2. Alcance

**Entra en V1 (este paso)**

- Maestro de **proveedores**.
- **Orden de compra** (OC): borrador, **liberación por monto** (1, 2 o 3 personas), recepción parcial o total, cierre y anulación.
- **Recepción** de mercadería, con o sin orden (la compra sin orden también pasa por liberación): es lo único que mueve el kardex (`ingreso_compra`) y recalcula el costo promedio.
- **Etiquetas** desde la recepción: una por unidad recibida.
- **Factura del proveedor**: registro con base, IGV y total por línea, ligada a una o varias recepciones.
- Consultas: órdenes por estado, pendiente por recibir, recepciones sin factura y diferencias de costo entre recepción y factura.

**No entra**

- Importaciones y prorrateo de gastos (flete, seguro, ad valorem, agente) al costo: Fase 2. Un flete en la factura local se registra como línea de gasto y **no** entra al costo del SKU.
- Cuentas por pagar, pagos al proveedor y conciliación: Fase 2. Aquí solo queda la fecha de vencimiento.
- Asientos contables y registro de compras electrónico: Fase 2 (los datos quedan listos por línea).
- Devolución de mercadería al proveedor y notas de crédito del proveedor: se revisa después del piloto. Si la mercadería fallada no vuelve, sale con un ajuste `dañado`.
- Corrección del costo ya ingresado cuando la factura trae otro valor (solo se reporta la diferencia; ver sección 7).
- Stock mínimo y sugerencias de compra.
- Otra moneda que no sea soles.

## 3. Proveedores

- Datos: tipo y número de documento (RUC), razón social, contacto, teléfono, correo, dirección, `activo`.
- El RUC se valida (11 dígitos y dígito verificador) y es único. Un proveedor no se borra, se desactiva; uno inactivo no admite órdenes nuevas.
- El nombre y el teléfono del contacto son datos personales: solo los ve quien tiene `proveedores.gestionar`.
- No se consulta el RUC en SUNAT por ahora: se escribe a mano.

## 4. Montos de compra (funciones puras de `core`, con TDD)

- Cada línea guarda `valor_unitario` **sin IGV** en `numeric(14,6)`, y `base_imponible`, `igv` y `total` en `numeric(14,2)`.
- **Precio escrito sin IGV:** `base = cantidad × valor_unitario` (redondeada a 2), `igv = base × 18 %` (redondeado a 2), `total = base + igv`.
- **Precio escrito con IGV o total de la línea:** el total es lo que se paga y no cambia ni un céntimo; `base = total ÷ 1.18` (redondeada a 2) e `igv = total − base`. Ejemplo: 3 unidades a S/ 25.00 → total 75.00, base 63.56, IGV 11.44.
- Los totales del documento son la **suma de sus líneas** (no se recalcula el IGV sobre la base total).
- El precio debe ser mayor que cero: la mercadería de regalo se registra con el total de la línea.
- **Al digitar** se puede escribir el precio sin IGV, con IGV, o el **total de la línea** (lo que suele traer la factura del mayorista); el sistema calcula el valor unitario con 6 decimales. Así una promoción «12 al precio de 11» se registra como 12 unidades con el total de 11, y el costo unitario sale solo.
- Afectación del IGV por línea (por defecto `10`, gravado). Una línea exonerada o inafecta no lleva IGV.
- **Costo que entra al kardex**, según el comprobante con que se compra (se marca en la orden o en la recepción sin orden):
  - **Con factura:** el valor unitario sin IGV (el IGV es crédito fiscal). 10 pelotas a S/ 23.60 → costo S/ 20.00.
  - **Con boleta o sin comprobante:** no hay crédito fiscal, así que el costo es **todo lo pagado** (`total de la línea ÷ cantidad`). 10 pelotas a S/ 23.60 → costo S/ 23.60.
  - Lo normal será comprar con factura; las compras sin factura se listan en un reporte para que no crezcan sin que nadie lo note.

## 5. Orden de compra y liberación por monto

- Estados: `borrador` → `por_liberar` → `emitida` (con todas sus liberaciones) → `recibida_parcial` → `recibida`; `rechazada` (alguien no la liberó); `cerrada` (se recibió una parte y el resto ya no llegará); `anulada` (solo sin recepciones).
- **Crear** (`compras.gestionar`): proveedor, almacén de destino, fecha, **comprobante esperado** (factura, por defecto; o boleta / sin comprobante) y líneas (SKU, cantidad, precio). Se buscan SKUs por nombre o código, o escaneando. Muestra el último costo de compra y el promedio vigente como referencia.
- **Enviar a liberación:** quien la creó la pasa a `por_liberar`. Desde ahí no se edita; para cambiarla, la retira a `borrador` y las liberaciones que tuviera dejan de contar (quedan como historial; al enviarla de nuevo empieza otra ronda).
- **Emitida:** tampoco se edita. Si cambió algo, se anula y se hace otra (o se recibe lo que llegó y se cierra).
- **Hoja de la orden** (A4) para imprimir o enviar al proveedor por WhatsApp como PDF del navegador; solo desde `emitida`.
- El estado de recepción se calcula con lo recibido por línea: algo pendiente → `recibida_parcial`; nada pendiente → `recibida`.
- Auditoría: crear, enviar a liberación, liberar, rechazar, cerrar y anular.

### Liberación por monto (regla de `core`, con TDD)

Toda compra se libera antes de valer: la orden, antes de emitirse; la compra sin orden, antes de entrar al stock (sección 6). El número de liberaciones depende del **total con IGV** (lo que se va a pagar):

| Total de la compra           | Liberaciones | Quién, en orden                                                   |
| ---------------------------- | :----------: | ----------------------------------------------------------------- |
| Hasta S/ 1,000.00            |      1       | 1.ª: `operaciones`                                                |
| De S/ 1,000.01 a S/ 5,000.00 |      2       | 1.ª: `operaciones` · 2.ª: gerencia                                |
| Más de S/ 5,000.00           |      3       | 1.ª: `operaciones` · 2.ª: gerencia · 3.ª: gerencia (otra persona) |

**Gerencia** son los roles `admin` (Andrés) y `gerente` (el otro gerente; rol nuevo, sección 9). Para liberar valen lo mismo: la 2.ª y la 3.ª las dan dos personas distintas de gerencia, en cualquier orden entre ellas.

- Los montos viven en una tabla que el `admin` puede cambiar (queda en auditoría). Un cambio rige para las compras que se envíen a liberación después; las que ya están en curso conservan los niveles con que entraron.
- **En orden:** la 2.ª no se puede dar antes que la 1.ª.
- **Nadie libera lo suyo ni libera dos veces:** quien creó la compra no la libera, y cada nivel lo da una persona distinta. Lo verifica `core` y lo refuerza la base.
- **La 1.ª es de operaciones.** Gerencia la da **solo si la compra la creó alguien de operaciones** (que no puede liberar lo suyo). Si gerencia se adelantara en otros casos, la compra podría quedar sin nadie para el nivel siguiente. `operaciones` nunca da la 2.ª ni la 3.ª.
- **Rechazar:** cualquiera a quien le toque liberar puede rechazar, con motivo. La compra queda `rechazada` y no sigue; quien la creó puede copiarla a un borrador nuevo.
- Quien libera ve la compra completa: proveedor, líneas, costos, total y, como referencia, el último costo de compra de cada SKU.
- Pantalla **«Por liberar»**: lo que espera la liberación de quien está mirando.

**Qué pasa con las personas previstas** (Andrés como `admin`, el otro gerente como `gerente` y un solo `operaciones`, el hermano de Andrés):

| Compra                 | Creada por compras               | Creada por operaciones                      | Creada por Andrés                           |
| ---------------------- | -------------------------------- | ------------------------------------------- | ------------------------------------------- |
| Hasta S/ 1,000         | operaciones                      | Andrés o el gerente                         | operaciones                                 |
| S/ 1,000.01 a S/ 5,000 | operaciones y uno de gerencia    | Andrés y el gerente                         | operaciones y el gerente                    |
| Más de S/ 5,000        | operaciones, Andrés y el gerente | **no se puede** (falta una tercera persona) | **no se puede** (falta una tercera persona) |

Las compras de más de S/ 5,000 las registra la persona de compras: si las crea operaciones o Andrés, no quedan tres personas distintas para liberarlas. Mientras el usuario del gerente no exista, tampoco se pueden liberar las compras de más de S/ 5,000 ni las de más de S/ 1,000 creadas por operaciones o por Andrés.

## 6. Recepción

- **Con orden** (`compras.recibir`, en el local del almacén de destino): se elige una OC `emitida` o `recibida_parcial` y se registra lo que llegó, escaneando o buscando y escribiendo la cantidad (mucha mercadería llega sin código de barras).
  - Es **ciega**, como la recepción de transferencias: quien recibe no ve la cantidad pedida ni los costos. Al confirmar, el sistema compara.
  - **Llegó menos:** la orden queda `recibida_parcial` y puede haber otra recepción después.
  - **Llegó más de lo pedido o un SKU que no estaba en la orden:** no entra en esta recepción; se avisa y lo resuelve compras u operaciones con una recepción sin orden (necesita un costo) o devolviéndolo.
  - El **costo** de cada línea sale de la orden (según su comprobante esperado, sección 4).
- **Sin orden** (`compras.gestionar`): para la compra que se hace en el momento en el mayorista. Se escribe proveedor, almacén, si es con factura o no, SKUs, cantidades y precio. No es ciega (quien la registra es quien compró). Queda **`por_liberar`** y la mercadería **no entra al stock** (no se puede vender ni transferir) hasta tener las liberaciones que le tocan por su monto (sección 5). Si se rechaza, no entra.
- Se anota la **guía o el comprobante del proveedor** con el que llegó (serie y número, opcional).
- **Cuándo entra al stock**, siempre en **una sola transacción** con el kardex (`ingreso_compra` con su costo, recalcula el promedio del almacén):
  - Contra una orden: al confirmar la recepción (la orden ya fue liberada); también se actualiza el estado de la orden.
  - Sin orden: al darse la última liberación.
- Una recepción que ya entró al stock **no se edita ni se anula**. Un error de cantidad se corrige con un ajuste de inventario aprobado (sección 6 de `inventario.md`).
- **Etiquetas:** desde la recepción, botón para imprimir una etiqueta por unidad recibida (usa la impresión de etiquetas del catálogo; `etiquetas.imprimir`).
- Si el SKU tenía costo **estimado** del inventario inicial, la compra lo va diluyendo por el promedio ponderado; no hay nada más que hacer.

## 7. Factura del proveedor

- **Registrar** (`compras.gestionar`): proveedor, tipo de documento (`01` factura, `03` boleta), serie, número, fecha de emisión y de vencimiento, y líneas. No se puede registrar dos veces el mismo documento del mismo proveedor.
- Se **liga a una o varias recepciones** del mismo proveedor (una factura puede cubrir varias entregas, y una entrega puede venir con varias facturas). Las líneas se proponen a partir de las recepciones elegidas y se corrigen para que queden como en el papel.
- **Líneas de gasto** (flete, embalaje): sin SKU, con descripción. No entran al costo.
- **Cuadre con el papel:** se escribe también el total impreso en la factura. Si la suma de las líneas difiere del total impreso en más de S/ 0.10, no se guarda hasta corregir; una diferencia menor (redondeo del proveedor) se acepta y queda anotada.
- **Diferencia de costo:** si el valor unitario de la factura no coincide con el costo con que se recibió, la factura se guarda igual y la diferencia aparece en un reporte («recibido a S/ 21.50, facturado a S/ 22.00»). El kardex **no** se corrige en V1 (decisión del modelo de datos, sección 8). Para evitarlo, lo recomendable es registrar la recepción con la factura en la mano.
- **Percepción del IGV** (opcional): si el mayorista la cobra, se anota su monto. No es costo ni IGV; se suma al total a pagar.
- Estados: `registrada` | `anulada` (por error de digitación; queda en auditoría). No mueve stock.
- **Verla** (`compras.ver_documentos`): admin, operaciones y contador. El contador ve montos e IGV del documento, **no** el costo promedio ni el stock.

## 8. Consultas

- **Órdenes de compra** por estado y proveedor; detalle con lo pedido, lo recibido y lo pendiente por línea.
- **Recepciones** por fecha, almacén y proveedor; marca de «sin factura registrada» y filtro de compras sin crédito fiscal.
- **Facturas de proveedor** por periodo, con base, IGV y total (lo que usará el contador para el registro de compras).
- **Diferencias de costo** entre recepción y factura.
- **Último costo de compra** por SKU (solo con `costos.ver`).

## 9. Permisos y rol nuevo `compras`

Andrés pidió un **área de compras** (2026-11-12): un sexto rol, `compras`, para la persona dedicada a comprar. Cambia la matriz aprobada en `acceso.md`; esta columna fue **aprobada el 2026-11-12**:

| Acción                                                                                        | admin | operaciones | **compras** | encargada | contador |
| --------------------------------------------------------------------------------------------- | :---: | :---------: | :---------: | :-------: | :------: |
| `proveedores.gestionar`                                                                       |   ✔   |      ✔      |    **✔**    |     —     |    —     |
| `compras.gestionar` (órdenes, recepción sin orden, facturas)                                  |   ✔   |      ✔      |    **✔**    |     —     |    —     |
| `compras.liberar` (reemplaza a `compras.aprobar`; niveles de la sección 5; también `gerente`) |   ✔   |      ✔      |    **—**    |     —     |    —     |
| `compras.recibir` (contra una orden)                                                          |   ✔   |      ✔      |    **—**    |     L     |    —     |
| `compras.ver_documentos`                                                                      |   ✔   |      ✔      |    **✔**    |     —     |    ✔     |
| `costos.ver`                                                                                  |   ✔   |      ✔      |    **✔**    |     —     |    —     |
| `catalogo.ver`, `stock.ver`                                                                   |   ✔   |      ✔      |    **✔**    |     ✔     |    —     |
| `reportes.stock`                                                                              |   ✔   |      ✔      |    **✔**    |     L     |    —     |
| `etiquetas.imprimir`                                                                          |   ✔   |      ✔      |    **✔**    |     L     |    —     |

- `compras` ve todos los locales (no necesita `usuario_local`). **No** vende, no maneja caja, no cambia precios, no crea productos, no ajusta inventario ni mueve transferencias.
- **Quien compra no recibe contra su orden:** por eso `compras` no tiene `compras.recibir`; recibe la tienda u operaciones. La excepción es la recepción sin orden (la compra hecha en el momento), que registra quien compró.
- `operaciones` conserva `compras.gestionar`: un usuario tiene un solo rol y hoy quien compra es el hermano de Andrés, que es `operaciones`. Cuando exista una persona de compras, se puede retirar con un cambio fechado.
- `compras` no libera: compra, y otros autorizan. `operaciones` gana la 1.ª liberación (antes solo aprobaba `admin`): es un cambio a la matriz de `acceso.md`.
- Cambiar los montos de liberación: solo `admin` (`maestros.gestionar`).

### Rol nuevo `gerente`

Andrés indicó (2026-11-12) que la tercera persona no será otro `admin` sino **otro gerente**. Se propone un séptimo rol, `gerente`: autoriza y consulta, pero no administra el sistema. Su columna fue **aprobada el 2026-11-12**:

| Acción                                                                                           | gerente |
| ------------------------------------------------------------------------------------------------ | :-----: |
| `compras.liberar` (2.ª y 3.ª liberación; también la 1.ª)                                         |    ✔    |
| `compras.ver_documentos`                                                                         |    ✔    |
| `costos.ver`                                                                                     |    ✔    |
| `catalogo.ver`, `stock.ver`                                                                      |    ✔    |
| `reportes.ventas`, `reportes.margen`, `reportes.stock`                                           |    ✔    |
| Todo lo demás (usuarios, maestros, precios, crear compras, inventario, caja y ventas, auditoría) |    —    |

- Ve todos los locales (no necesita `usuario_local`).
- Para liberar, `admin` y `gerente` valen lo mismo (sección 5). La diferencia es que `gerente` no crea usuarios, no cambia precios ni maestros y no registra compras.
- Se agrega junto con `compras` en la entrega A0 (migración del `CHECK` del rol, matriz en `core`, pantalla de Usuarios, usuario demo, `acceso.md` y `CLAUDE.md`).
- La encargada recibe cantidades y no ve costos. La vendedora no participa.
- El rol se agrega a `usuario.rol` (migración nueva), a la lista de roles de `core` con sus pruebas, a la pantalla de Usuarios, a los usuarios demo y a `CLAUDE.md`.

## 10. Pantallas

1. **Proveedores:** lista, nuevo y editar.
2. **Órdenes de compra:** lista, nueva, detalle con enviar a liberación, liberar o rechazar, cerrar, anular e imprimir.
3. **Recepciones:** lista, recibir contra una orden (ciega, sirve en celular), recibir sin orden, imprimir etiquetas.
4. **Facturas de proveedor:** lista, registrar, detalle.
5. **Diferencias de costo.**

## 11. Pruebas

**Unitarias (TDD, se aprueban antes del código):**

- Montos de línea: base, IGV y total con valores que no dividen exacto; entrada por precio sin IGV, con IGV y por total de línea; suma de líneas frente al total del documento.
- Promoción «12 al precio de 11»: costo unitario con 6 decimales y total exacto.
- Línea exonerada: sin IGV.
- Compra con boleta o sin comprobante: el costo es el total de la línea entre la cantidad; con factura, el valor sin IGV.
- Rol `compras`: cada fila de su columna en la matriz; no recibe contra una orden, no aprueba, no vende.
- Liberación por monto en los límites: S/ 1,000.00 (1), S/ 1,000.01 (2), S/ 5,000.00 (2) y S/ 5,000.01 (3); el monto es el total con IGV.
- Liberación: por quien creó la compra (rechazada); la misma persona en dos niveles (rechazada); la 2.ª antes que la 1.ª (rechazada); `operaciones` en el nivel 2 (rechazada); `admin` o `gerente` en el nivel 1 (permitida solo si la compra la creó operaciones); `admin` y `gerente` en los niveles 2 y 3 en cualquier orden (permitida); `compras` en cualquier nivel (rechazada).
- Rol `gerente`: cada fila de su columna; libera, pero no crea compras ni gestiona usuarios o precios.
- Rechazo con motivo: la compra no sigue. Retirar a borrador borra las liberaciones. Cambio de montos: no afecta a una compra ya enviada a liberación.
- Compra sin orden: no entra al kardex hasta la última liberación; rechazada, no entra.
- Orden en liberación o emitida: no se edita.
- Estados de la orden: recepción parcial, segunda recepción que completa, cierre con pendiente, anular con recepciones (rechazado).
- Recepción: más de lo pedido y SKU fuera de la orden (no entran); contra orden en borrador o anulada (rechazada).
- Costo promedio después de una compra sobre stock con otro costo (usa la función de kardex existente).
- Factura: duplicada (rechazada); cuadre en S/ 0.10 exacto y un céntimo por encima; línea de gasto sin SKU; diferencia de costo detectada.
- RUC: dígito verificador válido e inválido.

**Integración (contra PostgreSQL):**

- La recepción crea el movimiento `ingreso_compra`, `existencia` coincide con el kardex y la orden cambia de estado, todo o nada.
- Dos recepciones simultáneas de la misma orden no reciben dos veces lo mismo.
- La base rechaza una liberación de quien creó la compra y dos liberaciones de la misma persona en la misma compra.
- La última liberación de una compra sin orden y su ingreso al kardex ocurren juntos, todo o nada.

**Extremo a extremo:**

- Orden de S/ 6,000 creada por compras: no se emite hasta que la liberan operaciones, admin y gerente.
- Orden de S/ 3,000 creada por compras, liberada por operaciones y luego por admin, recibida en parte por la encargada (sin ver costos), completada después; stock y costo visibles.
- Compra sin orden de S/ 800: no hay stock hasta que operaciones la libera.
- Compra sin orden con factura registrada; el contador la ve y no ve costos por SKU.
- La encargada no puede crear órdenes ni ver facturas, ni por URL.

## 12. Cambios al modelo de datos

Aprobados el 2026-11-12 (nueva versión de `docs/modelo-datos.md` y migración nueva, la 0011):

- **`orden_compra`:** estados `por_liberar`, `rechazada` y `cerrada`; `niveles_requeridos` (1 a 3, fijado al enviar a liberación). Número `OC-000001`.
- **`recepcion`:** `estado` (`por_liberar` → `liberada` | `rechazada`; la que va contra una orden nace `liberada`), `niveles_requeridos`. Número `RC-000001`.
- **Nueva `politica_liberacion_compra`:** `nivel` (1 o 2) y `monto_hasta` (`numeric(14,2)`): hasta qué total alcanza con ese número de liberaciones. Seed: 1,000.00 y 5,000.00.
- **Nueva `liberacion_compra`** (solo se inserta): `orden_compra_id` o `recepcion_id` (exactamente uno), `nivel`, `decision` (`liberada` | `rechazada`), `motivo`, `usuario_id`, `fecha`. Lleva la `ronda` del documento (ronda 20 de la revisión): único por documento, ronda y nivel, y por documento, ronda y usuario; un trigger rechaza al creador del documento.
- **`recepcion_linea`:** `costo_origen` (`orden` | `manual`), para saber de dónde salió el costo; y sus montos (`valor_unitario`, `afectacion_igv`, `base_imponible`, `igv`, `total`).
- **`orden_compra`:** `ronda` (sube al retirar a borrador).
- **`auditoria.registro`:** acciones `liberar`, `rechazar` y `cerrar`.
- **`movimiento_kardex`:** llave `recepcion_linea_id` y el `CHECK` de «exactamente un origen» ampliado.
- **`factura_proveedor`:** `total_impreso` (el del papel) y `percepcion` (opcional).
- **`orden_compra` y `recepcion`:** `con_credito_fiscal` (booleano; la recepción contra orden lo copia de la orden).
- **`usuario.rol`:** se agregan `compras` y `gerente` al `CHECK` (migración 0010, entrega A0).

## 13. Entregas

- **A0:** roles `compras` y `gerente`, y acción `compras.liberar` en lugar de `compras.aprobar` (matriz en `core` con sus pruebas, migración del `CHECK`, pantalla de Usuarios, usuario demo, `acceso.md` y `CLAUDE.md`).
- **A:** reglas puras en `core` (montos, liberación por monto, estados de la orden, comparación de la recepción, cuadre de factura, RUC), con TDD.
- **B1:** migración 0011, proveedores, montos de liberación y proveedores demo en el seed. **B2:** servicios de orden, liberación y recepción (con su ingreso al kardex) y sus pruebas de integración. **B3:** servicio de la factura del proveedor.
- **C1:** proveedores, órdenes de compra y pantalla «Por liberar». **C2:** recepciones (contra orden y sin orden) y etiquetas. **C3:** facturas de proveedor y consultas.

## 14. Revisión

Respuestas de Andrés (2026-11-12):

1. Comprobante del mayorista: **hay de todo** (factura, solo boleta e incluso sin comprobante), aunque se tratará de que la mayoría entre con factura. Se aplica el costo según el comprobante (sección 4) y un reporte de compras sin crédito fiscal.
2. Aprobación de órdenes: **debe haber un área de compras**, como **rol nuevo `compras`** (sección 9). Sus permisos se aprobaron en la segunda ronda (punto 9).
3. Orden de compra o compra en el momento: **habrá los dos casos**. Se mantienen la recepción contra orden y la recepción sin orden, las dos en la entrega C2.
4. Llegó más de lo pedido: **entra solo lo pedido**; el resto lo decide compras u operaciones (sección 6).
5. Percepción del IGV: no se sabe si algún mayorista la cobra; **se agrega el campo opcional** (sección 7).
6. Devoluciones al proveedor: **fuera de V1** (sección 2).
7. Recepción ciega para la encargada: **de acuerdo** (sección 6).
8. Tolerancia del cuadre de la factura: **S/ 0.10** (sección 7).

Segunda ronda (2026-11-12): 9. Permisos del rol `compras` (sección 9): **aprobados**. 10. **Toda compra pasa por liberación según su monto**, con 1, 2 o 3 liberaciones (sección 5). Montos iniciales: **S/ 1,000 y S/ 5,000**, sobre el total con IGV. 11. Quién libera: **por cargo y en orden** (1.ª operaciones, 2.ª admin, 3.ª otro admin). 12. La compra sin orden **también se libera, antes de entrar al stock** (sección 6). 13. El resto de la spec y los cambios al modelo de la sección 12: **aprobados**.

Tercera ronda (2026-11-12): 14. La tercera liberación no la da otro `admin`: **habrá otro gerente**. Se agrega el rol `gerente` y, para liberar, `admin` y `gerente` valen lo mismo (secciones 5 y 9). Con esto la liberación por monto queda **aprobada**.

15. Permisos del rol `gerente` (sección 9): **aprobados**.

Spec completa, con los cambios al modelo de la sección 12: **aprobada** (2026-11-12).

Cuarta ronda (2026-11-12), ajustes aprobados al revisar las pruebas de la entrega A: 16. La 1.ª liberación la da gerencia **solo si la compra la creó operaciones** (sección 5). Una compra de Andrés de hasta S/ 1,000 la libera solo operaciones. 17. Precio con IGV o total de la línea: **el total no cambia**; la base sale de dividir entre 1.18 y el IGV es la resta (sección 4). 18. **No se acepta precio cero** (sección 4). 19. La tabla de montos guarda **hasta cuánto** alcanza cada nivel (`monto_hasta`), no desde cuánto (sección 12).

Quinta ronda (2026-11-12), ajustes aprobados al planear la entrega B: 20. **Las liberaciones no se borran:** `liberacion_compra` y `orden_compra` llevan una `ronda`. Retirar una orden a borrador sube la ronda; las liberaciones de la ronda anterior quedan como historial y no cuentan (secciones 5 y 12). 21. **`recepcion_linea` guarda sus montos** (`valor_unitario`, `afectacion_igv`, `base_imponible`, `igv`, `total`), siempre: la compra sin orden los necesita para su liberación y para proponer la factura; en la recepción contra orden salen del precio de la orden por la cantidad recibida (sección 12). 22. **Auditoría:** acciones nuevas `liberar`, `rechazar` y `cerrar`. Enviar a liberación y retirar a borrador se registran como `modificar`, con el estado antes y después.

Sexta ronda (2026-11-14), ajustes aprobados al planear la entrega B2: 23. **La entrega B se parte en tres:** B1 (tablas, ya fusionada), B2 (servicios de orden, liberación y recepción) y B3 (factura del proveedor). 24. **Montos de una recepción parcial contra orden:** todas las unidades de una línea entran al **mismo costo unitario de la orden**, llegue en una o en varias entregas. Los montos de una recepción parcial salen del valor unitario por la cantidad recibida; la recepción que **completa** la línea lleva el **saldo**, para que las recepciones sumen lo mismo que la orden. Ejemplo: 7 unidades con total de línea S/ 100.00; llegan 3 (S/ 42.86) y luego 4, que llevan S/ 57.14 (y no S/ 57.15). 25. **Una compra sin orden mal digitada no se anula:** quien libera la rechaza con motivo y se registra de nuevo. 26. **La factura del proveedor solo se liga a recepciones `liberada`** (las que ya entraron al stock). 27. **Operaciones puede recibir contra una orden que creó** (sección 9): solo el rol `compras` no recibe. 28. **Solo quien creó la orden la edita, la envía a liberación y la retira a borrador.** Si otra persona pudiera editar el borrador, podría después liberar una compra que en la práctica armó ella.

Séptima ronda (2026-11-14), ajustes aprobados al planear la entrega B3: 29. **Lo facturado no coincide con lo recibido** (otra cantidad, o un SKU que no llegó): la factura se guarda como está en el papel y la diferencia de cantidad aparece en el reporte, junto con la de costo. Se compara con lo que aún falta facturar de las recepciones ligadas, así una entrega con dos facturas deja de mostrar diferencia cuando llega la segunda. 30. **El costo facturado sale del documento real:** con factura (`01`), el valor sin IGV; con boleta (`03`), el total entre la cantidad. Si la compra se recibió «con factura» y llegó una boleta (o al revés), la diferencia sale sola en el reporte. 31. **El contador** ve de la factura la cabecera, los totales (base, IGV, total, percepción y diferencia de redondeo), las líneas de gasto y las recepciones ligadas; **no** ve las líneas por SKU ni las diferencias de costo (necesitan `costos.ver`). 32. **Anular una factura:** con motivo obligatorio, lo puede hacer quien tiene `compras.gestionar` y queda en auditoría. Sus recepciones vuelven a figurar «sin factura» si no tienen otra. 33. **Registrar:** al menos una recepción; todas `liberada` y del proveedor de la factura; la fecha de emisión no puede ser futura (en Lima). Un proveedor desactivado admite la factura de una entrega anterior. 34. **El contador tampoco ve las líneas por SKU de la recepción** (2026-11-14): el valor unitario por SKU ya es un costo. Ve los totales del documento (base, IGV y total). 35. **La orden de compra sí muestra sus líneas al contador** (2026-11-14): Andrés prefirió dejarla así; solo la recepción y la factura las ocultan.

**Para tener presente:**

- Las compras de más de S/ 5,000 las debe registrar la persona de compras (tabla de la sección 5). Si eso no sirve en la práctica, se revisa con un cambio fechado.
- Conviene confirmar con el contador el costo de las compras sin factura (sección 4).
