# Módulo: importaciones con costeo

**Estado:** **aprobada por Andrés el 2026-12-19** (casos IM-01 a IM-44 y decisiones IM-P1 a IM-P14, sección 14; IM-45 e IM-46 y el ajuste de IM-P6 e IM-P8, el mismo día). Las decisiones marcadas «contador» tocan el tratamiento tributario o contable: se programan con la recomendación y se confirman con el contador (reunión L2, `roadmap-maestro.md`) antes de liquidar una importación real.
**Roadmap:** `roadmap-maestro.md`, sección 6.10, entrega 10.4 (cuarta de la ola 10). Migración tentativa **0057**.
**Relacionadas:** `compras.md` (proveedores, liberación por monto, recepción ciega, factura del proveedor), `inventario.md` (kardex y costo promedio ponderado por SKU y almacén), `analisis.md` (margen real), `negocio.md` («Compras»), `acceso.md`.

## 1. Qué registra y qué decisión ayuda a tomar

**Registra:** cada importación como un **expediente** (`IM-000001`): el proveedor del exterior, la moneda, la **factura comercial** (SKU, cantidad y precio FOB), la **DUA** (declaración aduanera, con sus tributos), los **gastos** que llegan antes y después de la mercadería (flete, seguro, ad valorem, agente de aduanas, almacén, transporte local) y las **recepciones** con que la mercadería entra al stock. Al final, la **liquidación**: el costo real de cada SKU puesto en el almacén.

**Ayuda a decidir:**

- **Importar o comprar al mayorista local:** el costo real por unidad (FOB más todos los gastos) frente al último costo de compra local del mismo SKU.
- **Qué proveedor del exterior conviene:** cuánto pesan los gastos sobre el FOB (factor de importación) y cuánto demora (días del pedido a la llegada).
- **A qué precio vender y cuánto se ganó:** margen al precio de lista y margen real de lo importado, con el costo completo y no solo el FOB.

## 2. Alcance

**Entra (10.4):**

- Proveedores del exterior (sin RUC).
- Expediente con factura comercial en dólares o soles, liberación por monto, DUA, gastos y recepción ciega.
- Costeo: qué entra al costo, prorrateo por SKU, costo provisional al recibir y **liquidación** con ajuste de costo en el kardex.
- Lectura en Análisis → Importaciones.

**No entra:**

- Pagos al proveedor, anticipos y cuentas por pagar: Ola 9 (aquí solo se anota el tipo de cambio del pago para mostrar la diferencia de cambio, IM-P5).
- Asientos contables de la importación: Ola 9. Los datos quedan listos por concepto.
- Trámite aduanero, partidas arancelarias y cálculo de tributos: los hace el agente; el ERP **copia** los montos de la DUA, no los calcula.
- Otras monedas que no sean dólares o soles (yuanes, euros): IM-P4.
- Peso o volumen de los productos (el catálogo no los tiene): el prorrateo es por valor FOB o por cantidad (IM-P2).
- Devoluciones al proveedor del exterior y reclamos de garantía de fábrica.

## 3. Entregas propuestas

| Entrega   | Qué                                                                                                                                                                                                                                     | Modelo               | Migración |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------- |
| **10.4a** | Esta spec                                                                                                                                                                                                                               | Opus                 | —         |
| **10.4b** | Reglas puras en `core/importaciones/` (conversión, prorrateo con mayor residuo, costo provisional, liquidación y reparto del ajuste) y la función de ajuste de costo en `core/inventario/kardex`, con TDD sobre IM-01 a IM-42; permisos | Opus                 | —         |
| **10.4c** | Migración **0057**: proveedor del exterior, expediente, líneas, DUA, gastos, liquidación y el tipo de movimiento `ajuste_costo`; servicios e integración                                                                                | Opus                 | 0057      |
| **10.4d** | Pantallas: expedientes, gastos, recepción, liquidación y Análisis → Importaciones; e2e                                                                                                                                                  | Sonnet (revisa Opus) | —         |

Todo toca dinero y costo: las entregas 10.4b y 10.4c llevan «Revisión manual».

## 4. Expediente

**Cabecera:** número, proveedor del exterior, moneda (`USD` o `PEN`), incoterm (`FOB` por defecto; IM-P3), almacén de destino (el central, por defecto), fechas (pedido, embarque, llegada) y observación.

**Líneas de la factura comercial:** SKU, cantidad, **valor FOB unitario** en la moneda del expediente (`numeric(14,6)`) y total de la línea (`numeric(14,2)`), con la misma entrada que compras: por unitario o por total de la línea (sección 4 de `compras.md`). Opcional por línea: **precio de referencia del mayorista local** sin IGV, para comparar (IM-P11).

**Estados:** `borrador` → `por_liberar` → `emitida` (pedido hecho al proveedor) → `recibida_parcial` → `recibida` → `liquidada`; `rechazada` y `anulada` (solo sin recepciones), igual que la orden de compra.

