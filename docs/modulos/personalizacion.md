# Módulo: pedidos de personalización con adelanto (sublimado)

**Estado:** **aprobada por Andrés el 2026-12-17** (casos PZ-01 a PZ-38 y las recomendaciones PZ-P1 a PZ-P12, sección 11). Las preguntas marcadas «contador» (PZ-P1, PZ-P6 y PZ-P11) tocan impuestos: se programan con la recomendación y se confirman en la reunión L2 (`roadmap-maestro.md`), antes de emitir comprobantes reales.
**Roadmap:** `roadmap-maestro.md`, sección 6.10, entrega 10.1 (primera de la ola 10).
**Relacionadas:** `negocio.md` (Personalización), `pos.md` (secciones 5, 6, 9 y 10: montos, cobro, devolución y arqueo), `facturacion.md` (emisión por Nubefact), `inventario.md` (kardex y almacenes), `compras.md` (proveedores), `acceso.md` (matriz prevista: `personalizacion.gestionar`), `crm.md` («Escribir por WhatsApp»), `modelo-datos.md` sección 12.

## 1. Qué registra y qué decisión ayuda a tomar

Una clienta (un club, un colegio, una persona) pide camisetas con nombre, número o escudo. Deja un **adelanto**, la tienda manda las prendas al **taller de sublimado** (tercerizado), las recibe listas, avisa a la clienta y se las entrega cobrando el **saldo**.

**Qué registra (operar):** el pedido con sus prendas y servicios, el adelanto y el saldo con sus comprobantes, dónde está cada prenda (tienda, taller, lista para recoger), a qué taller se mandó y **cuánto cobró el taller**.

**Qué decisión ayuda a tomar (ADR 0018):**

- **Margen real** de cada pedido: precio − costo de la prenda − costo del sublimado (hoy el costo del taller no queda ligado a la venta y el margen se infla).
- **Qué taller rinde**: días entre envío y vuelta, pedidos rehechos y costo por servicio, por taller.
- **Pedidos atrasados y no recogidos**: cuánto dinero y cuántas prendas quedan paradas.
- Qué clientes (clubes, colegios) piden personalización y en qué meses (alimenta los recordatorios del CRM, por ejemplo uniformes en marzo).

## 2. Alcance

**Entra (10.1)**

- Pedido en una **tienda física**, registrado por la vendedora o la encargada, con una o más líneas.
- Cada línea: una **prenda del stock** (SKU y cantidad) o una **prenda que trae la clienta** (solo se cobra el servicio), más uno o más **servicios de personalización** de una lista de tarifas, y un **detalle** de texto (nombres y números, por ejemplo «10 RIVERA, 7 SOTO…»).
- **Adelanto** cobrado en la caja con cualquier medio del POS, con su comprobante de anticipo (PZ-P1). Un solo adelanto por pedido.
- **Saldo** cobrado en la caja al entregar, con el comprobante final que descuenta el anticipo.
- Estados y seguimiento: registrado → en taller → listo → entregado, más cancelado y abandonado (sección 4).
- La prenda del stock pasa por el kardex a un almacén «Personalización» de la tienda mientras no se entrega (sección 5).
- **Costo del sublimado** por pedido, con el taller (proveedor) y su comprobante.
- Aviso a la clienta por WhatsApp con el texto listo (enlace `wa.me`, como el CRM).
- Bandeja «Personalización» por tienda y su lectura en Análisis (sección 9).

**No entra (se propone después)**

- Pedido por chat (Yape con confirmación) o desde la web: usa la misma regla, pero pide su propia entrega (`pedidos-mensaje.md` y `pedido-web.md`).
- Varios adelantos o pagos parciales sucesivos (en 10.1: adelanto y saldo, dos cobros).
- Cupones y canje de puntos en el pedido (PZ-P9). Los puntos **sí se ganan** al entregar.
- Subir el archivo del diseño o fotos del escudo (se pueden mandar por WhatsApp al taller; el detalle de texto basta para la 10.1).
- Pagar al taller: es una cuenta por pagar (ola 9, contabilidad). Aquí solo se registra el monto y su comprobante.
- Entrega parcial (se entrega todo el pedido de una vez).
- Sublimado propio (máquina en la tienda): hoy se terceriza.

## 3. Entregas propuestas

| Entrega   | Qué                                                                                                                                                                                                                                                                                                   | Modelo               | Migración |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------- |
| **10.1a** | Esta spec y su aprobación                                                                                                                                                                                                                                                                             | Opus                 | —         |
| **10.1b** | Reglas puras en `core/personalizacion` con TDD (adelanto mínimo, montos del anticipo y del comprobante final, estados, cancelación, margen) y permisos                                                                                                                                                | Opus                 | —         |
| **10.1c** | Migración **0054** (sección 7), servicios con su integración (registrar con kardex al almacén Personalización, cobrar adelanto, enviar, recibir con costo, entregar con venta final, cancelar con nota de crédito, abandonar), y el armado del anticipo y de la regularización en el envío a Nubefact | Opus                 | 0054      |
| **10.1d** | Pantallas: bandeja y detalle del pedido, alta y edición, cobro del adelanto y del saldo en la caja, tarifas, y lectura en Análisis; e2e                                                                                                                                                               | Sonnet (revisa Opus) | —         |

