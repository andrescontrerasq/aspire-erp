# Módulo: cupones (entrega 2.1)

**Estado:** **aprobada por Andrés el 2026-12-09** (casos de la sección 4 y todas las propuestas de la sección 7; en P1, la opción a). Las reglas de negocio ya están decididas en `tienda.md`, sección 9 (puntos 12 a 20, 2026-11-28); esta spec no las cambia. Agrega lo que falta para programar con TDD: qué funciones de `core` se reutilizan (sección 2), los **casos de prueba** con entradas y resultado en soles (sección 4), el permiso (sección 5), el borrador de la migración **0035** (sección 6) y las **decisiones** sobre lo que la sección 9 no respondía (sección 7).
**Roadmap:** `roadmap-maestro.md`, sección 6.2, entrega 2.1 (subtareas 1 y 2). Con la aprobación, siguen las reglas puras (subtarea 3).
**Relacionadas:** `tienda.md` (sección 9, reglas; sección 11b, permisos), `pos.md` (sección 5, montos, descuento y bajo costo), `pedidos-mensaje.md` (reserva y envío), `acceso.md` (matriz de permisos).

## 1. Qué hace y qué decisión ayuda a tomar

Un cupón es un código que da un descuento (porcentaje, monto fijo o envío gratis) en la web, en la caja o en un pedido por chat. Lo crean `admin` y `gerente`; el ERP valida el código, calcula el descuento por línea y cuenta los usos juntos para todos los canales.

**Decisión que ayuda a tomar (ADR 0018):** qué cupones generan ventas y a qué costo en descuento, en qué canal se usan y si atraen clientas nuevas (documento que no había comprado) o descuentan a las de siempre. Todo sale de `cupon_uso` (sección 6).

## 2. Inventario: lo que el cupón reutiliza o respeta (subtarea 1, 2026-12-09)

Leído en `main` (`packages/core/src/ventas`, `pedidos`, `dinero`, `acceso`). Lo que el cupón **debe reutilizar** para no tener dos reglas del mismo cálculo:

| Función (archivo)                                                                  | Qué hace hoy                                                                                                                                                            | Cómo la usa el cupón                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `monto`, `aTexto`, `redondearHaciaArriba`, `piso`, `comparar`… (`dinero/index.ts`) | Aritmética decimal (`decimal.js`) con textos de entrada y salida.                                                                                                       | Todo el cálculo del cupón. Nunca `number` para dinero.                                                                                                                                                                                             |
| `calcularLineaVenta` (`ventas/montos.ts`)                                          | Línea con descuento `{ tipo: "porcentaje" \| "monto" }`: `total = techo a S/ 0.10 (bruto − descuento)`; base = total ÷ 1.18; IGV = resta; valor unitario a 6 decimales. | Cupón de **porcentaje en caja y chat**, línea por línea (si Andrés lo confirma, P3). **Ojo:** rechaza un descuento igual al bruto (`DESCUENTO_INVALIDO`), así que el envío gratis (descuento del 100 % de la línea de envío) necesita otro camino. |
| `desglosarTotal` (`ventas/montos.ts`)                                              | Base e IGV de un total con IGV incluido; el total no cambia.                                                                                                            | Base e IGV de cada línea de la **web**, cuyo total no es múltiplo de S/ 0.10 (S/ 34.83).                                                                                                                                                           |
| `totalesVenta` (`ventas/montos.ts`)                                                | Totales = suma de las líneas.                                                                                                                                           | Igual: los totales del pedido con cupón son la suma de sus líneas.                                                                                                                                                                                 |
| `repartirDescuentoTotal` (`ventas/descuento-total.ts`)                             | Reparte un total pedido entre líneas en proporción a su bruto, en décimos de sol, con los décimos sobrantes a los mayores restos. Exige total > 0.                      | **Monto fijo y tope en caja y chat**, solo entre las líneas del alcance.                                                                                                                                                                           |
| `aprobacionDescuento` y `politica_descuento` (`ventas/descuentos.ts`)              | Tope del descuento **manual** por rol (5 % y 15 %).                                                                                                                     | **No se aplica** al descuento del cupón: lo aprobó quien creó el cupón (`tienda.md` 9.2). Solo vuelve a contar si se permite un descuento manual además del cupón (P9).                                                                            |
| `esBajoCosto` (`ventas/aprobaciones.ts`)                                           | Bajo costo = valor unitario sin IGV **menor** que el costo promedio sin IGV; igual al costo no es bajo costo.                                                           | La misma regla al guardar el cupón y al usarlo (sección 4.9).                                                                                                                                                                                      |
| `validarAprobadorBajoCosto` (`ventas/aprobaciones.ts`)                             | Solo `ventas.aprobar_bajo_costo` (`admin`) y nunca quien pidió.                                                                                                         | Aprobar el cupón bajo costo que guardó un `gerente` (en «Por aprobar»). Cuando lo guarda un `admin`, el guardado ya es su aprobación (`tienda.md` 9.3), así que ahí **no** se llama a `validarQueNoSeaQuienPide`.                                  |
| `aprobadorRequerido` (`pedidos/aprobaciones.ts`)                                   | En un pedido por chat, bajo costo → `admin`.                                                                                                                            | Una línea con cupón no pide aprobación de bajo costo: si el cupón no tiene la aprobación de `admin`, **no aplica a esa línea** (`tienda.md` 9.3).                                                                                                  |
| `MOTIVOS_DESCUENTO` (`ventas/motivos-descuento.ts`, `db/schema/ventas.ts`)         | Lista corta del descuento manual; `liquidacion` limita el cambio en la devolución (`ventas/devolucion.ts`).                                                             | La base agrega el motivo `cupon` (sección 6), pero **no** la lista que elige la vendedora: un cupón solo se aplica escribiendo el código.                                                                                                          |
| `totalesPedido` (`pedidos/reglas.ts`)                                              | Envío como línea de servicio gravada; el descuento del pedido es solo el de los productos.                                                                              | El envío gratis por cupón necesita que la línea de envío lleve descuento (bruto 15.00, descuento 15.00, total 0.00); hoy `totalesPedido` no lo admite. Se extiende en la subtarea 3.                                                               |
| `validarEntrega` (`pedidos/reglas.ts`)                                             | Un recojo no lleva costo de envío.                                                                                                                                      | Base del caso del envío gratis en un recojo (P7).                                                                                                                                                                                                  |
| `DURACION_RESERVA_MS` y `estadoReserva` (`pedidos/reglas.ts`)                      | La reserva del chat dura 3 h; una `activa` vencida por hora cuenta como vencida aunque la tarea no haya corrido.                                                        | El uso reservado de un pedido por chat vence con su reserva y se lee igual: reservado con `vence_en` pasado = liberado.                                                                                                                            |
| `autorizar` y la matriz `PERMISOS` (`acceso/permisos.ts`)                          | Rol × tienda × acción, en código (no en la base).                                                                                                                       | Acción nueva `cupones.gestionar` (sección 5). Usar un cupón no pide permiso nuevo: basta `ventas.vender` en caja o `pedidos.crear` en chat.                                                                                                        |