- **Liberación (IM-P6):** el monto es el **valor FOB en soles** al tipo de cambio del día en que se envía a liberación.
  - **Hasta S/ 5,000.00:** la misma política de compras (sección 5 de `compras.md`): 1 o 2 liberaciones, en orden, empezando por operaciones.
  - **Más de S/ 5,000.00:** bastan **dos personas de gerencia distintas** (admin o gerente), **en cualquier orden** (2 liberaciones), ninguna de ellas quien creó el expediente. Pueden ser el admin y el gerente o dos gerentes (IM-46). Operaciones no libera en este tramo, aunque el expediente lo haya creado `compras`.
  - **Creado por el admin y de más de S/ 5,000.00:** basta **una** liberación de otra persona de gerencia; hoy, el gerente (IM-44).
  - Valen las reglas de compras: nadie libera lo suyo, cada liberación la da otra persona y quien rechaza lo hace con motivo.
- **DUA:** número, fecha de numeración, tipo de cambio de la DUA y sus montos por concepto (ad valorem por serie, tasa de despacho, IGV, IPM, percepción). Una DUA por expediente (IM-P3).
- **Recepción:** la misma recepción **ciega** de compras, contra el expediente en vez de una orden (sección 8). Lo que llega de más no entra.
- **Liquidar:** cierra el costeo (sección 9). Un expediente liquidado no admite gastos nuevos ni se reabre.

## 5. Tipo de cambio (IM-P5, contador)

- Se usa el **tipo de cambio venta publicado por SUNAT**, con 3 decimales. Se escribe a mano (sin consulta automática en esta entrega) y el ERP muestra la fecha que corresponde.
- **FOB de la factura comercial:** el tipo de cambio de la **fecha de numeración de la DUA** (el mismo con que aduanas valoriza la importación).
- **Cada gasto en dólares:** el tipo de cambio de la **fecha de emisión de su comprobante**.
- **Diferencia de cambio:** si al proveedor se le paga con otro tipo de cambio, la diferencia es ganancia o pérdida financiera, **no** costo del producto. Aquí solo se muestra (pago × tipo de cambio del pago − FOB en soles); su asiento es de la Ola 9.
- Anticipos pagados antes del embarque (común con fábricas de China): se recomienda el tipo de cambio de la DUA para todo el FOB; el contador confirma si los anticipos fijan su propio tipo de cambio.
- **Conversión:** total de la línea en moneda extranjera redondeado a 2, por el tipo de cambio, redondeado a 2 (`round2(round2(cantidad × FOB unitario) × TC)`). El costo unitario se calcula después, en soles.

## 6. Qué entra al costo (IM-P1, contador)

El costo del SKU queda **sin IGV**, como todo el kardex (sección 3 de `inventario.md`).

| Concepto                                                               |     ¿Al costo?     | Por qué                                      |
| ---------------------------------------------------------------------- | :----------------: | -------------------------------------------- |
| Valor FOB de la factura comercial                                      |         Sí         | Es el precio del producto                    |
| Flete internacional                                                    |         Sí         | Necesario para traerlo (parte del valor CIF) |
| Seguro                                                                 |         Sí         | Parte del valor CIF                          |
| Ad valorem y derechos antidumping o compensatorios, si los hay         |         Sí         | Tributo de aduana que no se recupera         |
| Tasa de despacho aduanero                                              |         Sí         | Igual que el ad valorem                      |
| Agente de aduanas (su comisión y gastos), sin IGV                      |         Sí         | Necesario para nacionalizar                  |
| Almacén o terminal, estiba, transporte local hasta el almacén, sin IGV |         Sí         | Necesario para tenerlo en el almacén         |
| IGV de importación (16 %) e IPM (2 %)                                  |       **No**       | Crédito fiscal                               |
| Percepción del IGV de la DUA                                           |       **No**       | Pago a cuenta del IGV                        |
| IGV de las facturas locales de gastos                                  |       **No**       | Crédito fiscal                               |
| Gasto local con boleta o sin comprobante                               | Sí, todo lo pagado | Sin crédito fiscal, como en compras          |
| Comisiones bancarias, intereses e ITF                                  |     No (IM-P7)     | Gasto financiero                             |
| Multas y recargos de aduana                                            |         No         | Gasto del periodo, no del producto           |
| Diferencia de cambio                                                   |         No         | Resultado financiero (sección 5)             |

Cada gasto se registra con su **concepto**, y el concepto decide si entra al costo; quien registra no lo elige. Los que no entran igual se registran (el contador los necesita), pero no se prorratean.

## 7. Prorrateo y redondeo

- **Cada gasto se prorratea por separado** entre los SKU del expediente, con su método:
  - **Por valor FOB** en soles (por defecto: flete, seguro, agente, almacén, tasa de despacho).
  - **Por cantidad** (opcional por gasto, por ejemplo el transporte local por bulto).
  - **Ad valorem por serie de la DUA:** cada serie trae su ad valorem y los SKU que cubre; se reparte por FOB **solo entre esos SKU** (una pelota y una tobillera pueden pagar tasas distintas). Si la DUA tiene una sola serie, es por FOB entre todos.