Toca dinero, comprobantes, stock y permisos: **revisión manual** en 10.1b, 10.1c y 10.1d.

## 4. Estados

| Estado       | Significa                                                                                             | Prenda del stock                           | Sale a                                           |
| ------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------ |
| `registrado` | Pedido armado y **adelanto cobrado**. Se puede corregir el detalle; no las cantidades ni los precios. | En el almacén Personalización de la tienda | `en_taller`, `cancelado`                         |
| `en_taller`  | Se entregó al taller (fecha, taller).                                                                 | Igual (físicamente en el taller)           | `listo`                                          |
| `listo`      | Volvió del taller; **costo del sublimado registrado**. Se avisa a la clienta.                         | Igual                                      | `entregado`, `en_taller` (rehacer), `abandonado` |
| `entregado`  | Se cobró el saldo y se entregó. Terminal.                                                             | Salió con la venta final (`salida_venta`)  | —                                                |
| `cancelado`  | Solo desde `registrado` (aún no va al taller). Devuelve el adelanto. Terminal.                        | Vuelve a la tienda                         | —                                                |
| `abandonado` | La clienta no recogió en el plazo (PZ-P7). Terminal.                                                  | Sale con ajuste (PZ-P7)                    | —                                                |

- No existe un pedido sin adelanto: el pedido se **guarda al cobrar el adelanto** en la caja (antes es un borrador de pantalla). Así no hay pedidos «fantasma» ni prendas apartadas sin dinero.
- Cada cambio de estado guarda quién y cuándo (de ahí salen los tiempos de taller y de recojo).
- **Fecha prometida** obligatoria al registrar (por defecto, hoy + 7 días). Un pedido `registrado` o `en_taller` pasada la fecha sale «atrasado» en la bandeja.
- **Rehacer** (`listo → en_taller`): el taller se equivocó (nombre mal escrito). Se anota el motivo; el costo del sublimado del primer intento queda y el del rehacer se suma solo si el taller lo cobra (normalmente no). Si la prenda quedó inservible, ver PZ-P10.
- Para cambiar cantidades o prendas después de registrar: se cancela y se registra otro (como el pedido por chat: lo cobrado no cambia en silencio).

## 5. Prenda y stock (reglas de oro 3)

- **Almacén «Personalización»** (tipo nuevo `personalizacion`), **uno por tienda**, sin venta directa. La prenda del pedido sale de la tienda y entra ahí con una **transferencia interna inmediata** (movimientos `salida_transferencia` e `ingreso_transferencia` en la misma transacción, al costo promedio vigente; sin guía ni estado «en tránsito»: no sale de la empresa a otra tienda).
  - Así el conteo de la tienda cuadra mientras la prenda está apartada o en el taller, y «Stock» muestra cuántas prendas hay en personalización.
  - Por qué no una reserva como la del chat: aquí la prenda se separa físicamente (en una bolsa con el pedido) y puede pasar semanas en el taller; una reserva sin kardex dejaría el conteo de la tienda con faltante.
- Stock insuficiente en la tienda: no se registra (mismo error y mismo candado que una venta, ADR 0010).
- **Al entregar:** la venta final saca la prenda del almacén Personalización (`salida_venta`) al costo promedio de ese almacén. Como entró al costo de la tienda ese mismo día, el costo es el de la tienda al registrar.
- **Al cancelar:** vuelve a la tienda con la transferencia inversa, al costo con que entró.
- **Prenda de la clienta:** no toca el kardex. La línea es solo servicio.
- Las escalas por volumen y la lista de precios de la clienta aplican a la prenda igual que en la caja (función de precio de `core`). Ejemplo: 12 camisetas del mismo producto toman la escala de 12+.

## 6. Dinero

### 6.1 Total del pedido

- Líneas de prenda: precio de `core` (lista, escala, lista del cliente) por cantidad; descuento manual con el **mismo tope por rol y la misma aprobación con PIN** que la caja.
- Líneas de servicio: precio de la **tarifa** de personalización (sección 7, `personalizacion_tarifa`; la mantiene el `admin`, como las tarifas de envío) por cantidad. El servicio también admite descuento manual con tope.
- Venta bajo costo: la prenda sigue la regla de siempre (aprobación del `admin`). El servicio no se compara con su costo al registrar (aún no se conoce); el margen negativo se ve en Análisis.
- Precios y totales en múltiplos de S/ 0.10, como en la caja (`pos.md` sección 5).

