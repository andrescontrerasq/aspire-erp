# Módulo: POS y caja por turno (venta, descuentos, cobro, devoluciones y arqueo)

**Estado:** borrador para revisión (2026-11-14). No se programa nada hasta que Andrés lo apruebe.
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

## 3. Caja del equipo y tienda activa
- **Vincular el equipo:** el `admin` (o la encargada en su tienda) abre «Vincular este equipo» en la laptop de caja y elige la caja. El servidor guarda un **token aleatorio** (con hash) y el navegador lo recibe en una cookie `HttpOnly` de larga duración. Sin ese token, nadie puede abrir turno ni vender desde ese navegador: así no se vende desde la casa ni desde un celular cualquiera.
- Un equipo se puede **desvincular** desde Maestros → Cajas (por ejemplo, si se pierde la laptop). Queda en auditoría.
- **Tienda activa del POS:** la del local de la caja vinculada. El servidor la saca del token, nunca de lo que mande el formulario.
- **Tienda activa del ERP:** quien tiene más de un local (`admin`, `operaciones` o una encargada de dos tiendas) elige la tienda en un selector arriba; filtra las pantallas por defecto, pero **no es un permiso**: la autorización sigue siendo rol × local del recurso.
- Las pantallas del POS usan el contexto de sesión `pos` (15 minutos de inactividad, `acceso.md` sección 3). Si la sesión expira a la mitad de una venta, el carrito se conserva en la pantalla y se pide volver a ingresar.

## 4. Turno de caja
- **Abrir:** quien tiene `caja.abrir_cerrar` en la tienda (encargada o admin), en un equipo vinculado a esa caja. Se declara el **fondo inicial** en efectivo (se propone el que quedó al cerrar el turno anterior). Una caja no puede tener dos turnos abiertos (índice único parcial).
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

### Precios en múltiplos de S/ 0.10 (cambio al catálogo, por aprobar)
- Para que ningún total termine en céntimos sueltos, los precios de las listas (base, escalas y listas por cliente) deben ser múltiplos de S/ 0.10 (S/ 59.90 sí; S/ 59.95 no). Es una validación nueva en `validarEscalas` y en la carga por Excel (`catalogo.md`, sección 4), pregunta 11.
- Con eso, toda venta suma un múltiplo de S/ 0.10 y el efectivo cuadra sin redondeo en el cobro.

### Descuento manual con tope por rol
- `politica_descuento` guarda el tope por rol en porcentaje del bruto de la línea. Propuesta inicial (pregunta 1): **vendedora 5 %, encargada 15 %, admin sin tope**.
- Hasta el tope, la vendedora lo da con un **motivo** de una lista corta (cliente frecuente, producto con falla, ajuste de precio, otro con texto).
- **Sobre el tope:** aparece «Requiere aprobación»; la encargada escribe su PIN en esa misma pantalla (sin iniciar sesión). Se registra la `aprobacion` (`descuento_sobre_tope`) y la línea guarda `descuento_autorizado_por`. Una encargada puede aprobar hasta su propio tope; por encima, solo `admin`.
- El tope se mide sobre cada línea, con el descuento real (después del redondeo hacia arriba del total). El descuento es por línea (no hay descuento sobre el total en V1: pregunta 2).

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
- Medios: `efectivo`, `yape`, `plin`, `tarjeta`, `transferencia`. Se puede pagar con varios (por ejemplo S/ 50 en efectivo y el resto con Yape).
- **Efectivo:** se escribe lo recibido y el POS calcula el vuelto. Botones rápidos de billetes (S/ 20, 50, 100, 200).
- **Los demás:** número de operación obligatorio (para conciliar). En tarjeta, el número del voucher del POS del banco.
- La suma de los pagos debe ser exactamente el total (el vuelto solo sale del efectivo).
- **Sin redondeo en el cobro:** como los precios y los totales con descuento son múltiplos de S/ 0.10 (sección 5), el total de la venta ya se puede pagar con las monedas que circulan. El comprobante y el arqueo usan el mismo monto.
- Al cobrar se imprime el ticket en la ticketera térmica de 80 mm (impresión del navegador, como las etiquetas).
- **Corregir el medio de pago** de una venta del turno abierto (se marcó Yape y pagó en efectivo): la encargada con su PIN, con motivo y en auditoría. No cambia el comprobante: el medio de pago no va en él.

