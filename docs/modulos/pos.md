# Módulo: POS y caja por turno (venta, descuentos, cobro, devoluciones y arqueo)

**Estado:** aprobada por Andrés el 2026-11-15, con los cambios al modelo de la sección 14. Queda pendiente la pregunta 13, para el contador; no cambia las tablas.
**Roadmap:** V1, paso 7. **Tablas:** `docs/modelo-datos.md`, secciones 4 (`caja`, `serie`), 6 (`cliente`), 9 (caja y ventas) y 10 (`comprobante`), con los cambios de la sección 14 de esta spec.

## 1. Objetivo

Vender en la tienda rápido (lector de código de barras, sin mouse) y con datos limpios: cada venta queda ligada a la caja, el turno, la vendedora, el cliente, cada SKU con su precio, descuento, IGV y **costo del momento**, y cada pago con su medio y número de operación. Al cerrar el turno, la encargada cuenta lo que hay por cada medio de pago y la diferencia queda registrada.

## 2. Alcance

**Entra en V1 (este paso)**

- **Caja del equipo:** cada laptop o mini PC de caja queda vinculada a una caja; la tienda activa del POS es la de esa caja.
- **Turno de caja:** apertura con fondo inicial, movimientos de efectivo (retiros y pagos menores), cierre con **arqueo por medio de pago**.
- **Venta:** escaneo o búsqueda, precio por lista y escala (función de `catalogo` ya existente), descuento manual con tope por rol, aprobación con PIN, venta bajo costo con aprobación de `admin`, cliente (con registro rápido) y tipo de comprobante (boleta o factura).
- **Cobro:** uno o varios medios de pago, vuelto en efectivo, número de operación en los demás.
- **Comprobante:** la venta crea su boleta o factura con serie y correlativo **en la misma transacción**, en estado `pendiente`. Enviarla a SUNAT es el paso 8.
- **Devolución** parcial o total, con nota de crédito (también `pendiente`) y reingreso al kardex.
- **Anulación** de una venta del turno abierto (error de digitación), con PIN de la encargada.
- **Tienda activa en el ERP** para quien tiene varios locales, y la verificación del **PIN con bloqueo** (pendientes del paso 3).
- Consultas: ventas del turno, turnos y arqueos, ventas por día.

**No entra**

- Envío a SUNAT, representación impresa con QR y hash, resumen diario y comunicación de baja: paso 8. Hasta entonces el ticket sale marcado **«SIN VALOR TRIBUTARIO»**.
- Venta a crédito, adelantos y pedidos de personalización: Fase 2.
- Comisiones de vendedoras: Fase 2 (la vendedora ya queda en cada venta).
- Venta sin conexión a internet: las dos tiendas tienen internet estable. Si se cae, se vende con talonario de contingencia y se registra después (fuera del sistema en V1).
- Consulta de DNI o RUC en RENIEC/SUNAT: se escribe a mano por ahora.
- Promociones automáticas (2×1, combos): se hacen con descuento manual.
- Lector de tarjetas integrado: el POS de la tarjeta es aparte; se digita el número de operación del voucher.
- Gaveta de dinero conectada a la ticketera.
- **Ticket de cambio o de regalo** (sin precio, para que quien recibió el regalo cambie la talla): queda propuesto para después del piloto.

## 3. Caja del equipo y tienda activa

- **Vincular el equipo:** **solo el `admin`** (punto 7 de la revisión) abre «Vincular este equipo» en la laptop de caja y elige la caja. El servidor guarda un **token aleatorio** (con hash) y el navegador lo recibe en una cookie `HttpOnly` de larga duración. Sin ese token, nadie puede abrir turno ni vender desde ese navegador: así no se vende desde la casa ni desde un celular cualquiera.
- Un equipo se puede **desvincular** desde Maestros → Cajas (por ejemplo, si se pierde la laptop). Queda en auditoría.
- **Tienda activa del POS:** la del local de la caja vinculada. El servidor la saca del token, nunca de lo que mande el formulario.
- **Tienda activa del ERP:** quien tiene más de un local (`admin`, `operaciones` o una encargada de dos tiendas) elige la tienda en un selector arriba; filtra las pantallas por defecto, pero **no es un permiso**: la autorización sigue siendo rol × local del recurso.
- Las pantallas del POS usan el contexto de sesión `pos` (15 minutos de inactividad, `acceso.md` sección 3). Si la sesión expira a la mitad de una venta, el carrito se conserva en la pantalla y se pide volver a ingresar.

## 4. Turno de caja

- **Abrir:** quien tiene `caja.abrir_cerrar` en la tienda (encargada o admin), en un equipo vinculado a esa caja. Se cuenta y declara el **fondo inicial** en efectivo: **S/ 100.00 fijo** por caja (punto 20 de la revisión; se guarda en la caja y el admin lo puede cambiar en Maestros → Cajas). Si lo contado no es S/ 100.00 (el turno anterior dejó otro monto), se registra lo contado con observación obligatoria y la diferencia sale en el reporte de turnos. Una caja no puede tener dos turnos abiertos (índice único parcial).
- **Vender en el turno:** cualquier usuario con `ventas.vender` en esa tienda, en ese equipo. La venta guarda **quién cobró** (`created_by`, el usuario con sesión en la caja) y **quién atendió** (`vendedora_id`). Por defecto atendió quien cobra (lo de hoy); un campo «Atendió» permite elegir a otra vendedora de la tienda cuando una atiende en el piso y otra cobra (punto 1 de la revisión). Solo se eligen usuarios activos con `ventas.vender` en esa tienda.
- **Movimientos de efectivo** (`caja.movimientos`): retiro a bóveda (egreso), pago menor con motivo (egreso), ingreso de sencillo (ingreso). Siempre con motivo; quedan en auditoría.
- **Cerrar:** quien tiene `caja.abrir_cerrar`. No se cierra con una venta a medio cobrar. Ver sección 10.
- Un turno abierto de un día anterior se puede seguir viendo, pero **no admite ventas** hasta cerrarlo (las ventas deben caer en el día correcto para el resumen de boletas del paso 8).

## 5. Venta

### Carrito

- Se escanea el código de barras (EAN de fábrica o interno) o se busca por nombre o código. Escanear de nuevo el mismo SKU **suma a la misma línea**, así la escala por volumen se aplica sola (6 de la misma talla y color, `modelo-datos.md` sección 1).
- La cantidad se puede escribir. Solo enteros mayores que cero.
- Se muestra el stock del SKU en el almacén de la tienda. **No se vende sin stock:** si no alcanza, la línea no se puede cobrar («stock insuficiente: hay 2»). La base lo impide también (`CHECK cantidad >= 0` y candado, ADR 0010).

### Precio (función existente de `core`, `catalogo.md` sección 4)

- Precio de la lista base con su escala; si el cliente tiene lista especial con precio para ese SKU, el menor de los dos. Cambiar el cliente recalcula los precios del carrito.
- Los precios **incluyen IGV**. La vendedora no puede escribir otro precio: lo que cambia el precio es el descuento.
- La línea guarda `precio_lista`, `origen_precio` y `precio_unitario` (sección 9 del modelo).

### Montos de la línea (funciones puras de `core`, con TDD)

- `bruto = cantidad × precio_unitario` (ya con IGV).
- `descuento` en soles, escrito como monto o como porcentaje del bruto.
- **El total con descuento se redondea hacia arriba a múltiplos de S/ 0.10** (punto 3 de la revisión): `total = techo_a_0.10(bruto − descuento)` y el descuento real es `bruto − total`. Así el redondeo siempre favorece a la tienda, el descuento nunca pasa lo que se pidió y no hacen falta monedas de 1 ni 5 céntimos. Vale igual si el descuento se escribe en monto (S/ 3.87 → se aplica S/ 3.80).
- Una línea sin descuento no se redondea: su total es `bruto`, que ya es múltiplo de S/ 0.10 porque los precios lo son (ver «Precios en múltiplos de S/ 0.10» abajo).
- `total` es lo que paga el cliente por esa línea y **no cambia ni un céntimo** al calcular la base y el IGV.
- Gravada (`10`): `base_imponible = total ÷ 1.18` (redondeada a 2) e `igv = total − base` (la misma regla que la compra con IGV, `compras.md` punto 17). Exonerada o inafecta: `igv = 0`.
- `valor_unitario = base ÷ cantidad` con 6 decimales.
- Los totales de la venta son la **suma de sus líneas**.
- Ejemplo: 3 medias a S/ 12.90 con 10 % de descuento → bruto 38.70; 38.70 − 3.87 = 34.83 sube a **total 34.90**, descuento real 3.80; base 29.58, IGV 5.32.
- Ejemplo: una camiseta de S/ 59.90 con 5 % → 59.90 − 2.995 = 56.905 sube a **total 57.00**, descuento real 2.90.

### Precios en múltiplos de S/ 0.10 (cambio al catálogo, aprobado)

- Para que ningún total termine en céntimos sueltos, los precios de las listas (base, escalas y listas por cliente) deben ser múltiplos de S/ 0.10 (S/ 59.90 sí; S/ 59.95 no). Es una validación nueva en `validarEscalas` y en la carga por Excel (`catalogo.md`, sección 4, punto 13), aprobada en el punto 10 de la revisión.
- Con eso, toda venta suma un múltiplo de S/ 0.10 y el efectivo cuadra sin redondeo en el cobro.