### 6.2 Adelanto (PZ-P2)

- **Mínimo: 50 % del total, redondeado hacia arriba a S/ 0.10.** Se puede dejar más, hasta el 100 %.
- Se cobra en la **caja del turno abierto** de la tienda del pedido, con cualquier medio del POS (efectivo con vuelto, Yape, Plin, tarjeta, transferencia), con su número de operación como cualquier venta. **No** se paga con el saldo de una nota de crédito (PZ-P9).
- Genera un **comprobante de anticipo** (PZ-P1): boleta o factura según la clienta, serie de la caja, una sola línea «Anticipo pedido PZ-000123», gravada, con base e IGV desglosados del monto (función `desglosarTotal`). Boleta desde S/ 700.00 pide documento, como siempre (el pedido ya exige una clienta identificada).
- En el arqueo, el adelanto **es una venta del turno** por su medio (entra al esperado como cualquier venta).

### 6.3 Saldo y comprobante final

- Saldo = total del pedido − adelanto. Se cobra en la caja de la tienda del pedido al entregar, con cualquier medio (incluido el saldo de una nota de crédito, que se usa entero como siempre).
- La **venta final** tiene todas las líneas del pedido (prendas y servicios) con sus montos completos, su costo y quién atendió; y **descuenta el anticipo**:
  - Gravada del comprobante = suma de bases de las líneas − base del anticipo.
  - IGV del comprobante = suma de IGV de las líneas − IGV del anticipo.
  - Total del comprobante = total de las líneas − total del anticipo = **saldo**.
  - Los pagos de la venta final suman el saldo.
  - En Nubefact: `total_anticipo` y una línea con `anticipo_regularizacion = true` que cita la serie y el número del anticipo (`docs/Proveedor PSE/…`, ejemplos 14 y 15).
- **Adelanto del 100 %:** el comprobante final sale con total S/ 0.00 y la venta final no lleva pagos (PZ-P11, contador).
- El tipo del comprobante final es el mismo del anticipo (boleta con boleta, factura con factura) y a la misma clienta.

### 6.4 Costo del sublimado (PZ-P6)

- Se registra **al recibir del taller** y es obligatorio para pasar a `listo`: taller (un proveedor de `compras`), monto y si el taller dio **factura** (con IGV) o no (recibo, boleta o nada).
- **Costo para el margen:** con factura, el monto sin IGV (base); sin factura, el monto completo (no hay crédito fiscal).
- Se reparte entre las líneas de servicio del pedido en proporción a su total (céntimos sobrantes a los mayores restos, la función de reparto que ya existe) y queda en `venta_linea.costo_unitario` de cada servicio de la venta final. Así la regla «cada línea guarda su costo» se cumple y el margen real de Análisis lo toma sin cambios.
- El monto se puede corregir mientras el pedido no está `entregado` (con auditoría). Después, la venta es inmutable.
- Quién: quien tiene `personalizacion.gestionar` (la encargada lo ve en el papel del taller; escribirlo no le muestra el costo de los productos).

### 6.5 Cancelación y devolución del adelanto (PZ-P3)

- **Solo en `registrado`** (la prenda aún no se tocó). Nota de crédito motivo `01` (anulación de la operación) por el total del anticipo, con serie de la caja.
- El dinero **sí se devuelve** (no es la devolución de una prenda: no se entregó nada), en el turno abierto de esa tienda, por el mismo medio del adelanto o en efectivo, con número de operación si no es efectivo. Entra al arqueo como reembolso (como la devolución por falla de `pos.md` sección 9).
- Lo hace la encargada o el admin (`personalizacion.cancelar`), con motivo y auditoría. La prenda vuelve a la tienda.
- **Desde `en_taller` no se cancela:** la prenda ya está personalizada con datos de la clienta y no se vende a otra. Si la clienta desiste, el pedido sigue hasta `abandonado` (PZ-P7).
- **Error al cobrar el adelanto** (el mismo turno y el mismo día): se anula el adelanto como una venta (`pos.md` sección 8) y el pedido queda `cancelado` sin nota de crédito.

### 6.6 Garantía después de entregar

- La prenda personalizada **no admite cambio** (ya está así en `pos.md`: `admite_cambio = false` para lo personalizado). Con falla del sublimado o de la prenda aplica la devolución por falla de siempre sobre la venta final; el anticipo no se toca.

## 7. Datos (borrador de la migración 0054)