**Lo que el cupón debe respetar** (reglas de oro y de `pos.md`):

- El descuento queda **en la línea** (`descuento`, motivo `cupon` y `cupon_id`), porque el comprobante, el IGV y el margen van por línea. La suma de las líneas es el total.
- En **caja y chat** todo total de línea es múltiplo de S/ 0.10 y el redondeo siempre favorece a la tienda (el descuento nunca pasa lo pedido). En la **web** se cobra el céntimo exacto (`tienda.md`, punto 17).
- La línea guarda el **costo unitario** del momento, como cualquier venta.
- Venta bajo costo solo con aprobación de `admin` (sección 4.9).

**Hallazgos al leer el código** (no son reglas nuevas; se resuelven en su entrega):

- `CANALES_VENTA` en la base es `tienda | whatsapp | instagram | telefono`: **todavía no admite `web`**, aunque `tienda.md` sección 12 dice que sí. Lo agrega la migración del pedido web (W5, Ola 4), no la 0035. El canal «chat» del cupón equivale a los tres canales de mensaje (`CANALES_MENSAJE`).
- «Liquidación» **no es una marca del producto**: hoy es solo el motivo de un descuento manual en la caja o el chat. La web nunca tiene descuento manual, Decidido (P1): una **casilla nueva «En liquidación» en el producto**; en caja y chat el motivo manual `liquidacion` también excluye la línea.
- La categoría es un **árbol** (`categoria.padre_id`): un cupón de «Ropa» vale para «Ropa > Camisetas» (decidido, P5).

## 3. Datos de los casos

Catálogo ficticio para todos los casos (precios con IGV de la lista base; costo promedio sin IGV en el almacén de salida):

| Clave | Producto          | Precio | Categoría         | Marca    |  Costo |
| ----- | ----------------- | -----: | ----------------- | -------- | -----: |
| Z     | Zapatilla running | 299.90 | Calzado > Running | Andina   | 150.00 |
| C     | Camiseta          |  59.90 | Ropa > Camisetas  | Pacífico |  25.00 |
| B     | Buzo              | 200.20 | Ropa              | Andina   |  90.00 |
| M     | Medias (par)      |  12.90 | Accesorios        | Andina   |   4.00 |
| P     | Pelota            |  50.00 | Accesorios        | Pacífico |  20.00 |
| G     | Gorra             |  49.90 | Accesorios        | Andina   |  18.00 |
| L     | Short             |  79.90 | Ropa              | Pacífico |  60.00 |

L está **en liquidación** (casilla del producto, P1). Todas las líneas son gravadas (`10`). «Caja» = POS; «chat» = pedido por WhatsApp, Instagram o teléfono; «web» = `POST /v1/pedidos`. Fechas y horas en hora de Lima.

Cupones de los casos (todos activos, sin límites salvo los indicados):

| Código       | Tipo y valor | Alcance              | Canales         | Límites                      |
| ------------ | ------------ | -------------------- | --------------- | ---------------------------- |
| VERANO10     | 10 %         | pedido               | web, caja, chat | —                            |
| VERANO5      | 5 %          | pedido               | web, caja, chat | —                            |
| BIENVENIDA20 | S/ 20.00     | pedido               | web, caja, chat | —                            |
| ENVIOGRATIS  | envío gratis | pedido               | web, chat       | —                            |
| ROPA20       | 20 %         | categoría Ropa       | web, caja, chat | —                            |
| ANDINA10     | 10 %         | marca Andina         | web, caja, chat | —                            |
| MIN150       | 10 %         | pedido               | web, caja, chat | compra mínima S/ 150.00      |
| ACC150       | 10 %         | categoría Accesorios | web, caja, chat | compra mínima S/ 150.00      |
| TOPE50       | 10 %         | pedido               | web, caja, chat | tope S/ 50.00                |
| ENERO        | 10 %         | pedido               | web, caja, chat | del 2027-01-01 al 2027-01-31 |
| CIEN         | 10 %         | pedido               | web, caja, chat | 100 usos totales             |
| UNOXDNI      | 10 %         | pedido               | web, caja, chat | 1 uso por documento          |
| DOSXDNI      | 10 %         | pedido               | web, caja, chat | 2 usos por documento         |
| SOLOWEB      | 10 %         | pedido               | web             | —                            |
| OFERTA60     | 60 %         | categoría Ropa       | web, caja, chat | —                            |