### Descuento manual con tope por rol

- `politica_descuento` guarda el tope por rol en porcentaje del bruto de la línea: **vendedora 5 %, encargada 15 %, admin sin tope** (punto 4 de la revisión).
- Hasta el tope, la vendedora lo da con un **motivo** de una lista corta (cliente frecuente, producto con falla, ajuste de precio, liquidación, otro con texto). El motivo `liquidacion` limita el cambio (sección 9).
- **Quien vende tiene el tope de vendedora (5 %), sea cual sea su rol** (punto 6 de la revisión). El tope de la encargada (15 %) es **lo que puede aprobar** en la venta de otra persona, no lo que se da a sí misma. Así ningún descuento grande lo decide una sola persona.
- **Sobre el 5 %:** aparece «Requiere aprobación». Hasta el 15 %, la aprueba una encargada de la tienda **distinta de quien vende**, con su PIN en esa misma pantalla (sin iniciar sesión). Sobre el 15 %, o si la que vende es la única encargada en la tienda, la aprueba el `admin`: con su PIN si está, o **desde su celular en «Por aprobar»**, igual que la venta bajo costo.
- Se registra la `aprobacion` (`descuento_sobre_tope`) y la línea guarda `descuento_autorizado_por`. La aprobación vale solo para esa línea tal como se pidió.
- El tope se mide sobre cada línea, con el descuento real (después del redondeo hacia arriba del total).

### Descuento sobre el total (punto 5 de la revisión)

- Para «te dejo las tres prendas en S/ 200»: se escribe el **total final** de la venta (se sube a múltiplo de S/ 0.10 si hace falta) y el sistema **reparte el descuento entre las líneas** en proporción a su monto, porque el comprobante, el IGV y el margen van por línea.
- El reparto (función pura de `core`, con TDD) deja cada línea en múltiplo de S/ 0.10 y hace que **las líneas sumen exactamente el total pedido**: se reparte en unidades de S/ 0.10 y los décimos que sobran van a las líneas con mayor resto, y si empatan, a la de mayor monto.
- Ejemplo: S/ 90.00 + S/ 70.00 + S/ 59.90 = S/ 219.90 → total S/ 200.00 (descuento S/ 19.90, 9.05 %): en décimos, 818.55, 636.65 y 544.79 se truncan a 818, 636 y 544 (suman 1,998); los dos décimos que faltan van a los mayores restos (0.79 y 0.65), y las líneas quedan en **S/ 81.80, S/ 63.70 y S/ 54.50** (suman S/ 200.00).
- Reemplaza los descuentos por línea que hubiera. Como cada línea queda con el mismo porcentaje (más o menos un décimo), el tope y las aprobaciones se revisan por línea igual que arriba; en la práctica, una sola aprobación por la venta.
- Si una línea queda bajo costo, se bloquea como cualquier otra.

### Venta bajo costo

- Si el valor unitario sin IGV de una línea queda **por debajo del costo promedio** del SKU en el almacén de la tienda, la línea se bloquea con «Requiere aprobación de admin», **sin mostrar el costo** (`acceso.md` sección 4).
- Se compara sin IGV con sin IGV: el costo del kardex no lleva IGV.
- Lo aprueba un `admin` (punto 2 de la revisión), de dos formas:
  - **Desde su celular:** la caja envía la solicitud y muestra «Esperando aprobación de admin». El admin la ve en la pantalla **«Por aprobar»** del ERP (con SKU, cantidad, precio pedido, costo y margen, porque él tiene `costos.ver`) y la aprueba o la rechaza con motivo. La caja se actualiza sola (consulta cada pocos segundos; no se necesita otra tecnología).
  - **Con su PIN en la caja**, si está en la tienda.
- La aprobación vale solo para **esa línea tal como se pidió** (SKU, cantidad y precio final). Si la vendedora cambia la línea, el precio o el cliente, la aprobación se pierde y hay que pedirla de nuevo.
- Una solicitud sin respuesta **vence a los 10 minutos** o cuando se cancela la venta. Queda en `aprobacion` igual (pedida, aprobada, rechazada o vencida).

### Cliente y tipo de comprobante

- Por defecto, **boleta a «VARIOS»**.
- **Boleta desde S/ 700.00 de total:** SUNAT exige identificar al cliente; el POS no deja cobrar sin DNI, carné de extranjería o pasaporte (regla de `core`; prueba en S/ 699.99 y 700.00).
- **Factura:** cliente con RUC válido (11 dígitos y dígito verificador, la función de compras) y dirección.
- **Registro rápido** (`clientes.gestionar`): tipo y número de documento, nombre o razón social; para factura, dirección. Teléfono, correo y consentimiento de marketing son opcionales (Ley 29733: no se piden si el cliente no quiere). La vendedora **busca** por número de documento exacto, no navega la lista de clientes.

### Stock y costo al vender (todo en una transacción)

1. Bloquear las existencias de los SKUs, siempre en el mismo orden (ADR 0010).
2. Validar stock, precios vigentes, topes, aprobaciones y que el turno siga abierto.
3. Tomar el correlativo de la serie de la caja (`UPDATE … RETURNING`).
4. Insertar la venta, sus líneas (con `costo_unitario` = promedio vigente y `costo_total`), sus pagos, el comprobante y sus líneas (copia), y un movimiento `salida_venta` por línea.
5. Si algo falla, no queda nada: ni venta, ni número de comprobante usado, ni stock movido.

## 6. Cobro

- Medios: `efectivo`, `yape`, `plin`, `tarjeta`, `transferencia` y `nota_credito` (saldo de una devolución, sección 9: se escanea o busca la nota y el POS muestra su monto y vencimiento; se usa entera, en una sola venta de igual o mayor total). Se puede pagar con varios (por ejemplo S/ 50 en efectivo y el resto con Yape).
- **Efectivo:** se escribe lo recibido y el POS calcula el vuelto. Botones rápidos de billetes (S/ 20, 50, 100, 200).
- **Los demás:** número de operación obligatorio (para conciliar). En tarjeta, el número del voucher del POS del banco.
- La suma de los pagos debe ser exactamente el total (el vuelto solo sale del efectivo).
- **Sin redondeo en el cobro:** como los precios y los totales con descuento son múltiplos de S/ 0.10 (sección 5), el total de la venta ya se puede pagar con las monedas que circulan. El comprobante y el arqueo usan el mismo monto.
- Al cobrar se imprime el ticket en la ticketera térmica de 80 mm (impresión del navegador, como las etiquetas).
- **Corregir el medio de pago** de una venta del turno abierto (se marcó Yape y pagó en efectivo): la encargada con su PIN, con motivo y en auditoría. No cambia el comprobante: el medio de pago no va en él.

## 7. Aprobaciones con PIN

- El PIN (6 dígitos, `acceso.md` sección 5) se escribe en la pantalla de la caja, sin cerrar la sesión de la vendedora.
- El servidor verifica: rol y local de quien aprueba (`ventas.aprobar` en esa tienda o `ventas.aprobar_bajo_costo`), que no sea quien pide (una encargada que vende no se aprueba a sí misma: punto 6 de la revisión) y el PIN.
- **5 PIN erróneos seguidos bloquean el PIN de esa persona 15 minutos en esa caja**, con auditoría (cambio aprobado por Andrés el 2026-12-13, punto 50; antes el bloqueo valía en todo lado). Ver «Bloqueo del PIN por caja» abajo.
- Cada aprobación queda en `aprobacion` con tipo, quién pidió, quién aprobó, motivo y venta.

### Bloqueo del PIN por caja (cambio aprobado el 2026-12-13, puntos 50 a 54)

Antes, 5 PIN errados bloqueaban el PIN de esa encargada en todo lado: una vendedora podía dejarla sin aprobar en toda la tienda. Ahora:

- **El conteo es por aprobador y por caja** (la caja del equipo vinculado desde donde se pide). 5 errados seguidos en la Caja 1 bloquean el PIN de esa persona **solo en la Caja 1** durante 15 minutos (aunque luego se escriba el correcto). En otra caja sigue aprobando con su PIN, y desde «Por aprobar» (que no usa PIN) también.
- **Un acierto reinicia solo el contador de esa caja.** Los errados de otra caja siguen contando allí.
- **PIN fuera de una caja:** hoy solo «Quitar 2FA» en la ficha de un usuario, donde el `admin` escribe su propio PIN en su sesión del ERP, sin equipo de caja. Su ámbito es **«fuera de caja» de ese aprobador** (caja nula): no hay un ámbito más estrecho (no hay equipo vinculado y quien pide es el mismo aprobador). Los errados ahí no bloquean sus aprobaciones en las cajas, ni al revés. Los pedidos por mensaje no usan PIN (se aprueban desde «Por aprobar»).
- **Aviso al bloquearse:** cada bloqueo deja un aviso en el encabezado del ERP, por ejemplo «5 PIN errados para Rosa en Caja 1, por Ana, 14/12/2026 19:02» (quién, en qué caja, quién lo pidió y cuándo, hora de Lima); fuera de caja dice «fuera de caja». Lo ven el `admin` y la encargada de esa tienda (`ventas.aprobar` en ese local); el de fuera de caja, solo el `admin`. Cualquiera que lo ve lo marca como visto («Marcar como visto»): queda quién y cuándo, con auditoría, y deja de verse para todos.
- **Un aviso por bloqueo:** los intentos mientras sigue bloqueado no crean otro. Si la misma persona se vuelve a bloquear en la misma caja, el aviso muestra el último bloqueo (la auditoría guarda todos).
- **Auditoría:** cada bloqueo es una fila `bloquear` sobre el usuario aprobador, con la caja, quién pidió y hasta cuándo.
- **Definir o borrar el PIN** reinicia sus contadores en todas las cajas (no borra los avisos).
- **Datos:** tabla `pin_intento` (migración 0045), una fila por aprobador y caja (también con caja nula). Las columnas `pin_intentos_fallidos` y `pin_bloqueado_hasta` de `usuario` quedan sin uso; borrarlas es un cambio destructivo que se hará aparte (`roadmap-maestro.md`).