- `almacen.tipo` agrega `personalizacion` (uno por local, con `local_id` obligatorio; índice único parcial). Lo crea el seed y la migración para cada tienda existente.
- `personalizacion_tarifa`: `nombre` («Nombre y número», «Escudo», «Número solo»), `precio` `numeric(14,2)` con IGV, `activo`, auditoría.
- `pedido_personalizacion`: `numero` legible `PZ-000001`, `local_id`, `cliente_id` (obligatorio, con teléfono), `estado`, `fecha_prometida`, `atendio_id` (vendedora), `taller_id` (proveedor, al enviar), `costo_sublimado` `numeric(14,2)`, `costo_con_factura`, `taller_comprobante` (texto), `venta_anticipo_id`, `venta_final_id`, `nota_credito_id`, marcas de tiempo y usuario de cada estado, `motivo_cancelacion`, `created_*`, `updated_at`.
- `pedido_personalizacion_linea`: `pedido_id`, `tipo` (`prenda_stock` | `prenda_cliente` | `servicio`), `sku_id` (solo `prenda_stock`), `tarifa_id` (solo `servicio`), `descripcion` (prenda de la clienta), `cantidad`, `precio_lista`, `precio_unitario`, `descuento` y su motivo y autorizador, `total`, `detalle` (nombres y números, hasta 2 000 caracteres).
- `pedido_personalizacion_evento` (solo se inserta): estado anterior y nuevo, quién, cuándo, motivo (rehacer, cancelar, abandonar).
- `venta.tipo` (`normal` | `anticipo`); `venta_linea.tipo` agrega `anticipo`; `venta.anticipo_venta_id` (la final apunta a su anticipo); `venta.total_anticipo`. El `CHECK` `venta_linea_servicio_sin_sku` se cambia para que un servicio **de una venta de personalización** pueda llevar costo (hoy exige costo 0).
- Permisos por columna para `aspire_app` en las tablas nuevas; la app no borra (sin `DELETE`). Auditoría en precios de tarifa, costo del sublimado, cancelaciones y abandonos.

## 8. Casos de prueba (los aprueba Andrés)

**Datos de los casos.** Tienda TDA1. Camiseta Aspire Dry talla M a **S/ 59.90** (costo promedio sin IGV S/ 25.000000; 10 en TDA1). Tarifas: «Nombre y número» **S/ 20.00**, «Escudo» **S/ 10.00**. Vendedora con tope de descuento 5 %.

### 8.1 Adelanto y montos

| #     | Caso                                                           | Resultado esperado                                                          |
| ----- | -------------------------------------------------------------- | --------------------------------------------------------------------------- |
| PZ-01 | 1 camiseta + «Nombre y número»                                 | Total S/ 79.90; adelanto mínimo S/ 40.00 (39.95 hacia arriba a S/ 0.10)     |
| PZ-02 | Mismo pedido, adelanto S/ 39.90                                | Error `ADELANTO_MENOR_AL_MINIMO` (mínimo S/ 40.00); no se guarda nada       |
| PZ-03 | Adelanto S/ 40.00                                              | Comprobante de anticipo: total 40.00, base 33.90, IGV 6.10                  |
| PZ-04 | Adelanto S/ 80.00 (más que el total 79.90)                     | Error `ADELANTO_MAYOR_AL_TOTAL`                                             |
| PZ-05 | Adelanto de S/ 79.90 (100 %)                                   | Válido; saldo S/ 0.00                                                       |
| PZ-06 | Total S/ 120.00 (mínimo exacto)                                | Mínimo S/ 60.00                                                             |
| PZ-07 | 12 camisetas (escala 12+) + 12 «Nombre y número»               | La prenda toma el precio de la escala de 12+; el servicio, 12 × 20.00       |
| PZ-08 | Adelanto en efectivo S/ 50.00 con S/ 40.00 de adelanto         | Vuelto S/ 10.00; el arqueo cuenta S/ 40.00 en efectivo como venta del turno |
| PZ-09 | Adelanto pagado con saldo de nota de crédito                   | Error `MEDIO_NO_PERMITIDO_EN_ADELANTO`                                      |
| PZ-10 | Descuento de 5 % en la camiseta por la vendedora (tope exacto) | Se acepta sin aprobación; 6 % pide PIN de la encargada                      |

### 8.2 Comprobante final

| #     | Caso                                                     | Resultado esperado                                                                                                                                                                                                     |
| ----- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PZ-11 | Entregar PZ-03 (adelanto 40.00)                          | Líneas: camiseta 59.90 (base 50.76, IGV 9.14), servicio 20.00 (base 16.95, IGV 3.05). Comprobante final: gravada 67.71 − 33.90 = **33.81**, IGV 12.19 − 6.10 = **6.09**, total **39.90** = saldo; 33.81 + 6.09 = 39.90 |
| PZ-12 | Pagos del saldo suman S/ 39.80                           | Error `PAGOS_NO_CUADRAN` (deben sumar 39.90)                                                                                                                                                                           |
| PZ-13 | Entregar PZ-05 (adelanto del 100 %)                      | Comprobante final total S/ 0.00 (gravada 0.00, IGV 0.00); la venta final sin pagos                                                                                                                                     |
| PZ-14 | Anticipo con boleta y la clienta pide factura al recoger | Error `TIPO_COMPROBANTE_DISTINTO_AL_ANTICIPO` (se mantiene boleta)                                                                                                                                                     |
| PZ-15 | Entregar un pedido sin costo de sublimado                | Imposible: no está `listo` (error `PEDIDO_NO_LISTO`)                                                                                                                                                                   |