## 4. Casos de prueba (subtarea 2)

Cada caso es una prueba de `core` (función pura) salvo los marcados **(integración)**, que necesitan la base (candados y transacciones). «Rechazado» = la función lanza `ErrorDeNegocio` con el código y el mensaje indicados; en la web, la API responde `422 cupon_invalido` con ese mensaje. Los casos que dependían de una pregunta llevan su número (sección 7); Andrés aprobó todas las propuestas el 2026-12-09.

### 4.1 Porcentaje y redondeo por canal

| #     | Entrada                          | Resultado esperado                                                                                                                                                                                               |
| ----- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CU-01 | Web, 3 M (bruto 38.70), VERANO10 | Descuento **3.87**, total **34.83**; base 29.52, IGV 5.31.                                                                                                                                                       |
| CU-02 | Caja, lo mismo                   | 38.70 − 3.87 = 34.83 sube a **34.90**; descuento real **3.80**; base 29.58, IGV 5.32 (el ejemplo de `pos.md`).                                                                                                   |
| CU-03 | Chat, lo mismo                   | Igual que la caja: total **34.90**, descuento 3.80.                                                                                                                                                              |
| CU-04 | Web, 1 C (59.90), VERANO5        | 5 % = 2.995. **P2:** se redondea a favor de la tienda: descuento **2.99**, total **56.91**.                                                                                                                      |
| CU-05 | Caja, 1 C, VERANO5               | 59.90 − 2.995 = 56.905 sube a **57.00**; descuento **2.90**.                                                                                                                                                     |
| CU-06 | Web, Z + C, VERANO10             | Z: descuento 29.99, total 269.91. C: descuento 5.99, total 53.91. Total **323.82**.                                                                                                                              |
| CU-07 | Caja, Z + C, VERANO10            | **P3 (por línea, como el descuento manual):** Z 269.91 → **270.00**; C 53.91 → **54.00**; total **324.00**, descuento 35.80. (Si fuera sobre el total: 323.82 → 323.90, repartido con `repartirDescuentoTotal`.) |

### 4.2 Monto fijo

| #     | Entrada                                       | Resultado esperado                                                                                                                                                                                                                                                                                      |
| ----- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CU-08 | Web, Z + C + M (bruto 372.70), BIENVENIDA20   | Reparto proporcional al bruto, truncado al céntimo: 16.09, 3.21 y 0.69 (suman 19.99); el céntimo que falta va a la línea mayor (Z). **Descuentos 16.10, 3.21 y 0.69** (suman 20.00); totales **283.80, 56.69 y 12.21**; total **352.70**. Base e IGV: 240.51 / 43.29; 48.04 / 8.65; 10.35 / 1.86. (P4.) |
| CU-09 | Caja o chat, lo mismo                         | `repartirDescuentoTotal` con total 352.70 (en décimos: 2838, 566 y 122, más el décimo que falta a C por mayor resto). Totales **283.80, 56.70 y 12.20**; descuentos **16.10, 3.20 y 0.70** (suman 20.00).                                                                                               |
| CU-10 | Cualquier canal, BIENVENIDA20 con 1 M (12.90) | **P6** (el monto fijo pasa lo que entra en el alcance): rechazado, «Tu compra debe superar S/ 20.00 para usar este cupón».                                                                                                                                                                              |

### 4.3 Envío gratis

| #     | Entrada                                                                  | Resultado esperado                                                                                                                                  |
| ----- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| CU-11 | Chat, despacho, 1 C + envío 15.00, ENVIOGRATIS                           | Producto sin cambio (59.90). Línea de envío: bruto **15.00**, descuento **15.00**, total **0.00**, base 0.00, IGV 0.00. Total del pedido **59.90**. |
| CU-12 | Web, despacho a una zona de S/ 10.00, 1 C, ENVIOGRATIS                   | Línea de envío bruto 10.00, descuento 10.00, total 0.00. Total **59.90**.                                                                           |
| CU-13 | Caja, ENVIOGRATIS                                                        | Rechazado `CUPON_CANAL`: «Este cupón no vale en la tienda» (el cupón no está marcado para caja; una venta de caja no tiene envío).                  |
| CU-14 | Chat o web, recojo en tienda, ENVIOGRATIS                                | **P7:** rechazado `CUPON_SIN_ENVIO`, «Este cupón es de envío gratis y tu pedido no tiene envío».                                                    |
| CU-15 | Web, Lima con envío gratis desde 199 y productos por 299.90, ENVIOGRATIS | **P7:** el envío ya es gratis; el cupón no se aplica y **no gasta uso**, «Tu envío ya es gratis».                                                   |

### 4.4 Alcance y liquidación