**Casos de prueba (aprobados con el cambio):**

| #    | Caso                                                                        | Resultado esperado                                                                                           |
| ---- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| PC-1 | 4 PIN errados de Rosa en la Caja 1                                          | `PIN_INCORRECTO` cada vez; no hay bloqueo ni aviso                                                           |
| PC-2 | El 5.º errado en la Caja 1                                                  | `PIN_BLOQUEADO`; bloqueo de 15 minutos en la Caja 1; un aviso y una fila de auditoría                        |
| PC-3 | Rosa bloqueada en la Caja 1 escribe su PIN correcto en la Caja 2            | Aprueba                                                                                                      |
| PC-4 | Rosa bloqueada en la Caja 1 escribe el correcto (o uno errado) en la Caja 1 | `PIN_BLOQUEADO`; no se crea otro aviso ni cambia el bloqueo                                                  |
| PC-5 | 4 errados en la Caja 1 y 4 en la Caja 2; luego el correcto en la Caja 1     | Aprueba; el contador de la Caja 1 vuelve a 0 y el de la Caja 2 sigue en 4 (el siguiente errado allí bloquea) |
| PC-6 | Pasan los 15 minutos                                                        | En la Caja 1 el correcto aprueba y reinicia; un errado cuenta desde 1                                        |
| PC-7 | El aviso de un bloqueo en la Caja 1 de TDA2                                 | Lo ven el `admin` y la encargada de TDA2; no la encargada de TDA1 ni la vendedora                            |
| PC-8 | Marcar el aviso como visto                                                  | Deja de verse para todos; queda quién y cuándo, con auditoría                                                |
| PC-9 | 5 errados del `admin` en «Quitar 2FA» (fuera de caja)                       | Bloqueado fuera de caja; en una caja sigue aprobando; el aviso lo ve solo el `admin`                         |

## 8. Anulación de una venta

- Para errores (se cobró lo que no era): solo ventas del **turno abierto y del mismo día**, con PIN de la encargada y motivo.
- El stock vuelve con un movimiento `ingreso_devolucion` al costo de la venta; los pagos salen del esperado del arqueo; la venta queda `anulada`.
- El comprobante se da **de baja** en el paso 8 (boleta: en el resumen diario; factura: comunicación de baja). Hasta entonces queda marcado para dar de baja.
- Después del día o con el turno cerrado, ya no se anula: se hace una devolución con nota de crédito.

## 9. Devolución

- La registra quien tiene `ventas.devolver` (encargada o admin) en la tienda de la venta. Se busca la venta por número de comprobante o escaneando el ticket.
- Parcial o total: por línea y cantidad, nunca más de lo vendido menos lo ya devuelto. **La pantalla empieza sin líneas marcadas** y la encargada elige **solo lo que el cliente cambia**: así la nota de crédito es por esa prenda y no por toda la compra (ejemplo: de tres prendas por S/ 180 cambia una de S/ 60; la nota es de S/ 60 y debe llevar S/ 60 o más). Esto es lo que hace razonable la regla de «debe completar» (punto 12 de la revisión).
- **Condiciones:** la encargada confirma en pantalla que la prenda está **sin uso, con etiquetas y en su empaque**, y que el cliente trae el comprobante (o se encuentra la venta). Sin esa confirmación no se registra, salvo por falla.
- **Lo que no se cambia** (salvo falla): productos marcados en el catálogo como **sin cambio** (medias, ropa interior y, en Fase 2, personalizados o sublimados). El POS lo dice al elegir la línea.
- **Liquidación:** una línea vendida con descuento de motivo `liquidacion` **solo se cambia en esa misma visita**: su saldo vence el mismo día de la devolución, no a los 15 días.
- **Producto con falla:** ninguna de estas exclusiones aplica (garantía legal).
- **Costo:** el stock reingresa (`ingreso_devolucion`) al **costo unitario de la línea de venta original**, no al promedio de hoy. Así la devolución deshace exactamente la venta y el margen queda bien. Esto **reemplaza** para las devoluciones la regla general de `inventario.md` sección 4 («ingreso sin documento de costo al promedio vigente»): aquí sí hay documento de costo, la venta. Ejemplo: se vendió a costo S/ 20.00, hoy el promedio es S/ 25.00; vuelve a S/ 20.00 y el promedio se recalcula con ese costo.
- **Monto de una devolución parcial de la línea** (punto 21 de la revisión): la parte proporcional del total de la línea, **bajada a múltiplo de S/ 0.10**; la devolución que completa la línea lleva el resto. Ejemplo: de 3 medias por S/ 34.90 se devuelve una: S/ 11.60 (no 11.63); si luego vuelven las otras dos, S/ 23.30. Así el saldo siempre se completa con monedas que circulan.
- **IGV de una devolución parcial** (regla y casos aprobados por Andrés el 2027-01-01): el IGV de **todo lo devuelto de esa línea hasta ese momento**, menos el IGV ya devuelto (igual con la base). Antes se calculaba por separado y el redondeo se acumulaba en la última, que podía salir con IGV 0 o negativo. El total que recibe el cliente no cambia y la suma siempre da el IGV de la venta. Devolviendo de una en una:
  - 10 unidades por S/ 1.00: 0.02 y 0.01 alternados, suma 0.15 (antes la última salía en −0.03).
  - 4 unidades por S/ 0.40: 0.02, 0.01, 0.02 y 0.01 (antes la última salía en 0.00).
  - 3 prendas por S/ 179.70: 9.14, 9.13 y 9.14 (antes 9.14, 9.14 y 9.13).
  - 3 medias por S/ 34.90: 1.77, 1.77 y 1.78 (igual que antes).
  - Queda fuera un total con céntimos sueltos (4 unidades por S/ 0.14): la última aún puede salir con IGV 0.00. No se da con precios en múltiplos de S/ 0.10.
- **Producto fallado:** se devuelve igual y luego se saca con un ajuste `dañado` (así el reingreso y la merma quedan separados).
- **Plazo: 15 días** desde la venta, para cambio o devolución (punto 9 de la revisión). Pasado el plazo, el POS no la registra.
- Genera una **nota de crédito** (`07`) sobre el comprobante original, con motivo SUNAT `06` (devolución total) o `07` (devolución por ítem), serie de la caja y correlativo en la misma transacción.
- **El dinero no se devuelve: queda como saldo para comprar en la tienda** (punto 9). El saldo es el total de la nota de crédito y se usa como medio de pago `nota_credito` en una venta nueva, **entero y una sola vez** (punto 12 de la revisión).
  - **Lo normal es usarlo en la misma visita** (otra talla u otro modelo). Si el cliente no encuentra nada ese día, el saldo **vence a los 15 días de la devolución** (punto 11 de la revisión) y solo se puede usar en la tienda de la venta original.
  - **La compra nueva debe ser por el saldo o más:** si cuesta más, se paga la diferencia con cualquier medio; si cuesta menos, el POS no deja cobrar y pide agregar productos hasta completar el saldo (no queda saldo sobrante ni se devuelve la diferencia). Ejemplo: devuelve S/ 120 y elige S/ 80; tiene que llevar S/ 40 más (o más).
  - Un saldo vencido ya no se acepta y aparece en un reporte para el contador (qué se hace con él contablemente: pregunta 13).
- **Cambio de talla** (punto 8 de la revisión): es este mismo flujo en una sola pantalla: devolución con nota de crédito y venta nueva pagada con ella.
- **Excepción, producto con falla de fábrica:** la ley de protección al consumidor da derecho a reparación, cambio o **devolución del dinero**. Solo en ese caso la encargada puede reembolsar en efectivo desde el turno abierto (egreso del arqueo) o por el mismo medio de la venta, con motivo «falla» y su número de operación.
- La política (15 días, sin devolución de dinero salvo falla, la nota se usa entera, condiciones, productos sin cambio y liquidación) **debe estar impresa en el ticket y a la vista en la tienda**: si no se informa antes de la compra, no se puede aplicar.

## 10. Cierre y arqueo