### 8.3 Costo del sublimado y margen

| #     | Caso                                                  | Resultado esperado                                                        |
| ----- | ----------------------------------------------------- | ------------------------------------------------------------------------- |
| PZ-16 | Taller cobra S/ 9.44 con factura                      | Costo del servicio S/ 8.00 (9.44 ÷ 1.18)                                  |
| PZ-17 | Taller cobra S/ 8.00 sin factura                      | Costo del servicio S/ 8.00                                                |
| PZ-18 | Margen de PZ-11 con costo 8.00                        | Venta sin IGV 67.71 − prenda 25.00 − sublimado 8.00 = **S/ 34.71**        |
| PZ-19 | 2 servicios (20.00 y 10.00) y costo 10.00 sin factura | Se reparte 6.67 y 3.33 (proporcional al total; el céntimo al mayor resto) |
| PZ-20 | Corregir el costo en `listo`                          | Se acepta con auditoría; en `entregado`, error `PEDIDO_CERRADO`           |

### 8.4 Stock

| #     | Caso                                        | Resultado esperado                                                      |
| ----- | ------------------------------------------- | ----------------------------------------------------------------------- |
| PZ-21 | Registrar 3 camisetas con 10 en TDA1        | TDA1 queda en 7 y Personalización TDA1 en 3, por kardex, al costo 25.00 |
| PZ-22 | Registrar 11 camisetas con 10 en TDA1       | `STOCK_INSUFICIENTE`; no queda pedido ni cobro                          |
| PZ-23 | Dos pedidos a la vez por la última camiseta | Uno se registra; el otro recibe `STOCK_INSUFICIENTE` y no cobra         |
| PZ-24 | Entregar el pedido de 3                     | Personalización TDA1 en 0; `salida_venta` de 3 al costo 25.00           |
| PZ-25 | Prenda de la clienta + «Nombre y número»    | Sin movimientos de kardex; total S/ 20.00, mínimo S/ 10.00              |

### 8.5 Estados, cancelación y abandono

| #     | Caso                                                | Resultado esperado                                                                                                                            |
| ----- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| PZ-26 | Cancelar en `registrado` con adelanto 40.00 en Yape | Nota de crédito 01 por 40.00; reembolso 40.00 Yape en el arqueo del turno; la prenda vuelve a TDA1; estado `cancelado`                        |
| PZ-27 | Cancelar en `en_taller`                             | Error `NO_SE_CANCELA_EN_TALLER`                                                                                                               |
| PZ-28 | Anular el adelanto en el mismo turno y día          | Se anula como venta; pedido `cancelado` sin nota de crédito; la prenda vuelve                                                                 |
| PZ-29 | Pasar a `listo` sin costo                           | Error `FALTA_COSTO_SUBLIMADO`                                                                                                                 |
| PZ-30 | Rehacer desde `listo`                               | Vuelve a `en_taller` con motivo; el costo se conserva                                                                                         |
| PZ-31 | `listo` hace 60 días, el admin marca abandonado     | Estado `abandonado`; la prenda sale de Personalización con ajuste motivo `merma` (texto «pedido abandonado PZ-…»); el anticipo no se devuelve |
| PZ-32 | Marcar abandonado a los 59 días                     | Error `AUN_NO_SE_ABANDONA`                                                                                                                    |
| PZ-33 | Pedido `en_taller` con fecha prometida ayer         | Sale «atrasado» en la bandeja                                                                                                                 |

### 8.6 Permisos

| #     | Caso                                      | Resultado esperado                                                            |
| ----- | ----------------------------------------- | ----------------------------------------------------------------------------- |
| PZ-34 | Vendedora de TDA1 registra en TDA1        | Permitido                                                                     |
| PZ-35 | Vendedora de TDA1 registra en TDA2        | `ErrorNoAutorizado`                                                           |
| PZ-36 | Vendedora registra el costo del sublimado | `ErrorNoAutorizado` (`personalizacion.gestionar`)                             |
| PZ-37 | Encargada cancela un pedido de su tienda  | Permitido                                                                     |
| PZ-38 | `contador` abre la bandeja                | `ErrorNoAutorizado` (ve el anticipo y la venta en comprobantes, como siempre) |

## 9. Permisos y pantallas

**Permisos** (cambia la fila prevista de `acceso.md`; **revisión manual**):