| #     | Entrada                                         | Resultado esperado                                                                                                  |
| ----- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| CU-16 | Web, C + M, ROPA20                              | C: descuento **11.98**, total 47.92. M sin descuento (12.90). Total **60.82**.                                      |
| CU-17 | Caja, C + M, ROPA20                             | C: 47.92 → **48.00**, descuento 11.90. M 12.90. Total **60.90**.                                                    |
| CU-18 | Web, B + C, ROPA20 (C es de «Ropa > Camisetas») | **P5:** la categoría incluye sus subcategorías: B descuento 40.04 (total 160.16) y C descuento 11.98 (total 47.92). |
| CU-19 | Web, Z + C, ANDINA10                            | Z: descuento 29.99, total 269.91. C (Pacífico) sin descuento. Total **329.81**.                                     |
| CU-20 | Caja, Z + C, ANDINA10                           | Z: **270.00**. C 59.90. Total **329.90**.                                                                           |
| CU-21 | Cualquier canal, solo C, ANDINA10               | Rechazado `CUPON_SIN_ALCANCE`: «Ningún producto de tu compra participa de este cupón».                              |
| CU-22 | Web, C + L, VERANO10                            | L (liquidación) sin descuento. C: descuento 5.99, total 53.91. Total **133.81**.                                    |
| CU-23 | Cualquier canal, solo L, VERANO10               | Rechazado `CUPON_SIN_ALCANCE` (la única línea está en liquidación).                                                 |

### 4.5 Compra mínima (sobre el bruto de lo que entra en el alcance)

Los precios son múltiplos de S/ 0.10, así que una compra real nunca queda a un céntimo del mínimo; el céntimo se prueba en la función pura.

| #     | Entrada                                                     | Resultado esperado                                                                |
| ----- | ----------------------------------------------------------- | --------------------------------------------------------------------------------- |
| CU-24 | 3 P (150.00), MIN150                                        | Aplica: descuento **15.00**, total **135.00** (web, caja y chat).                 |
| CU-25 | 2 P + G (149.90), MIN150                                    | Rechazado `CUPON_MINIMO`: «Tu compra no llega al mínimo de S/ 150.00».            |
| CU-26 | Función pura: alcance 149.99, mínimo 150.00                 | Rechazado `CUPON_MINIMO`. Con 150.00 aplica.                                      |
| CU-27 | 2 P + C (159.90), ACC150                                    | Rechazado `CUPON_MINIMO`: en Accesorios solo hay 100.00.                          |
| CU-28 | 2 P + L (179.90), MIN150                                    | Rechazado `CUPON_MINIMO`: L en liquidación no entra en el alcance; quedan 100.00. |
| CU-29 | El mínimo se mide **antes** del cupón: 3 P (150.00), MIN150 | Aplica aunque el total con descuento (135.00) quede bajo 150.00.                  |

### 4.6 Tope de descuento

| #     | Entrada                       | Resultado esperado                                                                                                                                                     |
| ----- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CU-30 | 10 P (500.00), TOPE50         | 10 % = 50.00 = tope: descuento **50.00**, total **450.00** (web, caja y chat).                                                                                         |
| CU-31 | Web, Z + B (500.10), TOPE50   | 10 % = 50.01, **un céntimo sobre el tope**: el descuento es **50.00**, repartido como un monto fijo: Z 29.99 y B 20.01; totales **269.91 y 180.19**; total **450.10**. |
| CU-32 | Caja o chat, Z + B, TOPE50    | Descuento 50.00 con `repartirDescuentoTotal` (total 450.10): Z **269.90** (descuento 30.00) y B **180.20** (descuento 20.00).                                          |
| CU-33 | Web, Z + 4 P (499.90), TOPE50 | 10 % = 49.99, bajo el tope: Z descuento 29.99, P descuento 20.00; total **449.91**.                                                                                    |

### 4.7 Vigencia y estado

| #     | Entrada                                                                                                                   | Resultado esperado                                                                                                              |
| ----- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| CU-34 | ENERO el 2026-12-31 23:59                                                                                                 | Rechazado `CUPON_NO_VIGENTE`: «Este cupón todavía no está vigente».                                                             |
| CU-35 | ENERO el 2027-01-01 00:00                                                                                                 | Aplica.                                                                                                                         |
| CU-36 | ENERO el 2027-01-31 23:59                                                                                                 | Aplica (el último día cuenta entero).                                                                                           |
| CU-37 | ENERO el 2027-02-01 00:00                                                                                                 | Rechazado `CUPON_VENCIDO`: «Este cupón ya venció».                                                                              |
| CU-38 | Web: carrito el 31 de enero a las 23:58 (`/v1/disponibilidad` lo acepta) y `POST /v1/pedidos` el 1 de febrero a las 00:01 | `422 cupon_invalido`, «Este cupón ya venció» (`tienda.md` 9.4).                                                                 |
| CU-39 | Chat: enviado a pago el 31 de enero a las 22:00 con ENERO (uso reservado) y pago confirmado el 1 de febrero a las 00:30   | **P13:** vale lo reservado (como el precio del pedido); se consume el uso.                                                      |
| CU-40 | «verano10» en minúsculas                                                                                                  | Igual que VERANO10.                                                                                                             |
| CU-41 | Código que no existe, o VERANO10 desactivado                                                                              | Rechazado `CUPON_INVALIDO`: «Este cupón no es válido» (el mismo mensaje en los dos casos, para no revelar qué códigos existen). |

### 4.8 Usos, documento, canales y uno por pedido