- **Arqueo ciego:** la encargada escribe lo contado por cada medio **sin ver lo esperado** (práctica de retail: si ve el número, tiende a cuadrarlo). Después de guardar, ve la diferencia.
- **Esperado** (función pura de `core`, con TDD):
  - Efectivo: fondo inicial + ventas en efectivo (descontado el vuelto) + ingresos − egresos − reembolsos en efectivo − ventas anuladas en efectivo.
  - Yape, Plin, tarjeta, transferencia: la suma de las ventas por ese medio menos reembolsos y anuladas. Lo «contado» sale del reporte del día de cada app o del cierre del POS del banco.
  - Nota de crédito: no es dinero, no se cuenta. El reporte de cierre muestra cuánto se pagó con saldos.
- Toda diferencia distinta de cero pide **observación**. No se bloquea el cierre: la diferencia se registra, no se esconde.
- Al cerrar se cierra la sesión del POS en ese equipo (`acceso.md` sección 3; con «Terminar» en los resultados, punto 48) y se imprime el **reporte de cierre** (ticket): fondo, ventas por medio, movimientos, esperado, contado y diferencias.
- Al cerrar, en la caja **quedan S/ 100.00 de fondo** para el siguiente turno y el resto sale como **retiro a bóveda** (el POS calcula cuánto retirar sobre lo contado). Si no alcanza para dejar S/ 100.00, se deja lo que hay y se anota.

## 11. Permisos (matriz aprobada en `acceso.md`, sin cambios)

| Acción                      | Uso en este módulo                                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `caja.abrir_cerrar`         | Abrir y cerrar turno, arqueo.                                                                                        |
| `maestros.gestionar`        | Vincular y desvincular equipos de caja (solo admin).                                                                 |
| `caja.movimientos`          | Retiros, pagos menores e ingresos de sencillo.                                                                       |
| `ventas.vender`             | Carrito, cliente, cobro.                                                                                             |
| `clientes.gestionar`        | Registro rápido del cliente al vender.                                                                               |
| `ventas.aprobar`            | PIN para descuento sobre el 5 % hasta el 15 % en la venta de otra persona, anulación y corrección del medio de pago. |
| `ventas.aprobar_bajo_costo` | Venta bajo costo: desde «Por aprobar» en el ERP o con PIN en la caja.                                                |
| `ventas.devolver`           | Devoluciones con nota de crédito.                                                                                    |
| `comprobantes.ver`          | Ver ventas y comprobantes de su tienda (la vendedora, las de su turno).                                              |
| `reportes.ventas`           | Ventas por día y turnos (sin costos).                                                                                |

Nadie ve el costo en el POS. `operaciones`, `contador`, `compras` y `gerente` no venden.

## 12. Pantallas

1. **Vincular este equipo** (y desvincular desde Maestros → Cajas).
2. **Abrir turno:** conteo del fondo (S/ 100.00).
3. **Vender:** carrito a pantalla completa, foco siempre en el campo del lector, atajos de teclado (F2 cliente, F4 cobrar, Esc cancelar línea). Pensada para la laptop de caja, no para celular.
4. **Cobrar:** medios, vuelto, imprimir ticket.
5. **Ventas del turno:** lista, ticket de nuevo, anular, corregir medio de pago.
6. **Movimientos de caja.**
7. **Devolución:** buscar venta, elegir líneas, reembolso, nota de crédito.
8. **Cerrar turno:** arqueo ciego, diferencias y reporte de cierre.
9. **Turnos** (ERP): lista por tienda y fecha con sus arqueos y diferencias.
10. **Selector de tienda activa** en la barra del ERP.
11. **Por aprobar** (ERP, admin; usable en celular): ventas bajo costo y descuentos sobre el 15 % esperando respuesta.
12. **Saldos de notas de crédito:** vigentes, usados y vencidos (para la encargada y el contador).
13. **Devoluciones** (ERP): por periodo, tienda, vendedora que vendió, SKU y motivo, con cuántas por falla. Sirve para detectar abusos y productos con problemas (`reportes.ventas`, sin costos).

## 13. Pruebas

**Unitarias (TDD, se aprueban antes del código):**

- Montos de línea con IGV incluido: totales que no dividen exacto (S/ 12.90 × 3, S/ 59.90 × 7), con descuento en monto y en porcentaje; suma de líneas frente al total de la venta; línea exonerada.
- Redondeo hacia arriba del total con descuento: 34.83 → 34.90; 34.80 sin cambio; 34.81 → 34.90; descuento en monto S/ 3.87 → se aplica S/ 3.80; un descuento menor a S/ 0.10 no cambia el total.
- Precios de lista: S/ 59.90 aceptado; S/ 59.95 y S/ 59.99 rechazados.
- Escalas en el límite: 5, 6, 11 y 12 unidades del mismo SKU; 6 unidades repartidas en dos tallas (no activan la escala).
- Descuento en el tope exacto (5 %) y un décimo por encima; encargada que vende con 6 % (requiere a otra persona); encargada que se aprueba a sí misma (rechazado); otra encargada aprueba 15 % (permitido) y 15.1 % (requiere admin).
- Descuento sobre el total: el ejemplo de S/ 219.90 → S/ 200.00; total pedido que no es múltiplo de S/ 0.10 (sube); una sola línea; líneas que suman exacto; empate de restos.
- Venta bajo costo: valor sin IGV igual al costo (permitida) y un céntimo por debajo (requiere admin). Aprobación que deja de valer al cambiar la cantidad, el precio o el cliente; solicitud vencida a los 10 minutos; encargada que intenta aprobarla (rechazada).
- Vendedora que atendió: por defecto quien cobra; otra vendedora de la tienda (permitida); un usuario de otra tienda, inactivo o sin `ventas.vender` (rechazado).
- Boleta en S/ 699.99 y S/ 700.00 sin documento; factura sin RUC válido o sin dirección.
- Pagos: suma exacta, de más en efectivo (vuelto), de más con Yape (rechazado), sin número de operación (rechazado).
- Devolución: parcial, total, segunda parcial que completa, más de lo vendido (rechazada), en el día 15 (permitida) y el 16 (rechazada); costo de reingreso = costo de la venta original.
- Devolución: producto sin cambio (rechazada) y el mismo con motivo falla (permitida); sin confirmar condiciones (rechazada); línea vendida en liquidación: saldo que vence ese mismo día.
- Saldo de nota de crédito: compra igual (sin diferencia), mayor (paga la diferencia), menor (rechazada: debe completar), usado por segunda vez (rechazado), vencido (rechazado), en otra tienda (rechazado), dos cajas a la vez (solo una); reembolso en efectivo sin motivo «falla» (rechazado).
- Fondo: apertura con S/ 100.00 (sin observación) y con S/ 90.00 (pide observación); al cerrar con S/ 640.00 contados, retiro a bóveda de S/ 540.00; con S/ 80.00 contados, queda todo y se anota.
- Arqueo esperado con diferencia en cada medio de pago, con movimientos, reembolsos y una anulación.
- PIN: correcto, erróneo, quinto erróneo que bloquea, bloqueado aunque ahora sea el correcto, desbloqueo a los 15 minutos.
- PIN por caja (2026-12-13): los casos PC-1 a PC-9 de la sección 7.
- Permisos: cada acción de la sección 11 por rol.

**Integración (contra PostgreSQL):**

- La venta crea líneas, pagos, comprobante con el correlativo siguiente y `salida_venta`; `existencia` coincide con el kardex; todo o nada (si falla el pago, el correlativo no se consume).
- **Dos ventas simultáneas del último SKU:** una vende y la otra recibe «stock insuficiente».
- Dos ventas simultáneas en dos cajas no repiten correlativo ni dejan huecos.
- No se puede abrir un segundo turno en la misma caja; no se vende con el turno cerrado ni desde un equipo sin vincular.
- La devolución reingresa al costo original y su nota de crédito apunta al comprobante; dos devoluciones simultáneas de la misma línea no devuelven de más.
- La base rechaza `UPDATE` y `DELETE` en `venta_linea`, `comprobante` y `comprobante_linea`.

**Extremo a extremo (los flujos críticos del POS, `pruebas.md`):**

- Apertura, venta con lector (escala y descuento dentro del tope), cobro mixto efectivo + Yape, ticket.
- Descuento sobre tope aprobado con el PIN de la encargada; el PIN errado cinco veces queda bloqueado.
- Venta bajo costo: la caja espera y el admin la aprueba desde «Por aprobar» en otra sesión; luego se cobra.
- Venta atendida por una vendedora y cobrada por otra: la venta guarda a las dos.
- Boleta de S/ 750 que exige DNI; factura con registro rápido del cliente.
- Cambio de talla: devolución con nota de crédito y venta nueva pagada con el saldo más la diferencia en efectivo.
- Descuento sobre el total aprobado por el admin desde «Por aprobar».
- Cierre con arqueo ciego y una diferencia en efectivo.
- La vendedora no abre ni cierra caja, no devuelve ni ve costos, ni por URL; desde un navegador sin vincular no se vende.

## 14. Cambios al modelo de datos

Aprobados el 2026-11-15 (resumen en `docs/modelo-datos.md`, sección 9; migraciones nuevas):