| Acción                                                                                       | Quién                                             |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `personalizacion.registrar` (armar, cobrar adelanto y saldo en la caja, marcar entregado)    | vendedora, encargada (su tienda); admin           |
| `personalizacion.gestionar` (enviar al taller, recibir con costo, rehacer, corregir detalle) | encargada (su tienda), operaciones (todas); admin |
| `personalizacion.cancelar` (cancelar con devolución, abandonar)                              | encargada (su tienda); admin                      |
| `personalizacion.tarifas`                                                                    | admin                                             |

`ventas_online` no entra en la 10.1 (el pedido por chat va aparte). Los costos del sublimado los ven quienes tienen `personalizacion.gestionar`; el margen del pedido, solo quien tiene `costos.ver`.

**Pantallas (10.1d):**

- **Personalización** (menú Ventas): bandeja por tienda con pestañas por estado, «atrasados» y «por recoger» con días, búsqueda por número, clienta o teléfono.
- **Nuevo pedido:** clienta (búsqueda y alta rápida), líneas con prenda o prenda de la clienta, servicios, detalle, fecha prometida, total y adelanto mínimo; «Cobrar adelanto» lleva a la caja con el pedido cargado.
- **Detalle:** historial de estados, botones según estado y permiso, costo del sublimado, «Avisar por WhatsApp» con el texto (número de pedido, saldo, horario de la tienda) y, con `costos.ver`, el margen.
- **Caja:** «Cobrar adelanto» y «Entregar pedido» (busca por número o escaneando el ticket del adelanto, que imprime el número del pedido).
- **Tarifas de personalización** (Maestros).
- **Análisis → Personalización:** pedidos y margen real por mes, días en taller por taller, rehechos, atrasados y no recogidos con su dinero.

## 10. Decisiones para Andrés (recomendación primero)

| #                     | Pregunta                                    | Recomendación                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PZ-P1** (contador)  | ¿El adelanto lleva comprobante al cobrarlo? | **Sí, comprobante de anticipo**, y el final lo descuenta. En la venta de bienes, el IGV nace con el pago recibido antes de la entrega y el comprobante se emite al recibirlo ([Reglamento de Comprobantes, cap. I](https://www.sunat.gob.pe/legislacion/comprob/regla/capituloI.pdf); [Reglamento del IGV, cap. II](https://www.sunat.gob.pe/legislacion/igv/regla/cap2.pdf)). Nubefact ya lo soporta. Cobrar el adelanto «en negro» y emitir todo al final es más simple pero incumple. |
| **PZ-P2**             | Adelanto mínimo                             | **50 %** del total, hacia arriba a S/ 0.10.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **PZ-P3**             | ¿Se devuelve el adelanto si cancela?        | **Sí, en dinero, solo antes de mandar al taller.** Después ya no se cancela.                                                                                                                                                                                                                                                                                                                                                                                                             |
| **PZ-P4**             | ¿Cómo se aparta la prenda?                  | **Kardex al almacén «Personalización» de la tienda** al registrar (sección 5), no una reserva.                                                                                                                                                                                                                                                                                                                                                                                           |
| **PZ-P5**             | ¿De dónde sale el precio del servicio?      | **Tarifas fijas** que mantiene el admin, con el descuento con tope de siempre. Precio libre escrito por la vendedora se descarta: se salta el control de descuentos.                                                                                                                                                                                                                                                                                                                     |
| **PZ-P6** (contador)  | Costo del sublimado                         | Obligatorio para pasar a «listo»; **sin IGV si el taller da factura, completo si no**; lo escribe la encargada u operaciones.                                                                                                                                                                                                                                                                                                                                                            |
| **PZ-P7**             | Pedido no recogido                          | Aviso desde los **30 días** en «listo»; el admin lo marca **abandonado desde los 60**: la prenda sale con ajuste `merma` y el adelanto no se devuelve. Debe decirse en el ticket del adelanto.                                                                                                                                                                                                                                                                                           |
| **PZ-P8**             | ¿Quién registra?                            | Vendedora y encargada de su tienda (tabla de la sección 9).                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **PZ-P9**             | Cupones, puntos y saldo de nota de crédito  | Sin cupón ni canje de puntos en la 10.1; el saldo de nota de crédito solo en el saldo final, no en el adelanto. Los puntos se ganan al entregar, sobre el total del pedido.                                                                                                                                                                                                                                                                                                              |
| **PZ-P10**            | Prenda arruinada por el taller              | Sale de Personalización con ajuste `dañado` y entra otra del stock al mismo pedido (transferencia interna); el reclamo al taller va por fuera.                                                                                                                                                                                                                                                                                                                                           |
| **PZ-P11** (contador) | Adelanto del 100 %                          | Se permite; el comprobante final sale en S/ 0.00 regularizando el anticipo.                                                                                                                                                                                                                                                                                                                                                                                                              |
| **PZ-P12**            | Fecha prometida por defecto                 | Hoy + 7 días, editable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## 10b. Agregado al implementar la 10.1b (2026-12-17)