| #     | Entrada                                                                                            | Resultado esperado                                                                                                                               |
| ----- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| CU-42 | CIEN con 99 usos consumidos                                                                        | Aplica (es el uso 100).                                                                                                                          |
| CU-43 | CIEN con 100 consumidos                                                                            | Rechazado `CUPON_AGOTADO`: «Este cupón ya se agotó».                                                                                             |
| CU-44 | CIEN con 99 consumidos y 1 reservado vigente                                                       | Rechazado `CUPON_AGOTADO`. Si esa reserva ya venció (o se liberó), aplica.                                                                       |
| CU-45 | UNOXDNI: el DNI 40123456 lo usó en la **caja**; el mismo DNI lo usa en la **web**                  | Rechazado `CUPON_YA_USADO`: «Ya usaste este cupón» (usos juntos para todos los canales). Con el DNI 40123457, aplica.                            |
| CU-46 | UNOXDNI: DNI 40123456 con un pedido por chat esperando pago (uso reservado) intenta otro en la web | Rechazado `CUPON_YA_USADO`. Si el pedido por chat vence o se cancela, el uso se libera y aplica.                                                 |
| CU-47 | DOSXDNI: segundo uso del mismo DNI / tercero                                                       | Aplica / rechazado `CUPON_YA_USADO`.                                                                                                             |
| CU-48 | UNOXDNI: el documento es tipo + número (DNI 40123456 y CE 40123456 son personas distintas)         | Aplica a los dos.                                                                                                                                |
| CU-49 | Caja, boleta a «VARIOS» (sin documento), UNOXDNI                                                   | **P8:** rechazado `CUPON_SIN_DOCUMENTO`, «Este cupón necesita el DNI de la clienta». Con VERANO10 (sin límite por documento), aplica a «VARIOS». |
| CU-50 | **(integración)** Dos pedidos web simultáneos con el último uso de CIEN                            | Uno se crea con el cupón; el otro recibe `422 cupon_invalido` «Este cupón ya se agotó». Nunca quedan 101 usos.                                   |
| CU-51 | **(integración)** Dos ventas de caja simultáneas del mismo DNI con UNOXDNI                         | Una se cobra; la otra se rechaza con `CUPON_YA_USADO`.                                                                                           |
| CU-52 | SOLOWEB en caja / en chat                                                                          | Rechazado `CUPON_CANAL`: «Este cupón no vale en la tienda» / «Este cupón no vale en pedidos por chat».                                           |
| CU-53 | Un cupón «caja y chat» en la web                                                                   | `422 cupon_invalido`: «Este cupón no vale en la tienda web».                                                                                     |
| CU-54 | Un cupón «chat» en un pedido por WhatsApp, por Instagram y por teléfono                            | Aplica en los tres.                                                                                                                              |
| CU-55 | Segundo cupón en el mismo pedido (VERANO10 y BIENVENIDA20, o ENVIOGRATIS y VERANO10)               | Rechazado `CUPON_UNO_POR_PEDIDO`: «Solo se puede usar un cupón por compra».                                                                      |
| CU-56 | Caja: línea de C con VERANO10 y además un descuento manual de 5 %                                  | **P9:** rechazado, «Esta línea ya tiene el descuento del cupón».                                                                                 |

### 4.9 Bajo costo

| #     | Entrada                                                                             | Resultado esperado                                                                                                                                                                     |
| ----- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CU-57 | Un `admin` guarda OFERTA60                                                          | C: 59.90 − 35.94 = 23.96; valor unitario 20.305085 < 25.00 → **aviso** «Deja productos bajo costo». Al guardar, el cupón queda **activo** con `aprobado_bajo_costo_por` = ese `admin`. |
| CU-58 | Un `gerente` guarda OFERTA60                                                        | Mismo aviso; queda **pendiente de aprobación**: no aplica (`CUPON_INVALIDO`) hasta que un `admin` lo apruebe en «Por aprobar». Si el `admin` lo rechaza, queda desactivado.            |
| CU-59 | Un `gerente` guarda VERANO10 (C: 53.91 → valor 45.69 > 25.00, sin choque)           | Queda activo de inmediato.                                                                                                                                                             |
| CU-60 | VERANO10 sin aprobación de bajo costo; el costo de C sube luego a 46.00. Web, C + Z | C: valor 53.91 ÷ 1.18 = 45.686441 < 46.00 → **el cupón no aplica a C** («Este producto no participa de la promoción»); C 59.90. Z sí: 269.91. Total **329.81**.                        |
| CU-61 | Lo mismo en caja                                                                    | C: 54.00 ÷ 1.18 = 45.762712 < 46.00 → no aplica a C. Z **270.00**. Total **329.90**.                                                                                                   |
| CU-62 | VERANO10 con el costo de C en 45.00                                                 | Web: 45.686441 > 45.00 → aplica. (Igual al costo no es bajo costo, `esBajoCosto`.)                                                                                                     |
| CU-63 | OFERTA60 aprobado por `admin`; web, 1 C                                             | Aplica aunque quede bajo costo: descuento **35.94**, total **23.96**.                                                                                                                  |
| CU-64 | VERANO10, la **única** línea del alcance cae bajo costo                             | **P10:** rechazado `CUPON_SIN_ALCANCE` con «Este producto no participa de la promoción».                                                                                               |
| CU-65 | MIN150, 3 P (150.00) donde una P cae bajo costo                                     | **P10:** la línea excluida no cuenta para el mínimo; quedan 100.00 → rechazado `CUPON_MINIMO`.                                                                                         |

### 4.10 Lo que queda guardado