- **Nueva `equipo_caja`:** `caja_id`, `token_hash`, `nombre` (por ejemplo «Laptop mostrador»), `vinculado_por`, `vinculado_en`, `desvinculado_en`. Un token vigente por equipo.
- **`caja`:** `fondo_fijo` (`numeric(14,2)`, S/ 100.00 por defecto).
- **`turno_caja`:** `fondo_queda` (lo que se deja al cerrar) y `observacion_apertura` (si el fondo contado no es el fijo).
- **`venta`:** `numero` no hace falta (la identifica su comprobante); se agrega `tipo_comprobante` (`01` | `03`). `vendedora_id` (quién atendió) puede ser distinta de `created_by` (quién cobró). Estado `anulada` con `anulada_por`, `anulada_en` y `motivo_anulacion`.
- **`venta_pago`:** medio `nota_credito` con `comprobante_id` de la nota usada.
- **`producto.admite_cambio`** (booleano, por defecto `true`): `false` para medias, ropa interior y personalizados. Se cambia en la ficha del producto y en la carga por Excel (`catalogo.md`, punto 14).
- **`devolucion`:** `condiciones_confirmadas` (booleano, obligatorio salvo motivo `falla`).
- **Saldo de la nota de crédito:** `devolucion.saldo_vence_en`. La nota se usa entera una sola vez: índice único sobre `venta_pago.comprobante_id` (red de seguridad si dos cajas la usan a la vez) y el monto del pago es igual al total de la nota. `devolucion.motivo` incluye `falla` y solo con él se permite `reembolso_medio_pago`.
- **`venta_linea`:** `descuento_motivo` como código de una lista corta más texto libre.
- **`aprobacion`:** tipos `correccion_pago` y `devolucion` además de los existentes. Para la aprobación remota: `estado` (`pendiente` → `aprobada` | `rechazada` | `vencida`), `vence_en`, `caja_id`, `respondida_en`, `canal` (`pin` | `remota`) y lo aprobado (`sku_id`, `cantidad`, `precio_unitario`, `cliente_id`), para que solo valga para esa línea.
- **`precio`:** `CHECK` de múltiplo de S/ 0.10 (aprobado, `catalogo.md` punto 13), en una migración nueva, después de revisar que ningún precio vigente lo incumpla.
- **`movimiento_kardex`:** llaves `venta_linea_id` y `devolucion_linea_id`; el `CHECK` de un solo origen pasa a contar cinco.
- **`devolucion_linea`:** `costo_unitario` copiado de la línea de venta (lo que reingresa), y una restricción que impide devolver más de lo vendido.
- **`comprobante` y `comprobante_linea`:** se crean en este paso (sección 10 del modelo), con `estado_sunat = 'pendiente'` y marca `por_dar_de_baja`. El envío llega en el paso 8.
- **`cliente`** y **`politica_descuento`:** como están en el modelo. Seed: cliente «VARIOS» y los topes aprobados (vendedora 5, encargada 15; el admin no tiene fila: sin tope).
- **`auditoria.registro`:** entidades nuevas (turno, movimiento de caja, arqueo, venta anulada, aprobación, equipo).

## 15. Preguntas para Andrés

Respondidas: 1 a 12 (revisión). Sigue abierta: 13. **Para el contador:** cómo se registra un saldo de nota de crédito que vence sin usarse, y si el cambio de talla con nota de crédito + venta nueva le parece bien (o prefiere otra forma). También: si la devolución por falla debe tener un plazo mayor que 15 días (garantía legal; punto 23).

## 16. Entregas

- **A:** reglas puras en `core` (montos de venta con IGV incluido y descuento, tope, bajo costo, tipo de comprobante y cliente, pagos y redondeo, devolución, arqueo esperado, PIN con bloqueo), con TDD.
- **B1:** migraciones (cliente, política de descuento, equipo, turno, movimientos, arqueo, venta, pagos, aprobación, devolución, comprobante) y seed. **B2:** servicios de turno, venta (con kardex y correlativo) y aprobaciones, con integración. **B3:** anulación y devolución con nota de crédito.
- **C1:** vincular equipo, abrir turno, movimientos y selector de tienda activa. **C2:** pantalla de venta y cobro con ticket. **C3:** ventas del turno, anulación y devolución. **C4:** cierre con arqueo y consulta de turnos.

### Agregado al implementar la B2 (2026-11-15)

- **Servicios:** `caja/servicio-equipos.ts` (vincular, desvincular, caja del token), `caja/servicio-turnos.ts` (abrir, movimientos, estado de la caja), `acceso/servicio-pin.ts`, `ventas/servicio-aprobaciones.ts` y `ventas/servicio-venta.ts`. El cierre con arqueo queda para la C4 y el pago con nota de crédito, para la B3.
- **El intento de PIN se guarda en su propia transacción**, antes de crear la aprobación: si fuera dentro de la venta, un PIN errado desharía también el fallo y el bloqueo no llegaría nunca. Antes del PIN se revisa que esa persona pueda aprobar, para no gastar sus intentos.
- **Toda aprobación es una fila de `aprobacion`** con la línea tal como se pidió. La caja manda sus ids con cada línea al cobrar; la venta las usa solo si la línea, recalculada en el servidor, sigue igual, si las pidió quien cobra en esa caja y si no se usaron en otra venta (entonces les pone su `venta_id`). Una línea que necesita descuento y bajo costo lleva dos filas.
- **La solicitud remota es solo para lo que aprueba el admin** (bajo costo y descuento sobre el 15 % o sin otra encargada). El vencimiento se calcula al leer (no hay trabajo programado); cancelar la venta deja las pendientes en `vencida`.
- **Un solo pago en efectivo por venta:** si se registran dos montos en efectivo, se suman en una fila con lo recibido, el vuelto y lo que queda en la caja.
- **`comprobante_linea.precio_unitario`** es el precio por unidad antes del descuento (el de la línea de venta); el descuento es `precio × cantidad − total`. El paso 8 lo declara así a SUNAT.
- **Candados de la venta, siempre en este orden:** turno (compartido: el cierre esperará a las ventas en curso) → nota de crédito usada como pago (desde la B3) → existencias (ADR 0010) → aprobaciones → serie.
- **Un SKU no se repite en dos líneas** (`LINEA_REPETIDA`): la caja lo suma en una sola, así la escala se aplica.

### Agregado al implementar la C1 (2026-11-22)

- **Rutas:** la caja vive en `/caja` con su propia cabecera azul (tienda · caja y estado del turno): `/caja` (estado), `/caja/vincular` (solo el admin; también desvincula este navegador), `/caja/abrir` y `/caja/movimientos`. En el menú del ERP, «Caja» aparece para quien vende, abre la caja o administra. Los equipos vinculados se ven y se desvinculan en Maestros → Locales, debajo de cada caja.
- **Cookies:** `aspire-equipo-caja` guarda el token del equipo (HttpOnly, SameSite=Lax, Secure en producción, 400 días, el máximo del navegador); la base guarda solo su hash. `aspire-tienda-activa` guarda la tienda elegida en la barra (180 días); el servidor la vuelve a validar contra las tiendas del usuario en cada página, así que una cookie alterada no da acceso a nada.
- **Contexto de la sesión (punto 28):** cada pedido revisa si el navegador tiene la cookie del equipo; si la tiene, la sesión pasa a contexto `pos` (15 min sin uso), y si no, a `erp` (2 h). Lo hace `revisarSesion` al validar la sesión.
- **Tienda activa (punto 29):** con una sola tienda (encargada, vendedora) no hay selector y esa es la activa. Stock pone primero la columna de la tienda activa y abre el kardex en su almacén; Valorización abre su detalle; Recepciones filtra por su almacén. «Todos» o «Cerrar detalle» mandan `almacenId=` vacío, que significa todos.
- **Servicios nuevos en `core`:** `listarCajasParaVincular`, `listarEquiposDeLocal`, `listarMovimientosDelTurno` y `listarTiendasDelActor`.

### Agregado al implementar la C2a (2026-11-22)

- **La C2 se parte en tres entregas** (punto 30): **C2a** vender y cobrar con ticket (boleta a VARIOS, sin descuentos), **C2b** descuentos con aprobación por PIN o remota y la pantalla «Por aprobar», **C2c** cliente (F2, búsqueda por documento y registro rápido), factura, boleta identificada desde S/ 700 y pago con nota de crédito.
- **Rutas:** `/caja/vender` (carrito a todo el ancho; el resto de `/caja` sigue en una columna) y `/hojas/ticket/[ventaId]` (80 mm; con `?imprimir=1` abre la impresión sola y deja el foco en «Nueva venta»). En `/caja`, el botón «Vender» aparece con el turno abierto del día.
- **Servicios nuevos en `core`:** `cotizarVenta` (el carrito calculado con las mismas funciones que `registrarVenta`: precio, escala, montos, stock y qué aprobación haría falta; nunca el costo, solo `bajoCosto` sí o no), `buscarParaVender` (código de barras o de SKU exacto va directo; si no, por nombre), `listarQuienesAtienden` (encargadas y vendedoras activas de la tienda; quien cobra va primero) y `leerTicket` (con `comprobantes.ver` en la tienda; la vendedora, solo de un turno abierto).
- **El navegador calcula el vuelto con `validarPagos`** de `core` (exportado en `@aspire/core/cliente` junto con `monto` y `aTexto`); el servidor lo vuelve a validar al cobrar.
- **El carrito vive en `sessionStorage` de la pestaña** (solo SKU, cantidad y quién atendió; nada de precios): si la sesión del POS vence, al volver a ingresar sigue ahí. Una venta cobrada lo borra.
- **La política del ticket es un borrador** (`POLITICA_TICKET` en `core`): resumen de la sección 9, pendiente del contador (pregunta 13).
- **Una línea bajo costo** se marca «Requiere aprobación de admin» y bloquea el cobro hasta la C2b.