- **PZ-12:** el error es `PAGO_INSUFICIENTE`, el mismo de la caja (`validarPagos`), no un código nuevo. Con saldo S/ 0.00 (PZ-13) un pago de más es `PAGO_EXCEDE`.
- Reglas sin cambio de dinero que la spec daba por hechas: el adelanto es mayor que cero y múltiplo de S/ 0.10 (`ADELANTO_INVALIDO`); un pedido sin servicio no es personalización (`SIN_SERVICIO`); el costo no se registra antes de que el pedido vaya al taller (`PEDIDO_NO_EN_TALLER`); la prenda de la clienta lleva descripción (`FALTA_DESCRIPCION_PRENDA`).
- El adelanto tampoco se paga por la pasarela web (`MEDIO_NO_PERMITIDO_EN_ADELANTO`): la 10.1 es solo de caja.
- Los días (abandono, aviso por recoger, atraso, fecha prometida) se cuentan por día de calendario en Lima.
- Con el 100 % adelantado, la base y el IGV del comprobante final se dejan en 0.00 aunque el redondeo por línea dejara un céntimo de diferencia entre ellos.
- Las reglas están en `packages/core/src/personalizacion/reglas.ts`; PZ-07, PZ-08, PZ-21 a PZ-24 y PZ-28 se prueban en la integración de la 10.1c (necesitan la base).

## 10c. Agregado al implementar la 10.1c1, migración 0054 (2026-12-17)

- **El almacén «Personalización» se crea al primer pedido de cada tienda**, no en la migración ni en el seed: así ninguna pantalla ni prueba que lista almacenes cambia hasta que se use. Todo lo que elige «el almacén de una tienda» ya filtra `tipo = 'normal'` (caja, pedidos, web, transferencias, ajustes, stock mínimo); se corrigieron las ayudas de prueba y los seeds de demo que no filtraban.
- **Ese almacén no se toca a mano:** no es origen ni destino de una transferencia ni lleva ajuste manual (`ALMACEN_PERSONALIZACION`), ni toma de inventario, ni stock mínimo (`STOCK_MINIMO_PERSONALIZACION`). Sus movimientos salen solo del pedido.
- **Venta:** `venta.tipo` (`normal` | `anticipo`), `venta.anticipo_venta_id` y `venta.total_anticipo` (la venta final guarda su total completo; un anticipo tiene una sola venta final). `venta_linea.tipo` suma `anticipo` (cantidad 1, sin SKU ni costo). **Un servicio ya puede llevar costo** (el sublimado); el envío sigue en S/ 0.00 porque core lo arma así.
- **Comprobante:** `total_anticipo` y `anticipo_comprobante_id` (el anticipo que regulariza). Sus montos ya llevan el anticipo descontado; puede salir en S/ 0.00 solo si regulariza uno (PZ-13).
- **Pedido:** número `PZ-000001`; el adelanto es la mitad o más del total también en la base; un pedido cerrado no cambia y ninguno se borra; de las líneas solo cambia el detalle; el historial solo se inserta. La API de la tienda y analytics no leen estas tablas.
- **Kardex:** `movimiento_kardex.personalizacion_linea_id` es el origen de los movimientos de la prenda al entrar o salir del almacén «Personalización» (tipos `salida_transferencia` e `ingreso_transferencia`, sin documento de transferencia).
- **Devolución del adelanto:** motivo nuevo de devolución `anticipo` (nota de crédito 01 sobre el comprobante de anticipo): siempre total, reembolsado desde el turno abierto por cualquier medio del arqueo, sin pasarela. Así entra al arqueo como reembolso, igual que la falla. En «Devoluciones» se lee «Adelanto devuelto».
- **Análisis y CRM ya excluyen las líneas de anticipo** (margen, ficha del cliente): la venta final lleva el ingreso completo.

## 10d. Agregado al implementar la 10.1c2, servicios (2026-12-17)

- `core/personalizacion/servicio.ts`: tarifas, registrar con adelanto, enviar al taller, recibir, corregir costo, rehacer, entregar, cancelar y abandonar. Cada paso guarda su evento y su auditoría.
- **Descuento sobre el tope y venta bajo costo** aún no se aprueban en el registro: se rechazan con `REQUIERE_APROBACION_DESCUENTO` y `REQUIERE_APROBACION_BAJO_COSTO`. La aprobación llega con la pantalla (10.1d), con el mismo flujo de la caja.
- **Abandono:** la prenda sale del almacén «Personalización» con un movimiento `ajuste_salida` cuyo origen es la línea del pedido (no se crea un documento de ajuste aparte). El adelanto queda como ingreso: la venta de anticipo sigue vigente.
- **Cancelación:** la prenda vuelve a la tienda al mismo costo con que entró al almacén «Personalización».
- **Caja:** la venta que regulariza un adelanto cuenta en el turno solo el saldo (total − adelanto), en el resumen del cierre y en los totales por turno; el adelanto ya contó en su propio turno. Lo esperado por medio no cambia (sale de los pagos).