- **Céntimos que cuadran (mayor residuo):** a cada SKU se le asigna su parte truncada al céntimo; los céntimos que faltan para llegar al total del gasto van, de a uno, a los SKU con mayor residuo; con empate, al de mayor base y luego al de la primera línea. **La suma de las partes es siempre exactamente el gasto.**
- **Costo de la línea** = FOB en soles + sus partes de cada gasto (2 decimales). **Costo unitario** = costo de la línea ÷ cantidad, con 6 decimales (_half up_). Con menos de 10 000 unidades por línea, `round2(cantidad × unitario)` devuelve el costo de la línea exacto.
- **Base del prorrateo:** las cantidades y el FOB **recibidos**. Si el proveedor no envía una parte y no la repone ni la descuenta, el FOB pagado de lo faltante se suma al costo de lo recibido de ese SKU (IM-P8). Si de un SKU no llegó **ninguna** unidad, su FOB pagado se reparte **por FOB recibido** entre los demás SKU del expediente que sí llegaron (IM-45). Si no llegó nada de todo el expediente, no se puede costear.

## 8. Recepción y costo provisional

- No se recibe sin **DUA registrada**: la mercadería sale de aduanas con la DUA numerada, y con ella ya se conocen el FOB, el flete, el seguro y el ad valorem.
- **Costo provisional** de cada SKU al recibir = FOB en soles + las partes de los gastos registrados hasta ese momento, **incluidos los estimados**, ÷ cantidad. Entra al kardex como `ingreso_compra` (la misma recepción de compras), recalcula el promedio del almacén y queda guardado en la línea de la recepción.
- **Gasto estimado (IM-P9):** si se sabe que vendrá un gasto (la factura del agente, el almacén) se puede registrar con su monto estimado, marcado como tal. Al llegar el comprobante se **reemplaza** el estimado por el real. Así el ajuste de la liquidación es pequeño.
- Recepción parcial: cada parte entra con el costo provisional vigente al recibirla.
- Mientras el expediente no está liquidado, la pantalla lo muestra como **«costo provisional»** y lo lista en «Por liquidar» (con aviso a los 30 días de la última recepción).

## 9. Liquidación y ajuste de costo (el caso delicado)

**Qué hace:** cuando ya llegaron todos los gastos, se **liquida**: se calcula el costo final de cada SKU (sección 7) y se compara con el costo con que ya entró al kardex (la suma del `costo_total` de sus recepciones). La diferencia `D` de cada SKU se reparte sin editar ningún movimiento ni ninguna venta (regla de oro 3):

1. **Diferencia por unidad recibida** = `D ÷ cantidad recibida` del SKU.
2. **Unidades a las que se aplica** = el menor entre el **stock actual del SKU en todos los almacenes** (incluido tránsito) y la cantidad recibida (IM-P10: lo que queda en stock se presume de esta importación).
3. **Parte al stock** = diferencia por unidad × unidades a las que se aplica, redondeada a 2. **Parte al costo de ventas** = `D` − parte al stock. Las dos suman exactamente `D`.
4. **Reparto entre almacenes:** la parte al stock se reparte entre los almacenes con saldo, en proporción a sus unidades, con mayor residuo (empate: más unidades, luego el central, luego por nombre).
5. **En cada almacén**, un movimiento de kardex nuevo de tipo **`ajuste_costo`**: cantidad **0**, `costo_total` = su parte (con signo), saldo de unidades igual y nuevo promedio = `(saldo × promedio + parte) ÷ saldo`, con 6 decimales.
6. **Promedio que quedaría negativo** (ajuste a la baja mayor que el valor en stock): el promedio queda en 0 y lo que sobra pasa a la parte al costo de ventas.
7. **Parte al costo de ventas:** las ventas ya hechas **conservan su costo** (cada línea de venta guarda el suyo). La parte al costo de ventas queda en la liquidación, por SKU, y Análisis → Margen real la suma al costo de ese SKU **en el mes de la liquidación**, como una fila «ajuste por costeo de importación» (igual que una devolución resta en el mes de la nota de crédito). La Ola 9 hará su asiento.

**Requisitos para liquidar:** expediente `recibida` (o con lo pendiente cerrado), DUA registrada, **ningún gasto estimado sin reemplazar** y todos los gastos con su comprobante. Todo en una transacción: liquidación, movimientos `ajuste_costo` y estado.

**Quién:** quien tiene `importaciones.liquidar` (IM-P12), **distinto de quien creó el expediente**. Antes de confirmar ve, por SKU: costo provisional, costo final, `D`, parte al stock, parte al costo de ventas y el nuevo promedio por almacén.

**Después de liquidar:** un gasto que aparezca tarde no entra al costo; se registra fuera del expediente como gasto del periodo (IM-P13).

## 10. Lecturas (Análisis → Importaciones)

Para admin, gerente, operaciones y compras (`costos.ver`). Una fila por expediente liquidado y su detalle por SKU:

- **Costo puesto en almacén** por unidad y total; **factor de importación** = costo final ÷ FOB en soles; **gastos sobre FOB** en %.
- **Frente a la compra local:** el precio de referencia del mayorista (o el último costo de compra local del SKU, si existe) menos el costo importado, por unidad y en %.
- **Margen al precio de lista:** precio de lista sin IGV − costo final, por unidad y en %.
- **Margen real desde la llegada:** de Análisis → Margen real, para los SKU del expediente desde su primera recepción, incluida la parte al costo de ventas de la liquidación.
- **Por proveedor del exterior:** factor de importación promedio, días del pedido a la llegada y número de expedientes.
- «Por liquidar»: expedientes recibidos con costo provisional y su antigüedad.