### Agregado al implementar la C2b (2026-11-22)

- **Rutas:** la pantalla de venta suma el descuento por línea (F3, columna «Descuento»), el descuento sobre el total (F6) y «Pedir aprobación». «Por aprobar» vive en `/ventas/por-aprobar` (menú del ERP debajo de «Caja», solo con `ventas.aprobar_bajo_costo` y `costos.ver`).
- **Vista previa:** los diálogos de descuento cotizan en el servidor lo que se va a aplicar (total ya subido a S/ 0.10, descuento real y su %, y qué aprobación haría falta) antes de tocar el carrito. `cotizarVenta` devuelve el `porcentajeDescuento` de cada línea.
- **El descuento sobre el total se quita** si cambian los productos o las cantidades (ya no es lo que se pidió), con un aviso en la caja. Mientras está puesto, no se descuenta por línea.
- **Aprobaciones de varias líneas** (puntos 32 y 33): `aprobarConPin` y `solicitarAprobacion` reciben de 1 a 200 líneas y devuelven los ids por línea; las que no necesitan nada se ignoran. Si alguna línea necesita al admin, la solicitud remota le manda también los descuentos que hubiera podido aprobar una encargada. `responderAprobacion` recibe todas las filas de la solicitud y no cambia ninguna si alguna venció o ya se respondió.
- **`listarAprobadores`** (punto 34): encargadas de la tienda y admins, activos, vigentes y con PIN, sin quien vende; primero las encargadas. Si lo pedido necesita al admin, la caja solo muestra admins.
- **En la caja:** una aprobación vale mientras la línea tenga la misma cantidad y el mismo total; si cambia, la línea vuelve a pedirla. La solicitud al admin se consulta cada 3 s y se cancela sola si cambia una de sus líneas; cancelar la venta la deja vencida. El carrito de la pestaña guarda también el descuento pedido, las aprobaciones y la solicitud en espera (el servidor revisa todo al cobrar).
- **«Por aprobar»:** una tarjeta por solicitud con precio, descuento y su %, total pedido, valor sin IGV, costo y margen por línea; se refresca cada 10 s. Al responder, la tarjeta muestra el resultado hasta el siguiente refresco.
- **Usuarios e2e con PIN:** `e2e.aprobadora` y `e2e.pinbloqueo` (encargadas de TDA1); el PIN se genera en cada corrida y definirlo los desbloquea.

### Agregado al implementar la C2c (2026-11-22)

- **Módulo `clientes` en `core`** (por ahora, lo que usa la caja): `buscarClientesPorDocumento` (número exacto, activos, sin VARIOS; con `ventas.vender`), `leerClienteEnCaja` y `registrarClienteRapido` (`clientes.gestionar` en la tienda de la caja; `CLIENTE_YA_EXISTE`). La caja recibe solo documento, nombre y dirección, nunca el teléfono ni el correo. El esquema del registro (`esquemaClienteRapido`) es puro: el navegador lo usa para avisar y el servidor lo vuelve a validar. Carné y pasaporte: de 4 a 12 letras o números.
- **En la caja:** F2 abre «Cliente»: se escribe el número y Enter. Si existe, Enter lo usa; si no, registro rápido en el mismo diálogo con el tipo adivinado (8 dígitos DNI, 11 RUC) y la dirección fiscal solo con RUC. Teléfono, correo y promociones van plegados (solo si el cliente quiere). «Quitar cliente» vuelve a VARIOS.
- **Boleta o factura** al lado del cliente; la factura solo con RUC. La caja revisa el cliente con `validarClienteComprobante` (la misma regla de la venta): desde S/ 700 a VARIOS aparece el aviso y F4 abre el cliente diciendo por qué.
- **Cambiar el cliente** recotiza (su lista de precios), y las aprobaciones y la solicitud en espera se descartan (se piden de nuevo). El carrito de la pestaña guarda solo el id del cliente y el tipo de comprobante; al volver, los datos se leen del servidor.
- **Pago con nota de crédito:** en el cobro, «+ Nota de crédito» y su número (`B001-15`, también `B001 15`). La caja aplica `validarPagoConNota` (entera, una vez, en su tienda, sin vencer, compra de igual o mayor total) y dice cuánto agregar si no alcanza. La nota queda en el carrito mientras se agregan productos. Escanearla llegó con la nota impresa (C3b). El ticket muestra «Nota de crédito B001-15».
- **F4 no se pierde:** si se presiona mientras el lector busca el código o el carrito se está cotizando, queda pedido («Calculando…») y el cobro se abre cuando llega la cotización, si se puede cobrar (antes, desde la C2a, se ignoraba).

### Agregado al implementar la C5 (2026-11-23)

- **Permiso:** las dos pantallas con `reportes.ventas` (admin, contador, operaciones, gerente y la encargada en su tienda), aprobado por Andrés al aprobar el plan. La nota impresa se abre solo con `comprobantes.ver` en su tienda: el gerente y operaciones ven la lista sin el enlace.
- **Regla pura:** `estadoSaldoNota` (`vigente`, `usada`, `vencida` o `sin_saldo`), con TDD. Una venta pagada con nota no se anula ni se le corrige el pago, así que una nota usada no vuelve a quedar libre. Las notas rechazadas o dadas de baja ante SUNAT se tratan con el paso 8.
- **`/ventas/saldos-notas`** («Saldos de notas» en el menú): pestañas Vigentes, Usados y Vencidos con cuántas notas y por cuánto, la venta de la que salió cada una, el cliente, el último día en que vale (o la venta que pagó, si se usó). Las vigentes, de la que vence antes a la que vence después. Sin filtro de fechas por defecto (sobre la fecha de la devolución). Las reembolsadas por falla no dejan saldo y no salen. Servicio `listarSaldosNotas`.
- **`/ventas/devoluciones`** («Devoluciones» en el menú): una fila por prenda devuelta, con fecha, prenda y SKU, cantidad, monto, motivo (falla y si hubo reembolso), quién la vendió, quién registró la devolución, la venta y la nota. Filtros: tienda, fechas (por defecto, los últimos 30 días), quien vendió, motivo y texto del SKU o la prenda. Arriba, devoluciones, prendas, monto y cuántas por falla, de **todas** las que cumplen los filtros aunque la lista llegue al tope de 300. Servicio `listarDevoluciones`. Sin costos.
- **La nota impresa** acepta `?desde=saldos` o `?desde=devoluciones`: el botón principal vuelve a ese reporte y no ofrece usar el saldo ni otra devolución.

### Agregado al implementar la C4b (2026-11-23)

- **Ruta:** `/ventas/turnos` («Turnos» en el menú, debajo de «Por aprobar»), con `reportes.ventas`. Por defecto, la tienda activa y los últimos 7 días (hoy incluido, en hora de Lima, por la apertura del turno); «Todas» y las fechas en blanco quitan el filtro. El selector de tienda solo aparece con más de una tienda. Tarjetas en lugar de tabla: la usa el gerente en el celular.
- **Servicio nuevo en `core`:** `caja/servicio-reporte-turnos.ts`, `listarTurnos`: tienda, caja, quién abrió y cerró, fechas, fondo inicial y su diferencia con el fondo fijo **actual** de la caja (si el admin lo cambia, los turnos viejos se comparan con el nuevo), observación de apertura, ventas no anuladas (cantidad y total), los medios con diferencia en el arqueo y su observación. Con el turno abierto, sin ventas ni arqueo (solo «Abierto»). Sin costos ni lo esperado. Con una tienda ajena responde `NO_AUTORIZADO`. Tres consultas fijas, hasta 300 turnos (la pantalla avisa si llega al tope).
- **El reporte de cierre** se abre desde cada turno cerrado con `/hojas/cierre/[id]?desde=turnos` (carga completa, por la CSP): el botón principal vuelve a «Turnos» y no muestra «Terminar» ni «Volver a la caja».

### Agregado al implementar la C4a (2026-11-23)

- **Rutas:** `/caja/cerrar` (botón «Cerrar turno» en `/caja` para quien tiene `caja.abrir_cerrar`, también con un turno de otro día) y `/hojas/cierre/[turnoId]` (80 mm; con `?imprimir=1` abre la impresión sola y muestra «Terminar»). Solo de un turno cerrado: con el turno abierto no existe (lo esperado no se ve antes de cerrar).
- **Reglas puras:** `calcularArqueo` lanza `ErrorDiferenciaArqueo` con los medios con diferencia (punto 46); `resumirTurno` da las cifras del reporte (ventas, anuladas, pagos por medio, movimientos y reembolsos).
- **`cerrarTurno`:** bloquea el turno en exclusiva (ventas, anulaciones, devoluciones y movimientos lo bloquean en modo compartido: el cierre los espera y lo que llega después responde `SIN_TURNO`); lo esperado cuenta solo los pagos sin `reemplazado_en` y descuenta las anuladas y los reembolsos del turno; guarda una fila de `arqueo` por medio (la observación en todas), `cerrado_por`, `fondo_queda` y la auditoría (`cerrar`, `turno_caja`); las solicitudes «Por aprobar» pendientes de la caja pasan a `vencida`. Un medio en blanco cuenta como cero.
- **`leerReporteCierre`:** con `caja.abrir_cerrar` o `reportes.ventas` en la tienda; el arqueo sale de lo guardado y el resumen se recalcula (las ventas de un turno cerrado ya no se anulan ni corrigen). Retiro a bóveda = contado en efectivo − `fondo_queda` (punto 47). Sin costos.
- **Pantalla:** si la pestaña tiene un carrito sin cobrar, lo avisa (al cerrar se borra). Después de cerrar, la cabecera de la caja dice «Turno cerrado» sin refrescar la página (refrescarla mandaría a `/caja` antes de ver las diferencias): la pantalla lanza el evento `aspire:turno-cerrado` y `EtiquetaTurno` lo escucha (2026-11-24).