## 7. Aprobaciones con PIN
- El PIN (6 dígitos, `acceso.md` sección 5) se escribe en la pantalla de la caja, sin cerrar la sesión de la vendedora.
- El servidor verifica: rol y local de quien aprueba (`ventas.aprobar` en esa tienda o `ventas.aprobar_bajo_costo`), que no sea quien pide (una encargada que vende no se aprueba a sí misma: pregunta 6) y el PIN.
- **5 PIN erróneos seguidos bloquean el PIN de esa persona 15 minutos**, con auditoría (pendiente del paso 3; las columnas ya existen).
- Cada aprobación queda en `aprobacion` con tipo, quién pidió, quién aprobó, motivo y venta.

## 8. Anulación de una venta
- Para errores (se cobró lo que no era): solo ventas del **turno abierto y del mismo día**, con PIN de la encargada y motivo.
- El stock vuelve con un movimiento `ingreso_devolucion` al costo de la venta; los pagos salen del esperado del arqueo; la venta queda `anulada`.
- El comprobante se da **de baja** en el paso 8 (boleta: en el resumen diario; factura: comunicación de baja). Hasta entonces queda marcado para dar de baja.
- Después del día o con el turno cerrado, ya no se anula: se hace una devolución con nota de crédito.

## 9. Devolución
- La registra quien tiene `ventas.devolver` (encargada o admin) en la tienda de la venta. Se busca la venta por número de comprobante o escaneando el ticket.
- Parcial o total: por línea y cantidad, nunca más de lo vendido menos lo ya devuelto.
- **Costo:** el stock reingresa (`ingreso_devolucion`) al **costo unitario de la línea de venta original**, no al promedio de hoy. Así la devolución deshace exactamente la venta y el margen queda bien. Esto **reemplaza** para las devoluciones la regla general de `inventario.md` sección 4 («ingreso sin documento de costo al promedio vigente»): aquí sí hay documento de costo, la venta. Ejemplo: se vendió a costo S/ 20.00, hoy el promedio es S/ 25.00; vuelve a S/ 20.00 y el promedio se recalcula con ese costo.
- **Producto fallado:** se devuelve igual y luego se saca con un ajuste `dañado` (así el reingreso y la merma quedan separados).
- **Reembolso:** en efectivo desde el turno abierto (egreso del arqueo) o por el mismo medio de la venta (Yape, tarjeta), con su número de operación. Ver pregunta 7 para cambios de talla.
- Genera una **nota de crédito** (`07`) sobre el comprobante original, con motivo SUNAT `06` (devolución total) o `07` (devolución por ítem), serie de la caja y correlativo en la misma transacción.
- Plazo: propuesta de **30 días** desde la venta (pregunta 8).

## 10. Cierre y arqueo
- **Arqueo ciego:** la encargada escribe lo contado por cada medio **sin ver lo esperado** (práctica de retail: si ve el número, tiende a cuadrarlo). Después de guardar, ve la diferencia.
- **Esperado** (función pura de `core`, con TDD):
  - Efectivo: fondo inicial + ventas en efectivo (descontado el vuelto) + ingresos − egresos − reembolsos en efectivo − ventas anuladas en efectivo.
  - Yape, Plin, tarjeta, transferencia: la suma de las ventas por ese medio menos reembolsos y anuladas. Lo «contado» sale del reporte del día de cada app o del cierre del POS del banco.
- Toda diferencia distinta de cero pide **observación**. No se bloquea el cierre: la diferencia se registra, no se esconde.
- Al cerrar se cierra la sesión del POS en ese equipo (`acceso.md` sección 3) y se imprime el **reporte de cierre** (ticket): fondo, ventas por medio, movimientos, esperado, contado y diferencias.
- El efectivo que queda para el siguiente turno se declara como **fondo que queda**; el resto, retiro a bóveda.

## 11. Permisos (matriz aprobada en `acceso.md`, sin cambios)
| Acción | Uso en este módulo |
|---|---|
| `caja.abrir_cerrar` | Abrir y cerrar turno, arqueo. Vincular el equipo de su tienda. |
| `caja.movimientos` | Retiros, pagos menores e ingresos de sencillo. |
| `ventas.vender` | Carrito, cliente, cobro. |
| `clientes.gestionar` | Registro rápido del cliente al vender. |
| `ventas.aprobar` | PIN para descuento sobre tope (hasta su tope), anulación y corrección del medio de pago. |
| `ventas.aprobar_bajo_costo` | Venta bajo costo: desde «Por aprobar» en el ERP o con PIN en la caja. |
| `ventas.devolver` | Devoluciones con nota de crédito. |
| `comprobantes.ver` | Ver ventas y comprobantes de su tienda (la vendedora, las de su turno). |
| `reportes.ventas` | Ventas por día y turnos (sin costos). |

Nadie ve el costo en el POS. `operaciones`, `contador`, `compras` y `gerente` no venden.

