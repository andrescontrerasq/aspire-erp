# Módulo: compras locales (proveedores, orden de compra, recepción y factura del proveedor)

**Estado:** borrador con las respuestas de Andrés del 2026-11-12 (sección 14). Falta aprobar los permisos del rol nuevo `compras` (sección 9) y la spec completa.
**Roadmap:** V1, paso 6. **Tablas:** `docs/modelo-datos.md`, secciones 6 (`proveedor`) y 8 (con los cambios de la sección 12 de esta spec).

## 1. Objetivo
Que toda la mercadería comprada a mayoristas locales entre al stock por un documento, con su **costo real**, y que la factura del proveedor quede registrada con su IGV para el contador. Desde aquí el costo promedio deja de ser el del inventario inicial (a veces estimado) y pasa a ser el de las compras de verdad.

## 2. Alcance

**Entra en V1 (este paso)**
- Maestro de **proveedores**.
- **Orden de compra** (OC): borrador, aprobación por otra persona, recepción parcial o total, cierre y anulación.
- **Recepción** de mercadería, con o sin orden: es lo único que mueve el kardex (`ingreso_compra`) y recalcula el costo promedio.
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
- `base = cantidad × valor_unitario` (redondeada a 2), `igv = base × 18 %` (redondeado a 2), `total = base + igv`. Los totales del documento son la **suma de sus líneas**.
- **Al digitar** se puede escribir el precio sin IGV, con IGV, o el **total de la línea** (lo que suele traer la factura del mayorista); el sistema calcula el valor unitario con 6 decimales. Así una promoción «12 al precio de 11» se registra como 12 unidades con el total de 11, y el costo unitario sale solo.
- Afectación del IGV por línea (por defecto `10`, gravado). Una línea exonerada o inafecta no lleva IGV.
- **Costo que entra al kardex**, según el comprobante con que se compra (se marca en la orden o en la recepción sin orden):
  - **Con factura:** el valor unitario sin IGV (el IGV es crédito fiscal). 10 pelotas a S/ 23.60 → costo S/ 20.00.
  - **Con boleta o sin comprobante:** no hay crédito fiscal, así que el costo es **todo lo pagado** (`total de la línea ÷ cantidad`). 10 pelotas a S/ 23.60 → costo S/ 23.60.
  - Lo normal será comprar con factura; las compras sin factura se listan en un reporte para que no crezcan sin que nadie lo note.

## 5. Orden de compra
- Estados: `borrador` → `emitida` (al aprobarla) → `recibida_parcial` → `recibida`; `cerrada` (se recibió una parte y el resto ya no llegará); `anulada` (solo sin recepciones).
- **Crear** (`compras.gestionar`): proveedor, almacén de destino, fecha, **comprobante esperado** (factura, por defecto; o boleta / sin comprobante) y líneas (SKU, cantidad, precio). Se buscan SKUs por nombre o código, o escaneando. Muestra el último costo de compra y el promedio vigente como referencia.
- **Aprobar** (`compras.aprobar`, **nunca quien la creó**; lo verifica `core` y un `CHECK` en la base): pasa a `emitida`. Desde ahí no se edita: si cambió algo, se anula y se hace otra (o se recibe lo que llegó y se cierra).
- **Hoja de la orden** (A4) para imprimir o enviar al proveedor por WhatsApp como PDF del navegador.
- El estado de recepción se calcula con lo recibido por línea: algo pendiente → `recibida_parcial`; nada pendiente → `recibida`.
- Auditoría: crear, aprobar, cerrar y anular.

## 6. Recepción
- **Con orden** (`compras.recibir`, en el local del almacén de destino): se elige una OC `emitida` o `recibida_parcial` y se registra lo que llegó, escaneando o buscando y escribiendo la cantidad (mucha mercadería llega sin código de barras).
  - Es **ciega**, como la recepción de transferencias: quien recibe no ve la cantidad pedida ni los costos. Al confirmar, el sistema compara.
  - **Llegó menos:** la orden queda `recibida_parcial` y puede haber otra recepción después.
  - **Llegó más de lo pedido o un SKU que no estaba en la orden:** no entra en esta recepción; se avisa y lo resuelve compras u operaciones con una recepción sin orden (necesita un costo) o devolviéndolo.
  - El **costo** de cada línea sale de la orden (según su comprobante esperado, sección 4).
- **Sin orden** (`compras.gestionar`): para la compra que se hace en el momento en el mayorista. Se escribe proveedor, almacén, si es con factura o no, SKUs, cantidades y precio. No es ciega (quien la registra es quien compró).
- Se anota la **guía o el comprobante del proveedor** con el que llegó (serie y número, opcional).
- Al confirmar, en **una sola transacción**: se crea la recepción, entra al kardex como `ingreso_compra` con su costo (recalcula el promedio del almacén), y se actualiza el estado de la orden.
- Una recepción confirmada **no se edita ni se anula**. Un error de cantidad se corrige con un ajuste de inventario aprobado (sección 6 de `inventario.md`).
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
Andrés pidió un **área de compras** (2026-11-12): un sexto rol, `compras`, para la persona dedicada a comprar. Cambia la matriz aprobada en `acceso.md`; la columna propuesta es esta y **falta aprobarla**:

| Acción | admin | operaciones | **compras** | encargada | contador |
|---|:-:|:-:|:-:|:-:|:-:|
| `proveedores.gestionar` | ✔ | ✔ | **✔** | — | — |
| `compras.gestionar` (órdenes, recepción sin orden, facturas) | ✔ | ✔ | **✔** | — | — |
| `compras.aprobar` (distinto de quien creó la orden) | ✔ | — | **—** | — | — |
| `compras.recibir` (contra una orden) | ✔ | ✔ | **—** | L | — |
| `compras.ver_documentos` | ✔ | ✔ | **✔** | — | ✔ |
| `costos.ver` | ✔ | ✔ | **✔** | — | — |
| `catalogo.ver`, `stock.ver` | ✔ | ✔ | **✔** | ✔ | — |
| `reportes.stock` | ✔ | ✔ | **✔** | L | — |
| `etiquetas.imprimir` | ✔ | ✔ | **✔** | L | — |