## 10e. Agregado al implementar la 10.1c3 (2026-12-17)

- **Margen (Análisis y ficha CRM):** el servicio de una venta que regulariza un adelanto (el sublimado) entra al margen como producto, con su costo (PZ-18), y en Análisis se agrupa como «Servicio de personalización» (salvo al agrupar por tienda). El envío sigue fuera del margen como antes.
- **Nubefact:** el comprobante del adelanto va con `sunat_transaction` 4 (venta interna – anticipos). El final lleva sus líneas completas, la cabecera ya descontada (`total_gravada`, `total_igv` y `total` netos), `total_anticipo` y al final una línea `anticipo_regularizacion: true` con los montos del anticipo y su serie y número. Armado según los campos de la guía JSON de Nubefact (`docs/Proveedor PSE/`); sus ejemplos 14 y 15 no están en el repo: **comprobarlo en el carril local contra el demo de Nubefact** antes de cobrar adelantos reales.
- **Inicio (ventas del periodo) y compras por cliente del CRM:** la venta de anticipo no cuenta; el ingreso completo entra con la venta final. La devolución de un adelanto (motivo `anticipo`) tampoco cuenta.

## 10f. Agregado al implementar la 10.1d1, pantallas (2026-12-17)

- **Personalización** (Ventas y caja): bandeja con pestañas por estado, «Atrasados» y «Por recoger (30+ días)», búsqueda por número, clienta o teléfono. **Detalle** con líneas, taller, costo (quien gestiona), margen (con `costos.ver`, ya entregado), pasos según estado y permiso, «Avisar por WhatsApp» cuando está listo e historial.
- **Tarifas de personalización** (Administración), solo admin.
- «Cancelar» se hace con el turno abierto de la caja de ese equipo (devuelve el adelanto). «No recogido» aparece desde los 60 días de listo.
- El texto de WhatsApp aún no lleva el horario de la tienda (no se guarda en el ERP).
- Siguen la 10.1d2 (caja: registrar con adelanto y entregar con saldo, con las aprobaciones de descuento y bajo costo) y la 10.1d3 (Análisis → Personalización).

## 10g. Agregado al implementar la 10.1d2, caja (2026-12-17)

- **Caja → Personalización:** «Nuevo pedido» (clienta con el diálogo de la caja, prenda del stock por código o nombre, prenda de la clienta, servicios con su detalle, fecha prometida, total y adelanto mínimo calculados en el servidor con `cotizarPedidoPersonalizacion`, cobro con uno o varios medios) y «Por entregar» (los listos de la tienda; cobra el saldo o, con el 100 %, entrega sin cobrar). Los dos terminan en el ticket.
- Aún **no** se ofrece en esta pantalla: descuento por línea (y su aprobación), pagar el saldo con una nota de crédito, elegir otra vendedora que atendió y alta de la clienta con teléfono desde el diálogo (si no tiene teléfono, se agrega en su ficha). Se suman cuando Andrés lo pida.

## 10h. Agregado al implementar la 10.1d3, Análisis → Personalización (2026-12-17)

- **Análisis → Personalización** (`reportes.margen`: admin, operaciones y gerente, como «Margen real»), con Excel. Por defecto, los últimos 6 meses.
- **Por mes** (en Lima), cada hecho en el mes en que pasó: registrados (al cobrar el adelanto), entregados con su venta sin IGV, costo de prendas, costo del sublimado y margen (la venta final, PZ-18), cancelados, y no recogidos con el adelanto retenido (sin IGV) y las prendas perdidas a su costo (el ajuste de PZ-31).
- **Talleres:** una «vuelta» va del envío o del «rehacer» a la recepción, en días de calendario de Lima; promedio y máximo de las vueltas que terminaron en el periodo, rehechos del periodo, pedidos en el taller ahora con los días del más largo, y el costo del sublimado de los que volvieron en el periodo.
- **Atrasados y por recoger** son una foto de hoy (las mismas reglas que la bandeja), con adelanto y saldo por cobrar.
- No muestra datos de la clienta: solo el número del pedido (con enlace al detalle para quien ve la bandeja).
- El margen es el de la entrega: una devolución por falla posterior resta en «Margen real», no aquí.
- Cálculo en `core/personalizacion/lectura.ts` (puro) y `servicio-lectura.ts` (consultas). No agrega reglas de dinero: suma montos ya guardados.

## 11. Revisión

- **2026-12-17, Andrés:** «Ok a todo lo recomendado». Aprobados los casos PZ-01 a PZ-38 (sección 8) y las decisiones PZ-P1 a PZ-P12 tal como las recomienda la sección 10. PZ-P1, PZ-P6 y PZ-P11 se programan así y se confirman con el contador (L2) antes de emitir comprobantes reales.