## 12. Pantallas
1. **Vincular este equipo** (y desvincular desde Maestros → Cajas).
2. **Abrir turno:** fondo inicial.
3. **Vender:** carrito a pantalla completa, foco siempre en el campo del lector, atajos de teclado (F2 cliente, F4 cobrar, Esc cancelar línea). Pensada para la laptop de caja, no para celular.
4. **Cobrar:** medios, vuelto, imprimir ticket.
5. **Ventas del turno:** lista, ticket de nuevo, anular, corregir medio de pago.
6. **Movimientos de caja.**
7. **Devolución:** buscar venta, elegir líneas, reembolso, nota de crédito.
8. **Cerrar turno:** arqueo ciego, diferencias y reporte de cierre.
9. **Turnos** (ERP): lista por tienda y fecha con sus arqueos y diferencias.
10. **Selector de tienda activa** en la barra del ERP.
11. **Por aprobar** (ERP, admin; usable en celular): ventas bajo costo esperando respuesta.

## 13. Pruebas
**Unitarias (TDD, se aprueban antes del código):**
- Montos de línea con IGV incluido: totales que no dividen exacto (S/ 12.90 × 3, S/ 59.90 × 7), con descuento en monto y en porcentaje; suma de líneas frente al total de la venta; línea exonerada.
- Redondeo hacia arriba del total con descuento: 34.83 → 34.90; 34.80 sin cambio; 34.81 → 34.90; descuento en monto S/ 3.87 → se aplica S/ 3.80; un descuento menor a S/ 0.10 no cambia el total.
- Precios de lista: S/ 59.90 aceptado; S/ 59.95 y S/ 59.99 rechazados.
- Escalas en el límite: 5, 6, 11 y 12 unidades del mismo SKU; 6 unidades repartidas en dos tallas (no activan la escala).
- Descuento en el tope exacto y un céntimo por encima, por rol; encargada que aprueba sobre su propio tope (rechazado).
- Venta bajo costo: valor sin IGV igual al costo (permitida) y un céntimo por debajo (requiere admin). Aprobación que deja de valer al cambiar la cantidad, el precio o el cliente; solicitud vencida a los 10 minutos; encargada que intenta aprobarla (rechazada).
- Vendedora que atendió: por defecto quien cobra; otra vendedora de la tienda (permitida); un usuario de otra tienda, inactivo o sin `ventas.vender` (rechazado).
- Boleta en S/ 699.99 y S/ 700.00 sin documento; factura sin RUC válido o sin dirección.
- Pagos: suma exacta, de más en efectivo (vuelto), de más con Yape (rechazado), sin número de operación (rechazado).
- Devolución: parcial, total, segunda parcial que completa, más de lo vendido (rechazada), fuera de plazo (rechazada); costo de reingreso = costo de la venta original.
- Arqueo esperado con diferencia en cada medio de pago, con movimientos, reembolsos y una anulación.
- PIN: correcto, erróneo, quinto erróneo que bloquea, bloqueado aunque ahora sea el correcto, desbloqueo a los 15 minutos.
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
- Devolución parcial con nota de crédito y reembolso en efectivo.
- Cierre con arqueo ciego y una diferencia en efectivo.
- La vendedora no abre ni cierra caja, no devuelve ni ve costos, ni por URL; desde un navegador sin vincular no se vende.

## 14. Cambios al modelo de datos
Propuestos (nueva versión de `docs/modelo-datos.md` y migraciones nuevas):
- **Nueva `equipo_caja`:** `caja_id`, `token_hash`, `nombre` (por ejemplo «Laptop mostrador»), `vinculado_por`, `vinculado_en`, `desvinculado_en`. Un token vigente por equipo.
- **`turno_caja`:** `fondo_queda` (lo que se deja al cerrar).
- **`venta`:** `numero` no hace falta (la identifica su comprobante); se agrega `tipo_comprobante` (`01` | `03`). `vendedora_id` (quién atendió) puede ser distinta de `created_by` (quién cobró). Estado `anulada` con `anulada_por`, `anulada_en` y `motivo_anulacion`.
- **`venta_pago`:** si se aprueba la pregunta 7, medio `nota_credito` con `comprobante_id` de la nota.
- **`venta_linea`:** `descuento_motivo` como código de una lista corta más texto libre.
- **`aprobacion`:** tipos `correccion_pago` y `devolucion` además de los existentes. Para la aprobación remota: `estado` (`pendiente` → `aprobada` | `rechazada` | `vencida`), `vence_en`, `caja_id`, `respondida_en`, `canal` (`pin` | `remota`) y lo aprobado (`sku_id`, `cantidad`, `precio_unitario`, `cliente_id`), para que solo valga para esa línea.
- **`precio`:** `CHECK` de múltiplo de S/ 0.10 (si se aprueba la pregunta 11), en una migración nueva, después de revisar que ningún precio vigente lo incumpla.
- **`movimiento_kardex`:** llaves `venta_linea_id` y `devolucion_linea_id`; el `CHECK` de un solo origen pasa a contar cinco.
- **`devolucion_linea`:** `costo_unitario` copiado de la línea de venta (lo que reingresa), y una restricción que impide devolver más de lo vendido.
- **`comprobante` y `comprobante_linea`:** se crean en este paso (sección 10 del modelo), con `estado_sunat = 'pendiente'` y marca `por_dar_de_baja`. El envío llega en el paso 8.
- **`cliente`** y **`politica_descuento`:** como están en el modelo. Seed: cliente «VARIOS» y los topes aprobados.
- **`auditoria.registro`:** entidades nuevas (turno, movimiento de caja, arqueo, venta anulada, aprobación, equipo).