### Agregado al implementar la C3b (2026-11-23)

- **Rutas:** `/caja/devolucion` (botón «Devolución» en `/caja` con el turno del día abierto) y `/hojas/nota-credito/[id]` (80 mm; con `?imprimir=1` abre la impresión sola). La nota se abre con carga completa, como el ticket (CSP).
- **Quién la registra (punto 42):** quien tiene `ventas.devolver` en la tienda (encargada, admin), sin PIN; la vendedora, con `ventas.vender` y el PIN de quien puede devolver (encargadas de la tienda y admins, sin ella misma). Reglas puras `necesitaAprobadorParaDevolver` y `validarAprobadorDeDevolucion`; `registrarDevolucion` recibe `aprobacion` (`APROBACION_REQUERIDA` si falta), verifica el PIN en su propia transacción antes de la devolución y guarda una fila de `aprobacion` de tipo `devolucion`. La devolución queda con `created_by` = quien la registró; la auditoría, a nombre de quien aprobó (como la anulación). `buscarVentaParaDevolver` acepta también a quien vende en la tienda y trae los medios con que se pagó (para el reembolso por falla).
- **`cotizarDevolucion`:** el monto de la nota, el tipo y el vencimiento del saldo con la misma cuenta de `registrarDevolucion`, sin guardar ni mostrar costos (las condiciones se dan por confirmadas: la pantalla las pide aparte). La pantalla lo muestra antes de registrar.
- **Pantalla:** se escanea el ticket (o se escribe `B001-15`); las líneas empiezan sin marcar, con su cantidad; se avisa «Sin cambio: solo por falla» y «En liquidación: el saldo vale solo hoy»; con cambio se marcan las condiciones; con falla se puede devolver el dinero en efectivo o por un medio con que se pagó.
- **`leerHojaNotaCredito`:** número, comprobante que modifica, motivo, líneas devueltas, montos, quién la registró y el saldo (vence, usada, vigente) o el reembolso. Con `comprobantes.ver`; la vendedora, solo las emitidas hoy. Con saldo lleva un Code 128 con su número; con reembolso, no.
- **Cambio de talla (punto 44):** desde la nota, «Usar el saldo en una venta» abre `/caja/vender?nota=B001-15` con la nota puesta. En la venta, un código con forma de comprobante que se escanea se busca primero como nota; si no hay nota con ese número, como producto.

### Agregado al implementar la C3a (2026-11-23)

- **La C3 se parte en dos entregas** (punto 41): **C3a** ventas del turno (ticket de nuevo, anular y corregir el medio de pago) y **C3b** devolución con nota de crédito impresa.
- **Rutas:** `/caja/ventas` (botón «Ventas del turno» en `/caja` para quien tiene `comprobantes.ver`). El ticket abierto desde ahí (`/hojas/ticket/[id]?desde=turno`) dice «Ticket de la venta» y su botón principal vuelve a la lista.
- **Servicio nuevo en `core`:** `listarVentasDelTurno` (con `comprobantes.ver` en la tienda de la caja; solo el turno abierto, la más reciente primero): comprobante, cliente, total, quién cobró y atendió, pagos vigentes (sin los reemplazados; los corregidos, marcados) y, si no se puede anular, por qué, con la misma regla de `anularVenta`. Nunca el costo.
- **Anular y corregir el pago** usan los servicios de la B3: quien está en la caja (con `ventas.vender`) elige quién aprueba entre las encargadas de la tienda y los admins con PIN, sin quien pide ni quien cobró, y esa persona escribe su PIN. Una venta pagada con nota de crédito, con devolución o de otro día muestra «Anular» deshabilitado con el motivo.
- **El ticket lleva un Code 128 con su número** (`B001-15`) para escanearlo en la devolución (C3b), con `bwip-js` como las etiquetas.
- **Corrección (venía de la C2a):** el ticket se abría con navegación del cliente y la CSP bloqueaba su `<style>` (lleva el nonce de su propia página): salía sin formato. Ahora se abre con carga completa, al cobrar y desde la lista; las e2e revisan que mida 80 mm.

### Agregado al implementar la B3 (2026-11-15)

- **Servicios:** `ventas/servicio-devolucion.ts` (buscar la venta por su comprobante con lo que queda por devolver, y registrar la devolución), `ventas/servicio-nota-credito.ts` (consultar la nota que trae el cliente y bloquearla al cobrar), `ventas/servicio-anulacion.ts` (anular y corregir el medio de pago) y `ventas/servicio-correlativo.ts` (el correlativo de la serie, compartido por la venta y la nota). Reglas puras nuevas en `ventas/anulacion.ts`.
- **La devolución se hace en una caja** de la tienda de la venta, con el turno abierto: la nota sale de la serie 07 de esa caja con la letra del comprobante original (B para boletas, F para facturas), y el reembolso por falla es una salida de ese turno. Candados: turno → venta (dos devoluciones de la misma venta se esperan) → existencias → serie.
- **Una sola nota de crédito por venta** (`UNA_NOTA_POR_VENTA`); el pago con ella debe ser exactamente su total (`NOTA_SE_USA_ENTERA`). Una nota con reembolso no deja saldo (`NOTA_SIN_SALDO`). La nota se revisa antes que los demás pagos, para que el error diga cuánto falta para completar el saldo.
- **Anulación:** la venta queda con `anulada_por` = quien aprobó con su PIN; quien la pidió queda en la aprobación (`anulacion`). El stock vuelve con `ingreso_devolucion` al costo de cada línea, con origen en la línea de venta (no hay devolución). El comprobante queda `por_dar_de_baja`.
- **Corrección del medio de pago:** crea un pago nuevo por el mismo monto, con `reemplaza_a_id` y su aprobación (`correccion_pago`), y marca `reemplazado_en` en el anterior. En efectivo, lo recibido es el monto y el vuelto, cero (el vuelto ya se dio al cobrar). **El arqueo (C4) debe contar solo los pagos sin `reemplazado_en`.**

## 17. Revisión

Primera ronda (2026-11-15), respuestas de Andrés:

1. **Quién atendió y quién cobra:** hoy la que atiende también cobra, pero a veces una persona atiende y otra cobra, y a futuro serán dos. **Se deja listo desde ya:** la venta guarda las dos (sección 4).
2. **Venta bajo costo:** **se aprueba desde el celular** del admin, en «Por aprobar» del ERP, mientras la caja espera; el PIN en la caja queda para cuando está en la tienda (sección 5).
3. **Redondeo:** en lugar de redondear el efectivo, **el total con descuento se redondea hacia arriba a S/ 0.10** (S/ 34.83 → S/ 34.90). El redondeo favorece a la tienda y el descuento real queda un poco menor que el pedido (sección 5). Se elimina el redondeo en el cobro.

Segunda ronda (2026-11-15), respuestas de Andrés: 4. **Topes de descuento:** vendedora 5 %, encargada 15 %, admin sin tope (sección 5). 5. **Descuento sobre el total:** sí en V1, **repartido entre las líneas** en proporción a su monto (sección 5). 6. **Encargada que vende:** **tiene el tope de la vendedora** en su propia venta; por encima necesita a otra persona (otra encargada hasta el 15 %, o el admin). Antes la spec proponía que usara su propio tope. 7. **Vincular equipos:** **solo el admin** (sección 3). 8. **Cambio de talla:** devolución con nota de crédito y venta nueva pagada con ella (sección 9). Falta confirmarlo con el contador (pregunta 13). 9. **Devolución:** **15 días** para cambio o devolución, y **el dinero no se devuelve: queda para consumir en la tienda**, idealmente en la misma visita, porque no se puede dejar mucho tiempo (sección 9). Se agrega la excepción legal del producto con falla y el aviso en el ticket. El vencimiento del saldo queda en la pregunta 12. 10. **Precios en múltiplos de S/ 0.10:** **se obliga** en el catálogo (`catalogo.md`, punto 13). 11. **Vencimiento del saldo** que no se usa en la misma visita: **15 días desde la devolución** (2026-11-15, sección 9). Solo en la tienda de la venta original. 12. **Lo que sobra del saldo:** no queda. La nota de crédito se usa **entera en una sola compra** de igual o mayor total; si el cliente elige menos, debe completar (2026-11-15, sección 9).