| #     | Entrada                                                                | Resultado esperado                                                                                                                                                                                   |
| ----- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CU-66 | Venta de caja de CU-17                                                 | La línea C guarda descuento 11.90, motivo `cupon`, `cupon_id` de ROPA20 y su costo unitario. No pide aprobación de tope aunque 19.87 % pase el 15 % de la encargada.                                 |
| CU-67 | **(integración)** Caja con UNOXDNI                                     | En la misma transacción del cobro: la venta, sus líneas y un `cupon_uso` `consumido` con el documento, el canal `tienda` y el descuento total. Si el cobro falla, no queda uso.                      |
| CU-68 | **(integración)** Chat con UNOXDNI                                     | Al enviar a pago: uso `reservado` con el vencimiento de la reserva (3 h). Al confirmar el pago: `consumido`. Si vence o se cancela: `liberado`. Reabrir un pedido vencido vuelve a validar el cupón. |
| CU-69 | **(integración)** Alta, cambio, desactivación y aprobación de un cupón | Cada una queda en la auditoría con quién y cuándo.                                                                                                                                                   |

## 5. Permiso (`acceso.md` y `permisos.ts`, subtarea 4; **revisión manual**)

| Acción                                                     | admin | operaciones | encargada | vendedora | ventas_online | gerente | contador | compras |
| ---------------------------------------------------------- | :---: | :---------: | :-------: | :-------: | :-----------: | :-----: | :------: | :-----: |
| `cupones.gestionar` (crear, editar, desactivar y ver usos) |   ✔   |      —      |     —     |     —     |       —       |    ✔    |    —     |    —    |

- Ya aprobado en `tienda.md` 11b (punto 12). Se agrega a la matriz de `acceso.md` y a `permisos.ts`, con su prueba en `permisos.test.ts` (cada rol sí o no).
- **Usar** un cupón no es una acción nueva: en caja, `ventas.vender`; en chat, `pedidos.crear`; en la web, el token de la tienda.
- **Aprobar** el cupón bajo costo de un `gerente` usa la acción existente `ventas.aprobar_bajo_costo` (solo `admin`).
- Cuando exista `comercial` o alguien de marketing, se le pasa `cupones.gestionar` en el mismo archivo.

## 6. Migración 0035 (borrador aprobado; la versión final suma P21 a P23, sección 7)

Dinero en `numeric(14,2)`; claves UUID; fechas `timestamptz`. Se detalla en la subtarea 4 y puede cambiar con las respuestas de la sección 7.

**`cupon`**

- `id`; `codigo` `text` (se guarda en mayúsculas; `CHECK codigo = upper(codigo)` y formato `^[A-Z0-9-]{3,30}$`; índice único sobre `codigo`); `descripcion` `text` (uso interno).
- `tipo` `text` (`porcentaje` | `monto_fijo` | `envio_gratis`); `valor` `numeric(14,2)`: porcentaje `> 0 y < 100`; monto fijo `> 0`; envío gratis nulo.
- `alcance` `text` (`pedido` | `categoria` | `marca`), `categoria_id`, `marca_id`: `CHECK` de que solo esté lleno el que corresponde.
- `canal_web`, `canal_tienda`, `canal_chat` `boolean`; `CHECK` de que al menos uno sea verdadero.
- `vigente_desde`, `vigente_hasta` `timestamptz` (opcionales; `vigente_hasta` exclusivo: «hasta el 31 de enero» se guarda como 2027-02-01 00:00 en Lima); `CHECK desde < hasta`.
- `usos_maximos`, `usos_por_documento` `integer` (opcionales, `> 0`).
- `compra_minima`, `tope_descuento` `numeric(14,2)` (opcionales, `> 0`; el tope solo con `porcentaje`).
- `estado` `text` (`activo` | `por_aprobar` | `desactivado`). Cambia el `activo` boolean de `tienda.md` sección 12: hace falta distinguir el cupón que espera al `admin` del que se apagó.
- `aprobado_bajo_costo_por` (usuario) y `aprobado_bajo_costo_en`.
- `created_at`, `updated_at`, `created_by`. Sin borrado: se desactiva. Auditoría en alta, cambio, desactivación y aprobación.

**`cupon_uso`**

- `id`, `cupon_id`; `canal` (`web` | `tienda` | `chat`).
- `tipo_documento` y `numero_documento` (nulos si el cupón no limita por documento y la venta es a «VARIOS», P8, o si se borraron a pedido de la persona, `clientes.md` 14.8, C22; el descuento y el uso se conservan); `cliente_id` opcional.
- `venta_id` y `pedido_mensaje_id` (opcionales). El `pedido_web_id` lo agrega la migración del pedido web (W5).
- `estado` (`reservado` | `consumido` | `liberado`), `vence_en` (obligatorio si está reservado), `consumido_en`, `liberado_en`.
- `descuento_total` `numeric(14,2)`: lo que costó ese uso (para el reporte del cupón).
- `created_at`. Índices por `cupon_id, estado` y por `cupon_id, tipo_documento, numero_documento`.
- Los límites (usos totales y por documento) **no** se pueden expresar como `UNIQUE` (el límite por documento puede ser 2): se cuentan en la transacción con un candado sobre la fila del cupón (`SELECT … FOR UPDATE`), igual que el último SKU (ADR 0010).

**Cambios a tablas existentes**

- `producto`: `en_liquidacion` `boolean` `NOT NULL DEFAULT false` (P1). Se marca en el alta, el Excel y la lista del catálogo (`catalogo.gestionar`), con auditoría. Viaja a la tienda en el evento `producto` (campo nuevo en `packages/contratos`, copiado a `Aspire-Shop`; el `esquema` sigue en `1` mientras la tienda no esté publicada, `tienda.md` 4.1b).
- `venta_linea` y `pedido_mensaje_linea`: `cupon_id` (opcional); el `CHECK` de motivos admite `cupon`; `CHECK (cupon_id IS NOT NULL) = (descuento_motivo = 'cupon')`.
- `aprobacion`: tipo nuevo `cupon_bajo_costo` y `cupon_id`, para que el cupón del `gerente` aparezca en «Por aprobar». Hay que ajustar los `CHECK` que hoy atan las aprobaciones remotas a una línea de venta o de pedido.