- `compras` ve todos los locales (no necesita `usuario_local`). **No** vende, no maneja caja, no cambia precios, no crea productos, no ajusta inventario ni mueve transferencias.
- **Quien compra no recibe contra su orden:** por eso `compras` no tiene `compras.recibir`; recibe la tienda u operaciones. La excepción es la recepción sin orden (la compra hecha en el momento), que registra quien compró.
- `operaciones` conserva `compras.gestionar`: un usuario tiene un solo rol y hoy quien compra es el hermano de Andrés, que es `operaciones`. Cuando exista una persona de compras, se puede retirar con un cambio fechado.
- Las órdenes las aprueba `admin`. Una orden creada por un `admin` no la puede aprobar nadie más, así que la compra que hace Andrés en el momento entra como recepción sin orden.
- La encargada recibe cantidades y no ve costos. La vendedora no participa.
- El rol se agrega a `usuario.rol` (migración nueva), a la lista de roles de `core` con sus pruebas, a la pantalla de Usuarios, a los usuarios demo y a `CLAUDE.md`.

## 10. Pantallas
1. **Proveedores:** lista, nuevo y editar.
2. **Órdenes de compra:** lista, nueva, detalle con aprobar, cerrar, anular e imprimir.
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
- Orden aprobada por quien la creó: rechazada. Orden emitida: no se edita.
- Estados de la orden: recepción parcial, segunda recepción que completa, cierre con pendiente, anular con recepciones (rechazado).
- Recepción: más de lo pedido y SKU fuera de la orden (no entran); contra orden en borrador o anulada (rechazada).
- Costo promedio después de una compra sobre stock con otro costo (usa la función de kardex existente).
- Factura: duplicada (rechazada); cuadre en S/ 0.10 exacto y un céntimo por encima; línea de gasto sin SKU; diferencia de costo detectada.
- RUC: dígito verificador válido e inválido.

**Integración (contra PostgreSQL):**
- La recepción crea el movimiento `ingreso_compra`, `existencia` coincide con el kardex y la orden cambia de estado, todo o nada.
- Dos recepciones simultáneas de la misma orden no reciben dos veces lo mismo.
- El `CHECK` rechaza una orden aprobada por su creador.

**Extremo a extremo:**
- Orden creada por operaciones, aprobada por admin, recibida en parte por la encargada (sin ver costos), completada después; stock y costo visibles.
- Compra sin orden con factura registrada; el contador la ve y no ve costos por SKU.
- La encargada no puede crear órdenes ni ver facturas, ni por URL.

## 12. Cambios al modelo de datos
Requieren aprobación (nueva versión de `docs/modelo-datos.md` y migración nueva, la 0010):
- **`orden_compra`:** `aprobada_por`, `aprobada_en` y `CHECK` de separación de funciones; estado `cerrada`. Número `OC-000001`.
- **`recepcion`:** número `RC-000001`.
- **`recepcion_linea`:** `costo_origen` (`orden` | `manual`), para saber de dónde salió el costo.
- **`movimiento_kardex`:** llave `recepcion_linea_id` y el `CHECK` de «exactamente un origen» ampliado.
- **`factura_proveedor`:** `total_impreso` (el del papel) y `percepcion` (opcional).
- **`orden_compra` y `recepcion`:** `con_credito_fiscal` (booleano; la recepción contra orden lo copia de la orden).
- **`usuario.rol`:** se agrega `compras` al `CHECK`.

## 13. Entregas
- **A0:** rol `compras` (matriz en `core` con sus pruebas, migración del `CHECK`, pantalla de Usuarios, usuario demo, `acceso.md` y `CLAUDE.md`).
- **A:** reglas puras en `core` (montos, estados de la orden, comparación de la recepción, cuadre de factura, RUC), con TDD.
- **B:** migración 0010, servicios de orden, recepción y factura, pruebas de integración y proveedores demo en el seed.
- **C1:** proveedores y órdenes de compra. **C2:** recepciones (contra orden y sin orden) y etiquetas. **C3:** facturas de proveedor y consultas.

## 14. Revisión
Respuestas de Andrés (2026-11-12):
1. Comprobante del mayorista: **hay de todo** (factura, solo boleta e incluso sin comprobante), aunque se tratará de que la mayoría entre con factura. Se aplica el costo según el comprobante (sección 4) y un reporte de compras sin crédito fiscal.
2. Aprobación de órdenes: **debe haber un área de compras**, como **rol nuevo `compras`** (sección 9). Los permisos de ese rol son una propuesta **pendiente de aprobación**.
3. Orden de compra o compra en el momento: **habrá los dos casos**. Se mantienen la recepción contra orden y la recepción sin orden, las dos en la entrega C2.
4. Llegó más de lo pedido: **entra solo lo pedido**; el resto lo decide compras u operaciones (sección 6).
5. Percepción del IGV: no se sabe si algún mayorista la cobra; **se agrega el campo opcional** (sección 7).
6. Devoluciones al proveedor: **fuera de V1** (sección 2).
7. Recepción ciega para la encargada: **de acuerdo** (sección 6).
8. Tolerancia del cuadre de la factura: **S/ 0.10** (sección 7).

Pendiente: aprobar la columna del rol `compras` (sección 9) y la spec completa con los cambios al modelo de la sección 12. Conviene confirmar con el contador el tratamiento de las compras sin factura.