## 15. Preguntas para Andrés
1. **Topes de descuento:** ¿vendedora 5 %, encargada 15 % y admin sin tope? Ejemplo: una camiseta de S/ 59.90 con 5 % queda en S/ 56.90; si la vendedora quiere dejarla en S/ 50.00 (16.5 %), necesita el PIN de la encargada, y como pasa su 15 %, el de Andrés.
2. **Descuento sobre el total** («te lo dejo en S/ 200 redondo» por tres prendas): ¿hace falta en V1? Si sí, propongo repartirlo entre las líneas en proporción a su monto, porque el comprobante y el margen van por línea.
3. ~~Quién cobra y quién atendió~~: respondida (revisión, punto 1).
4. ~~Venta bajo costo~~: respondida (revisión, punto 2).
5. ~~Redondeo del efectivo~~: respondida (revisión, punto 3).
6. **Encargada que vende:** si la encargada da un descuento sobre el tope de la vendedora en su propia venta, ¿basta su tope o necesita a otra persona? Propongo que use su propio tope sin PIN y, por encima, `admin`.
7. **Cambio de talla** (muy común en ropa): propongo devolución con nota de crédito + venta nueva pagada con esa nota (medio `nota_credito`), y el cliente paga o recibe la diferencia. Confirmar con el contador.
8. **Plazo de devolución:** ¿30 días? ¿Se devuelve dinero o solo se cambia? Algunas tiendas no devuelven dinero, solo cambian; eso debería decirse en el ticket.
9. **Vincular equipos:** ¿lo hace solo Andrés o también la encargada en su tienda?
10. **Fondo inicial:** ¿hay un monto fijo de sencillo (por ejemplo S/ 200) o varía?
11. **Precios en múltiplos de S/ 0.10** (sale del punto 3): ¿se obliga en el catálogo? Si un precio pudiera ser S/ 59.95, una venta sin descuento volvería a dejar céntimos sueltos. Propongo rechazarlo al guardar el precio y en la carga por Excel. Cambia `catalogo.md`, que ya está aprobado: por eso se pide.

## 16. Entregas
- **A:** reglas puras en `core` (montos de venta con IGV incluido y descuento, tope, bajo costo, tipo de comprobante y cliente, pagos y redondeo, devolución, arqueo esperado, PIN con bloqueo), con TDD.
- **B1:** migraciones (cliente, política de descuento, equipo, turno, movimientos, arqueo, venta, pagos, aprobación, devolución, comprobante) y seed. **B2:** servicios de turno, venta (con kardex y correlativo) y aprobaciones, con integración. **B3:** anulación y devolución con nota de crédito.
- **C1:** vincular equipo, abrir turno, movimientos y selector de tienda activa. **C2:** pantalla de venta y cobro con ticket. **C3:** ventas del turno, anulación y devolución. **C4:** cierre con arqueo y consulta de turnos.

## 17. Revisión
Primera ronda (2026-11-15), respuestas de Andrés:
1. **Quién atendió y quién cobra:** hoy la que atiende también cobra, pero a veces una persona atiende y otra cobra, y a futuro serán dos. **Se deja listo desde ya:** la venta guarda las dos (sección 4).
2. **Venta bajo costo:** **se aprueba desde el celular** del admin, en «Por aprobar» del ERP, mientras la caja espera; el PIN en la caja queda para cuando está en la tienda (sección 5).
3. **Redondeo:** en lugar de redondear el efectivo, **el total con descuento se redondea hacia arriba a S/ 0.10** (S/ 34.83 → S/ 34.90). El redondeo favorece a la tienda y el descuento real queda un poco menor que el pedido (sección 5). Se elimina el redondeo en el cobro.