Tercera ronda (2026-11-15), práctica de retail aprobada por Andrés (sección 9): 13. **La devolución empieza sin líneas marcadas:** se devuelve solo lo que se cambia, así la nota de crédito no es por toda la compra. 14. **Condiciones** (sin uso, con etiquetas, en su empaque y con comprobante) confirmadas en pantalla por la encargada. 15. **Productos sin cambio** (medias, ropa interior y personalizados), marcados en el catálogo con `admite_cambio` (`catalogo.md`, punto 14). 16. **Liquidación:** solo cambio en la misma visita. 17. **Reporte de devoluciones** por vendedora, SKU y motivo. 18. **Ticket de cambio o de regalo:** para después del piloto. 19. La falla de fábrica nunca queda excluida (garantía legal). El texto de la política del ticket se revisa con el contador antes del piloto. 20. **Fondo inicial:** **S/ 100.00 fijo** por caja (2026-11-15, secciones 4 y 10). Al cerrar quedan S/ 100.00 y el resto va a bóveda.

Spec completa, con los cambios al modelo de la sección 14: **aprobada** (2026-11-15).

Cuarta ronda (2026-11-15), al aprobar las pruebas de la entrega A: 21. **Devolución parcial de una línea con descuento:** la parte proporcional se baja a múltiplo de S/ 0.10 y la que completa la línea lleva el resto (sección 9). 22. **Admin que vende:** también tiene el tope de 5 % y no se aprueba a sí mismo (ni descuento ni bajo costo); sobre el 15 % necesita a otro admin. 23. **Plazo de 15 días:** rige también para la falla por ahora; se confirma con el contador (pregunta 13). 24. **Devolución que mezcla una línea de liquidación con otras:** el saldo de toda la nota vence ese mismo día. 25. Detalles: no se permite un descuento que deje la línea en S/ 0.00; motivo SUNAT `06` solo si se devuelve toda la venta de una vez; el reembolso por falla va en efectivo o por un medio con que se pagó la venta; el valor unitario sale de la base exacta (como en compras); la aprobación guarda el total final de la línea.

Sexta ronda (2026-11-22), al aprobar el plan de la entrega C1 (los puntos 26 y 27 están en la B3): 28. **Sesión del POS:** en un navegador vinculado a una caja, toda la sesión es del POS y vence a los 15 minutos sin uso, aunque se entre a otras pantallas del ERP. Si el admin vincula su propia laptop, esa laptop pasa a ser una caja; para volver a las 2 horas, la desvincula. 29. **Tienda activa:** es el filtro por defecto en las pantallas que ya filtran por tienda o almacén (Stock, Valorización y Recepciones); se puede cambiar a mano en cada una. Las pantallas nuevas del POS y los reportes la usarán cuando existan.
Séptima ronda (2026-11-22), al aprobar el plan de la entrega C2: 30. **C2 en tres entregas** (C2a, C2b, C2c; sección 16). La pantalla **«Por aprobar»** (sección 12, punto 11) entra en la C2b: sin ella, la venta bajo costo no se aprueba desde el celular del admin. 31. **Texto de la política en el ticket:** por ahora, un resumen de la sección 9 marcado como borrador; el definitivo, con el contador antes del piloto (pregunta 13).
Octava ronda (2026-11-22), al aprobar el plan de la entrega C2b: 32. **Una aprobación para varias líneas:** con el PIN o con la solicitud remota se aprueban de una vez todas las líneas que lo necesitan (lo normal con el descuento sobre el total). El PIN se verifica una sola vez (un PIN errado es un intento, no uno por línea) y se guarda todo o nada. 33. **Una solicitud en «Por aprobar»** son las filas de `aprobacion` que la caja pidió juntas: misma caja, misma persona y mismo instante (se guardan en una transacción). Se ven en una tarjeta y se responden juntas. Sin migración nueva. 34. **Quién aprueba con PIN se elige de una lista** (encargadas de la tienda y admins, activos y con PIN, sin quien vende) y luego escribe su PIN. 35. **Atajos:** **F3** descuento de la línea marcada y **F6** descuento sobre el total, además de F2, F4 y Esc. 36. **«Por aprobar»** va en el menú del ERP debajo de «Caja», sin contador de pendientes por ahora.
Novena ronda (2026-11-22), al aprobar el plan de la entrega C2c: 37. **Cliente con RUC:** al elegirlo, el comprobante pasa solo a **factura** y se puede volver a boleta. Con DNI, carné o pasaporte, siempre boleta. 38. **Un cliente que ya existe no se edita desde la caja:** si cambió su dirección o le falta, se corrige en el módulo de clientes (por ahora, el admin). El registro rápido pide la dirección a todo cliente con RUC. 39. **La nota de crédito la usa quien la traiga:** no tiene que ser el mismo cliente de la venta original (funciona como un vale de la tienda). Sigue valiendo solo en su tienda, entera y antes de vencer. 40. **El alta del cliente no lleva auditoría propia:** basta `created_by` (la regla de auditoría no incluye clientes). Por ser datos personales, va en «Revisión manual».
Décima ronda (2026-11-23), al aprobar el plan de la entrega C3: 41. **C3 en dos entregas:** C3a (ventas del turno: ticket de nuevo, anular y corregir el pago) y C3b (devolución y nota de crédito impresa). 42. **La devolución la aprueba la encargada con su PIN en la caja**, sin cerrar la sesión de la vendedora (como la anulación). Cambia el servicio de la B3, que hoy exige `ventas.devolver` a quien tiene la sesión: va en la C3b, con «Revisión manual». 43. **«Saldos de notas de crédito» y «Devoluciones»** (pantallas 12 y 13): después de la C4; no bloquean el piloto. 44. **El lector de la venta reconoce una nota de crédito:** un código con forma de comprobante (`B001-15`) se toma como nota para pagar, no como producto (C3b).
Undécima ronda (2026-11-23), al aprobar el plan de la entrega C4: 45. **C4 en dos entregas:** C4a (cerrar el turno con arqueo y el reporte de cierre impreso) y C4b («Turnos» en el ERP). 46. **Diferencia sin observación:** el cierre dice en qué medios hay diferencia («Hay una diferencia en Efectivo: cuenta de nuevo o anota qué pasó»), **sin el monto ni si falta o sobra**. Se puede contar de nuevo; el arqueo sigue siendo ciego. Después de cerrar se ve todo. 47. **El retiro a bóveda no es un movimiento de caja:** es lo contado en efectivo menos `fondo_queda`, y así sale en el reporte (un egreso del turno ensuciaría lo esperado). Si lo contado no alcanza para el fondo, el reporte lo dice; no pide observación por eso. 48. **La sesión se cierra con «Terminar»** en la pantalla de resultados del cierre (o a los 15 minutos sin uso), no en el instante de cerrar: así se ven las diferencias y se imprime el reporte. Con el turno cerrado ya no se vende. Ajusta la sección 10 y `acceso.md` sección 3. 49. **«Turnos»** en `/ventas/turnos`, en el menú debajo de «Por aprobar», con `reportes.ventas` (la encargada, solo su tienda). Desde ahí se vuelve a imprimir el reporte de cierre.
Duodécima ronda (2026-12-13), cambio aprobado por Andrés (ola 6, bloqueo del PIN por caja): 50. **El bloqueo del PIN cuenta por caja y por aprobador:** 5 errados bloquean el PIN de esa persona solo en esa caja; en otra caja, o desde «Por aprobar», sigue aprobando. Un acierto reinicia solo esa caja (sección 7). 51. **Fuera de una caja** («Quitar 2FA»), el ámbito es el del aprobador fuera de caja (caja nula). 52. **Aviso en el encabezado** del `admin` y de la encargada de esa tienda en cada bloqueo («5 PIN errados para Rosa en Caja 1, por Ana, 19:02»), con «Marcar como visto», y una fila de auditoría. 53. **Migración 0045** (`pin_intento`); las columnas viejas de `usuario` no se borran en esta entrega. 54. La decisión técnica queda en la ADR 0003 (sección «PIN de aprobación por caja»).
Quinta ronda (2026-11-15), al aprobar el plan de la entrega B3: 26. **Quién aprueba una anulación:** la pide quien cobra en la caja y la aprueba con su PIN otra persona con `ventas.aprobar` en esa tienda (la encargada, sin cerrar la sesión de la vendedora). Si cobró la encargada, aprueba otra encargada o el admin: nadie se aprueba a sí mismo (punto 6). En el piloto, con una sola encargada, sus anulaciones las aprueba el admin. 27. **Venta pagada con nota de crédito:** no se anula (la nota no se puede volver a usar). Se corrige con una devolución, que entrega una nota nueva por ese monto.

**Para tener presente:**

- Pregunta 13, con el contador antes del piloto: saldo de nota de crédito vencido, cambio de talla con nota de crédito + venta nueva y el texto de la política en el ticket.

**2026-12-30, reunión con el contador (pregunta 13, en parte; `reunion-contador.md`):** según Andrés, un cambio por un producto del mismo precio no pide documento, uno más caro pide nota de débito y uno más barato nota de crédito. **No se cambia nada todavía:** el ERP sigue con nota de crédito y venta nueva hasta que el contador confirme (CONT-1) y se aprueben los casos, porque el cambio también mueve stock. El saldo de nota vencido y el texto del ticket siguen sin respuesta.