## 7. Decisiones de Andrés (2026-12-09; reglas de dinero que la sección 9 no decidía)

Andrés aprobó **todas las propuestas** el 2026-12-09; en P1, la **opción (a)**. Se dejan la pregunta y el ejemplo para entender cada decisión.

- **P1. ¿Qué es «en liquidación» para un cupón?** Hoy la liquidación es solo el motivo de un descuento manual de la caja o el chat; el producto no tiene esa marca y la web nunca tiene descuento manual. Ejemplo: el short L se vende a S/ 79.90 y quieres que VERANO10 no lo toque. Opciones: (a) una casilla nueva «En liquidación» en el producto, que el ERP también publica a la tienda; (b) que el cupón no aplique a productos con «Oferta» (`precio_anterior`); (c) solo las líneas con descuento manual de motivo `liquidacion` (no sirve en la web). **Decidido: (a)**, y en caja y chat el motivo manual `liquidacion` también excluye la línea.
- **P2. Porcentaje en la web cuando no da céntimos exactos.** VERANO5 sobre una camiseta de S/ 59.90 da 2.995. ¿Descuento 2.99 (total 56.91, a favor de la tienda) o 3.00 (total 56.90)? **Decidido: 2.99**, la misma dirección que el redondeo del POS.
- **P3. Porcentaje en caja y chat: ¿por línea o sobre el total?** VERANO10 con Z (299.90) y C (59.90): por línea, cada una sube a S/ 0.10 y la clienta paga **324.00**; sobre el total, 323.82 sube a **323.90** y se reparte. En la web paga 323.82. **Decidido: por línea**, igual que el descuento manual de hoy (misma función, `calcularLineaVenta`); la diferencia es de hasta S/ 0.09 por línea.
- **P4. Reparto del monto fijo en la web.** «El último céntimo va a la línea mayor»: ¿se trunca la parte de cada línea al céntimo y **todos** los céntimos que faltan van a la línea de mayor bruto (CU-08), o se reparten por mayor resto como en la caja? Con dos o tres líneas casi siempre falta un solo céntimo y da lo mismo. **Decidido: truncar y todo a la línea mayor**, como dice la sección 9.2.
- **P5. ¿Un cupón de categoría incluye sus subcategorías?** ROPA20 sobre una camiseta de «Ropa > Camisetas». **Decidido: sí** (si no, habría que crear un cupón por cada subcategoría).
- **P6. Monto fijo mayor que lo que entra en el alcance.** BIENVENIDA20 sobre unas medias de S/ 12.90. ¿Se rechaza, se descuentan solo S/ 12.80 (la línea no puede quedar en cero) o se regala el producto? **Decidido: rechazar** con «Tu compra debe superar S/ 20.00» y sugerir una compra mínima al crear cupones de monto fijo. Y: ¿el tope solo tiene sentido en los de porcentaje? **Decidido: sí**, el formulario no lo pide para monto fijo ni envío gratis.
- **P7. Envío gratis sin envío que descontar.** En un recojo en tienda no hay envío; en Lima con compra de S/ 299.90 el envío ya es gratis por monto (punto 22). **Decidido:** en el recojo se rechaza («tu pedido no tiene envío»); si el envío ya es gratis, el cupón no se aplica y **no gasta uso**. El cupón de envío gratis no se ofrece en caja.
- **P8. Cupón con límite por documento en una boleta a «VARIOS».** En la caja, una clienta sin DNI quiere usar UNOXDNI. **Decidido:** un cupón con límite por documento exige el documento (no hay otra forma de contarlo); uno sin ese límite vale con «VARIOS».
- **P9. ¿Cupón y descuento manual en la misma línea?** En caja, la vendedora aplica VERANO10 y además quiere dar 5 % por cliente frecuente. **Decidido: no se juntan en la misma línea** (así el tope por rol y el reporte del cupón quedan limpios); en otras líneas de la misma venta sí puede haber descuento manual.
- **P10. Línea que no participa por bajo costo.** ¿Cuenta para la compra mínima? Ejemplo: MIN150 con 3 pelotas (150.00) y una cae bajo costo. **Decidido: no cuenta** (quedan 100.00 y se rechaza), porque el mínimo se mide sobre lo que recibe el descuento. Si ninguna línea participa, el cupón se rechaza.
- **P11. Bajo costo al guardar el cupón: ¿con qué costo y cómo se mide el monto fijo?** El costo promedio cambia por almacén (central S/ 25.00, tienda 1 S/ 27.00). **Decidido:** se compara con el **mayor** costo promedio entre los almacenes con stock, a precio de lista base (lo más prudente). Para el monto fijo no se conoce el pedido: **decidido**, se mide como si todo el monto cayera en **una unidad** de cada producto del alcance (BIENVENIDA20 sobre una media de S/ 12.90 ya choca; ver P6).
- **P12. Editar un cupón aprobado.** Si el `gerente` cambia el valor, el tipo o el alcance de un cupón que el `admin` aprobó bajo costo, **decidido:** la aprobación se pierde y se vuelve a revisar (como la aprobación de una línea en `pos.md`). Cambiar fechas, usos o canales no la toca.
- **P13. Uso reservado y vencimiento.** Un pedido por chat se envía a pago el 31 de enero con ENERO y se paga el 1 de febrero. **Decidido:** vale lo reservado (igual que el precio del pedido); se consume. En la web no pasa, porque el cupón se valida al crear el pedido, que es el momento del pago.
- **P14. Devolución y anulación.** Una clienta usó UNOXDNI y devuelve todo con nota de crédito. **Decidido:** el uso **no vuelve** en una devolución (la nota de crédito ya devuelve el monto pagado, con su descuento); sí vuelve si la venta se anula el mismo día (comunicación de baja), porque la compra no existió. Una devolución parcial que deja la compra bajo el mínimo no cambia nada: la nota es por lo que se pagó por esa línea (`pos.md` sección 9).