## 11. Permisos (revisión manual)

| Acción                                                                               | Quién                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proveedores.gestionar` (también los del exterior)                                   | admin, operaciones, compras (sin cambios)                                                                                                                                                                                           |
| `importaciones.gestionar` (expediente, factura comercial, DUA, gastos; acción nueva) | admin, operaciones, compras                                                                                                                                                                                                         |
| Liberar el expediente (`compras.liberar`)                                            | Hasta S/ 5,000: como en compras (operaciones 1.ª; admin o gerente 2.ª). Más de S/ 5,000: dos personas de gerencia distintas (admin o gerente) en cualquier orden, ninguna quien lo creó; si lo creó el admin, basta una (sección 4) |
| Recibir contra el expediente (`compras.recibir`, ciega)                              | admin, operaciones; encargada en su local. `compras` no recibe lo suyo                                                                                                                                                              |
| `importaciones.liquidar` (acción nueva; distinto de quien creó)                      | admin y gerente (IM-P12)                                                                                                                                                                                                            |
| Ver expediente, DUA y gastos con sus montos e IGV (`compras.ver_documentos`)         | admin, operaciones, compras, gerente y contador                                                                                                                                                                                     |
| Costo por SKU, liquidación y Análisis → Importaciones (`costos.ver`)                 | admin, operaciones, compras y gerente                                                                                                                                                                                               |

El contador ve la DUA y los gastos (para el registro de compras y el crédito fiscal), **no** el costo por SKU, como en la factura del proveedor (punto 31 de `compras.md`). La encargada recibe cantidades, sin ver FOB ni costos. La vendedora, `ventas_online` y los demás no ven importaciones.

## 11a. Datos (borrador de la migración 0057)

- `proveedor`: tipo de documento `0` (del exterior, sin RUC) con `pais` e `identificador_fiscal` (opcional); el RUC sigue validándose para los locales (IM-P14).
- `importacion` (número `IM-…`, proveedor, moneda, incoterm, almacén destino, estado, `ronda` y niveles de liberación como `orden_compra`, fechas, `liquidada_por`, `liquidada_en`).
- `importacion_linea` (SKU, cantidad, FOB unitario `numeric(14,6)`, total en moneda `numeric(14,2)`, precio de referencia local opcional).
- `importacion_dua` (número, fecha de numeración, tipo de cambio `numeric(8,3)`, tasa de despacho, IGV, IPM, percepción) y `importacion_dua_serie` (número de serie, ad valorem y los SKU que cubre).
- `importacion_gasto` (concepto, proveedor del gasto, comprobante, moneda, tipo de cambio, base, IGV, total, monto en soles al costo, método `fob` o `cantidad`, `estimado`, `reemplaza_a`).
- `importacion_liquidacion_linea` (SKU: costo provisional ingresado, costo final, unitario final, `D`, parte al stock, parte al costo de ventas) y `importacion_ajuste` (por SKU y almacén: unidades, monto; origen del movimiento). Inmutables en la base.
- `recepcion.importacion_id` (exactamente uno entre `orden_compra_id`, `importacion_id` o ninguno, para la compra sin orden); `liberacion_compra.importacion_id`.
- `movimiento_kardex`: tipo nuevo `ajuste_costo`; los `CHECK` de cantidad distinta de cero y del signo se amplían (`ajuste_costo` exige cantidad 0); origen nuevo `importacion_ajuste_id` en el `CHECK` de un solo origen. La 10.4c revisa los triggers que cuadran `existencia` con el kardex.
- Montos en `numeric(14,2)`, unitarios en `numeric(14,6)`, tipo de cambio en `numeric(8,3)`. La API de la tienda no lee estas tablas; analytics, cuando haga falta, por una vista.

## 11b. Agregado al implementar la 10.4c, migración 0057 (2026-12-19)

- **Proveedor del exterior:** `numero_documento` pasa a ser opcional; el `CHECK` `proveedor_documento_segun_tipo` exige RUC de 11 dígitos con tipo `6` y país (ISO de 2 letras) con tipo `0`. El maestro de proveedores locales sigue mostrando solo los de tipo `6`.
- **Kardex `ajuste_costo`:** cantidad 0, `costo_unitario` 0, `costo_total` = el monto del ajuste y el promedio nuevo en el saldo. Los triggers de la 0018 que cuadran `existencia` con el kardex no cambian: comparan con el último movimiento, y el ajuste se escribe en la misma transacción que actualiza el promedio de `existencia` (IM-31 lo prueba).
- **Recepción contra el expediente:** usa la recepción de compras con `importacion_id`, sin IGV en las líneas (el IGV de la DUA es crédito fiscal y no entra al costo) y el costo provisional como valor unitario.
- **Gastos:** no se editan; se anulan con motivo y se registran de nuevo. Un estimado reemplazado no se anula mientras su reemplazo esté vigente. La DUA sí se corrige mientras el expediente no se liquide (sus series se reemplazan).
- **Liberación:** el creador no libera su propio expediente (como la orden de compra); se puede retirar a borrador (nueva ronda) o anular si no tiene recepciones. Incoterm: FOB, FCA, EXW, CFR o CIF.
- **Liquidación:** se audita como `cerrar` con `operacion: liquidar`. El expediente liquidado no cambia en la base (trigger AFTER UPDATE; la tabla conserva UPDATE para el borrador). La liquidación propuesta y el costo por SKU piden `costos.ver` (IM-38).

## 11c. Agregado al implementar la 10.4d, pantallas (2026-12-21)

- **Rutas:** `Compras → Importaciones` (lista con filtro por estado y «Por liquidar», alta, edición del borrador, detalle, `/liquidar`), `Importaciones → Proveedores del exterior` (alta y lista; sin edición, `core` aún no la ofrece), `Por recibir → importación/[id]` (recepción ciega) y `Análisis → Costeo de importaciones`.
- **Por liberar** lista también los expedientes. Como `core` no tiene un listado propio de «lo que te toca», la pantalla oculta los que creó quien mira, los que ya liberó y los de gerencia si su rol no es admin ni gerente (comparando por nombre). Es solo comodidad: `liberarImportacion` verifica todo en el servidor. Pendiente opcional: `listarImportacionesPorLiberar(actor)` en `core`, como el de compras.
- **Margen real** muestra, bajo el costo de cada fila y del total, «incluye S/ X de ajuste por costeo de importación» (IM-32).
- **Contador (IM-38):** ve factura comercial, DUA y gastos con su IGV; no ve la sección de costos por SKU ni `/liquidar`. **Encargada (IM-39):** no ve el módulo; recibe sin cantidades pedidas, FOB ni costos.
- Un gasto estimado ya reemplazado se muestra como «estimado · reemplazado» y no cuenta en «Al costo».

## 12. Casos de prueba (los aprueba Andrés)

**Ejemplo base** (`IM-000001`, proveedor «Fábrica Ningbo», USD, tipo de cambio de la DUA 3.750):

| SKU                       | Cantidad | FOB unitario |  FOB USD |       FOB S/ |
| ------------------------- | -------: | -----------: | -------: | -----------: |
| A · Pelota fútbol talla 5 |      200 |         4.00 |   800.00 |     3,000.00 |
| B · Guantes de box 12 oz  |      100 |         9.00 |   900.00 |     3,375.00 |
| C · Tobillera             |      300 |         1.00 |   300.00 |     1,125.00 |
| **Total**                 |      600 |              | 2,000.00 | **7,500.00** |

Gastos al costo: flete USD 400.00 (S/ 1,500.00) y seguro USD 20.00 (S/ 75.00), los dos con fecha de la DUA; valor CIF S/ 9,075.00; ad valorem 6 % en una sola serie, S/ 544.50; agente S/ 500.00 + IGV; almacén S/ 380.00 + IGV; transporte local S/ 300.00 + IGV. Las tasas son de ejemplo: los montos reales salen de la DUA.

### 12.1 Conversión y qué entra al costo

| #     | Caso                                                                             | Resultado                                                                         |
| ----- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| IM-01 | A: 200 × USD 4.00 con TC 3.750                                                   | USD 800.00 → S/ 3,000.00                                                          |
| IM-02 | 7 u × USD 1.33 con TC 3.751                                                      | USD 9.31 → S/ 34.92 (34.92181)                                                    |
| IM-03 | Flete de USD 400.00 con factura del 10 de diciembre (TC 3.760), DUA con TC 3.750 | Al costo S/ 1,504.00: el TC de su comprobante                                     |
| IM-04 | IGV 16 % (S/ 1,539.12), IPM 2 % (S/ 192.39) y percepción (S/ 397.29) de la DUA   | Ninguno entra al costo; quedan en la DUA para el contador                         |
| IM-05 | Agente: S/ 500.00 + IGV S/ 90.00 = S/ 590.00 con factura                         | Al costo S/ 500.00                                                                |
| IM-06 | Estiba de S/ 50.00 pagada sin comprobante                                        | Al costo S/ 50.00 (todo lo pagado)                                                |
| IM-07 | Comisión bancaria de USD 35.00 por la transferencia                              | No entra al costo (IM-P7)                                                         |
| IM-08 | FOB S/ 7,500.00 (TC 3.750); se paga al proveedor con TC 3.780 = S/ 7,560.00      | El costo sigue en 7,500.00; se muestra S/ 60.00 de diferencia de cambio (pérdida) |

### 12.2 Prorrateo y redondeo (ejemplo base)

| #     | Caso                                                                          | Resultado                                                                                                                 |
| ----- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| IM-09 | Flete S/ 1,500.00 por FOB (40 %, 45 %, 15 %)                                  | A 600.00 · B 675.00 · C 225.00                                                                                            |
| IM-10 | Ad valorem S/ 544.50 por FOB: exactos 217.80, 245.025 y 81.675                | A 217.80 · **B 245.03** · C 81.67 (empate de residuo: va a la mayor base); suma 544.50                                    |
| IM-11 | Transporte S/ 300.00 por cantidad (200, 100, 300)                             | A 100.00 · B 50.00 · C 150.00                                                                                             |
| IM-12 | Gasto de S/ 100.00 entre tres SKU con la misma base                           | 33.34 · 33.33 · 33.33 (empate total: la primera línea)                                                                    |
| IM-13 | Liquidación con los seis gastos (S/ 3,299.50 al costo)                        | A 4,299.80 → **21.499000** · B 4,774.78 → **47.747800** · C 1,724.92 → **5.749733**; suma 10,799.50 = 7,500.00 + 3,299.50 |
| IM-14 | C: 300 × 5.749733 = 1,724.9199                                                | Redondea a 1,724.92: cuadra con el costo de la línea                                                                      |
| IM-15 | DUA con dos series: serie 1 (A y B) ad valorem S/ 459.00; serie 2 (C) S/ 0.00 | A 216.00 · B 243.00 · C 0.00                                                                                              |
| IM-16 | Multa de aduana de S/ 200.00                                                  | Se registra, no se prorratea ni entra al costo                                                                            |

### 12.3 Recepción y costo provisional

| #     | Caso                                                                                                        | Resultado                                                                                                   |
| ----- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| IM-17 | Recibir sin DUA registrada                                                                                  | `SIN_DUA`                                                                                                   |
| IM-18 | Al recibir hay flete, seguro, ad valorem y el agente **estimado** en S/ 500.00; faltan almacén y transporte | A entra a (3,000.00 + 600.00 + 30.00 + 217.80 + 200.00) ÷ 200 = **20.239000**; `ingreso_compra` de 4,047.80 |
| IM-19 | Llegan 120 de las 200 de A                                                                                  | Entran 120 a 20.239000 = 2,428.68; el expediente queda `recibida_parcial`                                   |
| IM-20 | Llegan 210 de A (la factura dice 200)                                                                       | Entran 200; las 10 de más no entran por el expediente (como en compras)                                     |

### 12.4 Liquidación y ajuste de costo

Salvo que se diga otra cosa: A entró completa (200) a 20.239000 = 4,047.80 en el central; su costo final es 4,299.80 (IM-13). **D = +252.00**, es decir **+1.26** por unidad recibida.

| #     | Caso                                                                                                                                               | Resultado                                                                                                                                                                                     |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IM-21 | Sin ventas: el central tiene las 200                                                                                                               | `ajuste_costo` +252.00 en el central, cantidad 0; promedio 20.239000 → **21.499000**; al costo de ventas 0.00                                                                                 |
| IM-22 | Se vendieron 80 en el central (a 20.239000) antes de liquidar; quedan 120                                                                          | Al stock 120 × 1.26 = **151.20** (promedio → 21.499000); al costo de ventas **100.80**; las 80 ventas conservan su costo de 20.239000                                                         |
| IM-23 | De las 200: 60 se transfirieron a la Tienda 1 (vendió 20), 30 van en tránsito a la Tienda 2 y el central vendió 50 y tiene 60                      | Stock 130 → al stock 163.80: central **75.60**, Tienda 1 **50.40**, tránsito **37.80**; al costo de ventas 70 × 1.26 = **88.20**; suma 252.00. Lo de tránsito entra a la Tienda 2 a 21.499000 |
| IM-24 | Stock previo: el central tenía 50 a 18.000000; entran 100 a 20.000000 (promedio 19.333333); se venden 60; quedan 90; D = +150.00 (1.50 por unidad) | Se aplica a 90 (menor entre 90 y 100): al stock **135.00**, promedio → **20.833333**; al costo de ventas **15.00**                                                                            |
| IM-25 | Igual que IM-24 pero se vendieron solo 10; quedan 140                                                                                              | Se aplica a 100: al stock **150.00**, promedio 19.333333 → **20.404762**; al costo de ventas 0.00                                                                                             |
| IM-26 | Solo cambia el agente: estimado S/ 500.00, real S/ 400.00 → para A, D = −40.00 (−0.20 por unidad); quedan 120                                      | Al stock **−24.00** (promedio 20.239000 → 20.039000); al costo de ventas **−16.00**                                                                                                           |
| IM-27 | Se vendieron las 200 antes de liquidar                                                                                                             | Ningún movimiento de kardex; los 252.00 van al costo de ventas                                                                                                                                |
| IM-28 | Ajuste a la baja de −15.00 al stock en un almacén con 10 u a 1.000000 (valor 10.00)                                                                | Promedio queda en **0.000000** (−10.00 al stock); −5.00 pasa al costo de ventas                                                                                                               |
| IM-29 | Ajuste de +100.00 al stock entre central, Tienda 1 y Tienda 2 con 1 u cada uno                                                                     | Central 33.34 · Tienda 1 33.33 · Tienda 2 33.33                                                                                                                                               |
| IM-30 | Tienda 1 con 3 u a 10.000000 recibe +100.00                                                                                                        | Promedio **43.333333**; el movimiento lleva 100.00; la valorización 3 × 43.333333 = 130.00                                                                                                    |
| IM-31 | Después de IM-22 se consulta el kardex de A                                                                                                        | Las salidas por venta no cambiaron; hay un movimiento `ajuste_costo` con cantidad 0 y el saldo de unidades igual; `existencia` cuadra con el kardex                                           |
| IM-32 | Análisis → Margen real del mes de la liquidación de IM-22                                                                                          | El costo de A suma una fila «ajuste por costeo de importación» de 100.80 en ese mes                                                                                                           |

### 12.5 Requisitos, estados y permisos

| #     | Caso                                                                                                          | Resultado                                                                                                                                                                                                                               |
| ----- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IM-33 | Liquidar con el agente aún estimado                                                                           | `GASTO_ESTIMADO_PENDIENTE`                                                                                                                                                                                                              |
| IM-34 | Llegaron 190 de A y el proveedor no enviará ni descontará 10; se cierra lo pendiente y se liquida             | Base del prorrateo 190; el FOB pagado de las 10 (S/ 150.00) se suma al costo de A (IM-P8)                                                                                                                                               |
| IM-45 | De C no llegó ninguna de las 300 y el proveedor no las repone ni descuenta (sin gastos, para ver solo el FOB) | El FOB pagado de C (S/ 1,125.00) se reparte por FOB recibido: A **529.41** (3,529.41 → 17.647050) · B **595.59** (3,970.59 → 39.705900); suma 7,500.00. C no recibe gastos. Si no llegó nada del expediente: `EXPEDIENTE_SIN_RECEPCION` |
| IM-35 | Registrar un gasto o liquidar otra vez un expediente `liquidada`                                              | `EXPEDIENTE_LIQUIDADO`                                                                                                                                                                                                                  |
| IM-36 | Liquida quien creó el expediente                                                                              | `LIQUIDA_OTRA_PERSONA`; otra persona de gerencia sí                                                                                                                                                                                     |
| IM-37 | Expediente creado por `compras`: FOB USD 2,000.00 enviado a liberación con TC 3.760                           | Monto S/ 7,520.00 → **2 liberaciones de gerencia (admin o gerente), personas distintas, en cualquier orden**; si operaciones intenta liberar, se rechaza (no le toca en este tramo)                                                     |
| IM-38 | El contador abre el expediente                                                                                | Ve la DUA y los gastos con su IGV; no ve costo por SKU ni la liquidación (`NO_AUTORIZADO` por URL)                                                                                                                                      |
| IM-39 | La encargada recibe contra el expediente                                                                      | Recepción ciega: no ve cantidades pedidas, FOB ni costos                                                                                                                                                                                |
| IM-43 | Expediente de S/ 7,520.00 creado por operaciones; primero libera el gerente y después el admin                | Queda `emitida` con las 2 liberaciones; el mismo gerente no puede dar la segunda                                                                                                                                                        |
| IM-44 | Expediente de S/ 7,520.00 creado por el admin                                                                 | 1 liberación: **solo el gerente**; el admin no libera lo suyo. Con la del gerente queda `emitida`                                                                                                                                       |
| IM-46 | Expediente de S/ 7,520.00 creado por `compras`; libera un gerente y después otro gerente                      | Queda `emitida` con las 2 liberaciones (dos personas de gerencia distintas). Si lo creó un gerente, ese gerente no libera; lo hacen otras dos personas de gerencia                                                                      |

### 12.6 Lecturas

| #     | Caso                                         | Resultado                                                                         |
| ----- | -------------------------------------------- | --------------------------------------------------------------------------------- |
| IM-40 | A del ejemplo base                           | Factor de importación 4,299.80 ÷ 3,000.00 = **1.43**; gastos sobre FOB **43.3 %** |
| IM-41 | A con último costo local de S/ 25.00 sin IGV | Ahorro por unidad 3.50 (25.000000 − 21.499000 = 3.501), **14.0 %**                |
| IM-42 | A con precio de lista S/ 49.90 con IGV       | 42.29 sin IGV − 21.499000 = margen **20.79** por unidad, **49.2 %**               |

## 13. Decisiones para Andrés (recomendación primero)

| #                     | Pregunta                                                  | Recomendación                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **IM-P1** (contador)  | ¿Qué entra al costo?                                      | **La tabla de la sección 6:** FOB, flete, seguro, ad valorem, tasa de despacho, agente, almacén y transporte local, sin IGV. IGV, IPM y percepción son crédito fiscal y **no** entran.                                                                                                                                                                                                                                                                                                                     |
| **IM-P2**             | ¿Cómo se prorratean los gastos?                           | **Por valor FOB por defecto**, con la opción «por cantidad» por gasto; el ad valorem **por serie de la DUA**. Por peso no: el catálogo no tiene pesos. Ejemplo con el ejemplo base: el flete de S/ 1,500.00 da a las pelotas 600.00 por FOB (40 % del FOB) y 500.00 por cantidad (200 de 600 unidades).                                                                                                                                                                                                    |
| **IM-P3**             | ¿Incoterm y DUA?                                          | **FOB y una DUA por expediente.** Si un día se compra CIF o EXW, el flete y el seguro vienen dentro o aparte y se registran igual como gastos; dos DUA para un mismo pedido se registran como dos expedientes.                                                                                                                                                                                                                                                                                             |
| **IM-P4**             | ¿Qué monedas?                                             | **Dólares y soles.** A una fábrica de China se le suele pagar en dólares; yuanes o euros se agregan cuando haya un caso.                                                                                                                                                                                                                                                                                                                                                                                   |
| **IM-P5** (contador)  | ¿Qué tipo de cambio?                                      | **SUNAT venta de la fecha de la DUA para el FOB y de la fecha de cada comprobante para los gastos en dólares.** La diferencia con el pago no va al costo. El contador confirma si los anticipos fijan su propio tipo de cambio.                                                                                                                                                                                                                                                                            |
| **IM-P6**             | ¿Con qué monto se libera?                                 | **El FOB en soles al TC del día del envío**, con la misma tabla de compras (S/ 1,000 y S/ 5,000). **Ojo:** con esa tabla, un expediente de más de S/ 5,000 creado por operaciones o por Andrés no se puede liberar (no quedan tres personas); lo debe registrar alguien con el rol `compras`. Alternativa: para importaciones, que bastan admin y gerente sobre S/ 5,000. **Andrés eligió la alternativa (2026-12-19, sección 14)** y la precisó el mismo día: dos personas de gerencia distintas (IM-46). |
| **IM-P7**             | ¿Comisiones bancarias?                                    | **No entran al costo:** son gasto financiero. Alternativa: sumarlas como un gasto más por FOB.                                                                                                                                                                                                                                                                                                                                                                                                             |
| **IM-P8**             | ¿Faltante que el proveedor no repone?                     | **Su FOB pagado se suma al costo de lo recibido del mismo SKU** (merma de importación). Ejemplo IM-34: 10 pelotas pagadas que no llegaron suben el costo de las 190. Si el proveedor las descuenta o repone, no pasa. **Ajuste del 2026-12-19:** si de un SKU no llegó ninguna unidad, su FOB pagado se reparte por FOB recibido entre los demás SKU que llegaron (IM-45).                                                                                                                                 |
| **IM-P9**             | ¿Gastos estimados al recibir?                             | **Sí, marcados como estimados** y reemplazados por el real antes de liquidar. Así las ventas de las primeras semanas llevan un costo cercano al real y el ajuste final es chico.                                                                                                                                                                                                                                                                                                                           |
| **IM-P10** (contador) | Al liquidar con ventas intercaladas, ¿cuánto va al stock? | **Lo que queda en stock (hasta la cantidad importada) lleva la diferencia completa; lo vendido va al costo de ventas del mes.** Ejemplo IM-24: 90 en stock, 100 importadas → 135.00 al stock y 15.00 a ventas. Alternativa más fina: en proporción al stock que había al recibir (daría 90.00 y 60.00); es más difícil de explicar y casi siempre la diferencia es chica.                                                                                                                                  |
| **IM-P11**            | ¿Contra qué se compara la compra local?                   | **El último costo de compra local del SKU** si existe, y si no un **precio de referencia del mayorista** que se escribe en la línea del expediente (opcional).                                                                                                                                                                                                                                                                                                                                             |
| **IM-P12**            | ¿Quién liquida?                                           | **Admin o gerente, distinto de quien creó el expediente.** Liquidar cambia el costo de todo el stock: es una segunda mirada como la liberación.                                                                                                                                                                                                                                                                                                                                                            |
| **IM-P13**            | ¿Un gasto después de liquidar?                            | **No entra al costo:** se registra como gasto del periodo. Reabrir una liquidación movería otra vez el costo de ventas de meses ya cerrados.                                                                                                                                                                                                                                                                                                                                                               |
| **IM-P14**            | ¿Cómo se registra al proveedor del exterior?              | **Tipo de documento `0` (del exterior) con país e identificador fiscal opcional**, en el mismo maestro de proveedores.                                                                                                                                                                                                                                                                                                                                                                                     |

**Con el contador (L2):** IM-P1, IM-P5 e IM-P10, antes de liquidar la primera importación real.

## 14. Revisión

- **2026-12-19 (Andrés):** aprobados los casos IM-01 a IM-44 y las decisiones de la sección 13:
  - **IM-P1, IM-P2, IM-P3, IM-P4, IM-P5, IM-P7, IM-P8, IM-P9, IM-P10, IM-P11, IM-P12, IM-P13 e IM-P14:** aprobadas tal como están recomendadas.
  - **IM-P6:** eligió la **alternativa**. El monto es el FOB en soles. Hasta S/ 5,000 se usa la tabla de compras. Sobre S/ 5,000 bastan **admin y gerente, en cualquier orden**, sin operaciones aunque el expediente lo cree `compras`. Si el expediente lo creó el **admin**, «basta el gerente»: lo libera solo él. Quedó escrito en las secciones 4 y 11 y en los casos IM-37, IM-43 e IM-44.
- **2026-12-19 (Andrés, al programar la 10.4b):** dos casos que la spec no cerraba.
  - **IM-P8, SKU del que no llegó ninguna unidad** (sin reposición ni descuento): eligió «repartirlo en todo el pedido». Su FOB pagado se prorratea **por valor FOB recibido** entre los demás SKU que sí llegaron. Si no llegó nada de todo el expediente, es un error. Caso nuevo **IM-45**; ajustadas la sección 7 y la decisión IM-P8.
  - **IM-P6, tramo de más de S/ 5,000:** eligió «dos personas de gerencia distintas». Dos liberaciones de admin o gerente, de personas distintas, ninguna quien creó el expediente (pueden ser dos gerentes). Si lo creó el admin, basta una (IM-44 sigue igual). Caso nuevo **IM-46**; ajustadas las secciones 4 y 11, el caso IM-37 y la decisión IM-P6.
  - **IM-P1, IM-P5 e IM-P10** se confirman con el contador (L2) antes de liquidar la primera importación real.