### Decisiones del 2026-12-11 (casos que la sección 4 no cubría; **aprobadas por Andrés el 2026-12-11**)

Aparecieron al programar las reglas (subtarea 3) y la migración (subtarea 4). Tienen su prueba en `cupones.test.ts` o en la migración 0035.

- **P15. Bajo costo con monto fijo o tope.** Si una línea queda bajo costo y sale del cupón, el monto (o el tope) se **vuelve a repartir** entre las líneas que quedan, y se vuelven a mirar el bajo costo y la compra mínima.
- **P16. Envío gratis y liquidación.** El alcance sin liquidación y la compra mínima también valen para el envío gratis: un pedido **solo** con productos en liquidación no usa ENVIOGRATIS (`CUPON_SIN_ALCANCE`).
- **P17. Línea con descuento manual al poner el cupón.** Si una línea del alcance ya tiene un descuento manual (que no sea de liquidación), el cupón se rechaza con «Quita el descuento manual de la línea para usar el cupón» (P9 en el otro orden).
- **P18. Tope.** Se compara con el porcentaje **exacto** sobre el bruto del alcance (50.01 en CU-31), igual en los tres canales.
- **P19. Monto fijo mayor que la compra (P6).** Usa el código `CUPON_MINIMO` con el mensaje de CU-10; una línea que quedaría en S/ 0.00 por el reparto también se rechaza así.
- **P20. Bajo costo al guardar un porcentaje.** Se mide como en la web: descuento truncado al céntimo (lo que muestran CU-57 y CU-59).
- **P21. Cupón del `gerente` por aprobar.** Espera al `admin` con `cupon.estado = 'por_aprobar'` (aprobar o rechazar con `ventas.aprobar_bajo_costo`), **sin** fila en `aprobacion`: esa tabla ata sus aprobaciones remotas a una línea y a un vencimiento de 10 minutos. Cambia el borrador de la sección 6.
- **P22. Envío gratis en el pedido por chat.** `pedido_mensaje` lleva `cupon_id` y `descuento_envio` (= el costo de envío), porque el envío del chat no tiene línea propia en el pedido.
- **P23. Línea de envío en S/ 0.00.** `venta_linea` admite una línea **de servicio** con precio y total S/ 0.00 solo con motivo `cupon` (CU-11).
- **P24. Envío gratis por cupón en el comprobante (decisión de Andrés, 2026-12-11: «Sin línea de envío»).** La **venta** guarda la línea de envío con su bruto, un descuento igual y total S/ 0.00, motivo `cupon` (P23, CU-11); el **comprobante no lleva línea de envío**. Así no choca con `comprobante_linea.total > 0` y no pide migración. Cambia lo aprobado en `tienda.md` 9.2 y 10.2 («la línea se emite con descuento total»), corregido allí con la fecha.

  Ejemplo: pedido por chat de una camiseta de S/ 59.90 con envío de S/ 11.80 y ENVIOGRATIS. La clienta paga S/ 59.90. La venta tiene dos líneas (camiseta 59.90; envío bruto 11.80, descuento 11.80, total 0.00) y `descuento_total` 11.80. La boleta tiene una sola: camiseta, base S/ 50.76, IGV S/ 9.14, total S/ 59.90.

  Agregado al implementar (2026-12-13, deuda técnica 6.5; **pendiente de confirmar por Andrés**): ese envío regalado **no se devuelve**. Si la clienta del ejemplo cancela el pedido pagado, la nota de crédito y la devolución son por S/ 59.90, sin línea de envío; si devuelve la camiseta en tienda por falla, la caja no ofrece el envío («Esta venta no tiene un envío por devolver») y devolver la camiseta es una devolución total (motivo 06). Antes, las dos operaciones fallaban con un error de la base (`devolucion_linea.total > 0`).

**Para el contador (paso L2, no bloquea la 2.1):** con P24 el envío regalado no aparece en el comprobante. Confirmar si debe declararse como **operación gratuita** (con su código de afectación y el valor referencial de S/ 11.80 del ejemplo) o si basta con que no aparezca. Si pide la línea, es una migración aparte, en la fila. **2026-12-30:** el contador la pide; aceptó declararla como servicio gratuito (CONT-2, `reunion-contador.md`). Andrés aprobó los casos de `facturacion.md` §14 el mismo día; P24 sigue vigente en el código hasta su entrega FG-B.

## 8. Revisión

- 2026-12-09: borrador de casos, permiso y tablas (entrega 2.1, subtareas 1 y 2).
- 2026-12-09: **Andrés aprueba** los casos de la sección 4 y todas las propuestas de la sección 7; en P1, la opción (a): casilla «En liquidación» en el producto (sección 6).
- 2026-12-11: **Andrés aprueba** las decisiones P15 a P23 (sección 7): seis casos de dinero que la sección 4 no cubría y tres cambios al borrador de la 0035.
- 2026-12-11: **Andrés decide** P24 (sección 7): con envío gratis por cupón, el comprobante va sin línea de envío. Corrige `tienda.md` 9.2 y 10.2.
