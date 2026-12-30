# Reunión con el contador: preguntas

Hoja para la reunión L2 (`roadmap-maestro.md` §5). Preparada el 2026-12-25 con 47 preguntas; el 2026-12-26 se redujo a las 12 que dependen del contador. Las demás están contestadas en `respuestas-contador.md`, con su fuente.

**Cómo usarla.** Cada pregunta trae lo que proponemos. Si está de acuerdo, basta con anotar «sí». El código entre paréntesis indica en qué documento está el detalle.

**La empresa en breve.** Artículos deportivos en Lima: 2 tiendas, un almacén central, ventas por chat (WhatsApp, Instagram y teléfono) y una tienda web en preparación. El sistema es propio y emite los comprobantes por medio de Nubefact. Todavía no emite comprobantes reales.

## Respuestas de la reunión (2026-12-30)

Contadas por Andrés después de la reunión; no hay nada por escrito del contador. Las preguntas de abajo son las que se prepararon antes, cuando se creía que el régimen era el General.

**Confirmado**

1. La SAC está en el **Régimen Especial de Renta (RER)**; la ficha RUC ya lo dice.
2. Se declara **todos los meses desde diciembre de 2026**, haya o no movimiento. Falta la fecha de vencimiento.
3. **Nubefact** lo activa la empresa; se le avisa al contador si hay algo que configurar.
4. **Cambio de un producto a pedido del cliente:** mismo precio, sin documento adicional; el nuevo cuesta más, nota de débito; cuesta menos, nota de crédito.
5. **Envío gratis:** sale en la boleta o factura como flete con costo 0, se pide comprobante al transportista y se emite guía de remisión remitente.
6. **Libros en el RER:** solo registro de compras y registro de ventas, en SUNAT, con los documentos que se van cargando.
7. **Asientos:** los registra el contador en su sistema. En el ERP quedan solo como información de cómo va la empresa.
8. **Recomienda** un cuadro de movimientos bancarios y de efectivo, cada uno con su comprobante; si no lo hay, se anota igual para ver cómo sustentarlo (`modulos/contabilidad.md` §11).

**Dudas que quedaron de la reunión (CONT-1 a CONT-4)**

Propuestas aprobadas por Andrés el 2026-12-30, después de leer las normas. **El contador aceptó las propuestas**, según contó Andrés el mismo día (no hay nada por escrito): CONT-1 y CONT-3 quedan cerradas sin cambios de código; CONT-2 pasa a spec (`modulos/facturacion.md` §14). **De CONT-4 falta la fecha exacta.**

- **CONT-1. Cambio de producto:** nota de crédito por el devuelto y comprobante nuevo por el que se lleva, sea más caro, más barato o del mismo precio. Es lo que hace el ERP. La nota de crédito cubre las devoluciones; la de débito es para recuperar gastos posteriores del vendedor o para aumentos en el valor de la operación (Reglamento de Comprobantes de Pago, RCP, art. 10, numerales 1.1 y 2.1). La excepción de no emitir nota que encontramos es la del cambio por garantía (art. 10, 1.8).
- **CONT-2. Flete gratis:** mostrarlo en el comprobante como servicio prestado gratuitamente, con el valor que habría tenido y sin sumarlo al total (RCP, art. 8, numeral 8). El código sería «Inafecto - Transferencia Gratuita» (20 de Nubefact): era lectura nuestra y el contador la aceptó. Casos aprobados por Andrés el 2026-12-30; sigue construirla y probarla en la demo.
- **CONT-3. Guía en envíos a clientes:** no depende de que el envío sea gratis. En la venta a consumidor final concertada por internet, teléfono o medios similares, la **boleta electrónica** sustenta el traslado, sin guía de remitente ni de transportista; con transporte público hay que darle al transportista la boleta impresa antes de salir (RCP, art. 21, numeral 3.2.6). Con **factura** sí hace falta guía de remitente (art. 18). Mientras sean pocas, se emiten a mano en SUNAT. La hoja de despacho solo muestra el número del comprobante: la boleta se imprime aparte.
- **CONT-4. Vencimiento de diciembre de 2026** (enero de 2027), por último dígito del RUC: 0, lunes 18; 1, martes 19; 2 y 3, miércoles 20; 4 y 5, jueves 21; 6 y 7, viernes 22; 8 y 9, lunes 25. Los registros de ventas y compras vencerían un día hábil antes. **Fechas de dos páginas que no son de SUNAT** y coinciden; la RS 281-2022 confirma que el cronograma va en días hábiles, pero no se pudo leer su anexo.

Fuentes (leídas el 2026-12-30): [RCP, capítulo III](https://www.sunat.gob.pe/legislacion/comprob/regla/capituloIII.pdf), [RCP, capítulo V](https://www.sunat.gob.pe/legislacion/comprob/regla/capituloV.pdf), [RS 281-2022](https://www.sunat.gob.pe/legislacion/superin/2022/281-2022.pdf), [cpesunat.com](https://cpesunat.com/cronograma-de-vencimientos-sunat-2027/) y [microapps.pe](https://microapps.pe/cronograma-sunat/).

**Lo que se le preguntó**

> 1. Si un cliente cambia un producto por otro, de igual o distinto precio, emitimos nota de crédito por el devuelto y un comprobante nuevo por el que se lleva, sin nota de débito (art. 10 del Reglamento de Comprobantes de Pago). ¿Está de acuerdo?
> 2. El envío gratis saldría en el comprobante como servicio prestado gratuitamente, con su valor referencial y sin sumar al total (art. 8.8). ¿Lo declaramos como inafecto, transferencia gratuita?
> 3. En ventas por web, WhatsApp, Instagram o teléfono a consumidor final, la boleta electrónica impresa sustenta el traslado, sin guía de remisión (art. 21, 3.2.6). Emitiríamos guía de remitente solo cuando la venta sea con factura. ¿Correcto?
> 4. ¿Qué día vence nuestra declaración de diciembre, y qué día los registros de ventas y compras?

**Sin responder** (de la hoja de abajo): vehículo de un familiar, saldo a favor vencido, tipo de cambio de los anticipos, planilla, programa contable y formato de importación.

## Qué llevar

- Ficha RUC: fecha de inicio de actividades, régimen y locales declarados.
- Ventas estimadas del año.
- A nombre de quién están el vehículo y las cuentas de Yape y Plin.
- Una idea de cuánto se compra sin factura.

## Urgente: antes de que venza la primera declaración

### 1. ¿Quién presenta la primera declaración y cómo pasamos al Régimen MYPE?

El RUC figura activo desde el 22 de diciembre de 2026, en el Régimen General. **Proponemos:** presentar en enero la declaración de diciembre, aunque no haya ventas, y pasar al Régimen MYPE con la declaración de enero de 2027, que se presenta en febrero (D. Leg. 1269, art. 8.1). ¿Está de acuerdo y qué días vencen las dos? (`respuestas-contador.md` A1)

### 2. ¿Quién hace el alta como emisor electrónico y qué código llevan las series sin local?

Falta afiliarse en SUNAT y designar a Nubefact. **Proponemos:** declarar el almacén y las tiendas como anexos, y que las series de chat y web usen el código del almacén central, desde donde se despacha. (`respuestas-contador.md` A2 y A3)

## Antes de vender

### 3. Si cambiamos una unidad fallada por otra igual en el mostrador, ¿hace falta guía de remisión?

El Reglamento de Comprobantes (art. 7, inciso 1.10) exime del comprobante, pero pide acreditar la devolución con una guía que cite la boleta original, «siempre que corresponda su emisión». El Informe 76-2014 de SUNAT también pide esa guía para que no haya IGV. ¿Aplica si el cliente trae el producto a la tienda, o prefiere nota de crédito más venta nueva? (`respuestas-contador.md` D4)

### 4. Si regalamos el envío, ¿debe aparecer como servicio gratuito?

Ejemplo: camiseta de S/ 59.90 con envío de S/ 11.80 regalado por un cupón. **Proponemos:** no mostrarlo, porque es una condición de la venta y el precio ya lo incluye. (`respuestas-contador.md` A11)

### 5. Si el vehículo es de un familiar, ¿el traslado es privado o público?

El reglamento llama privado al que usa unidades propias o en arrendamiento financiero. ¿Basta un contrato de préstamo o alquiler, o se declara como público? (`respuestas-contador.md` B1)

### 6. ¿Cómo controlamos lo comprado sin factura?

Ejemplo: 10 pelotas a S/ 23.60 sin comprobante. El sistema registra ese costo completo, pero entendemos que no se deduce del impuesto a la renta. **Proponemos:** entregarle un reporte mensual de compras sin sustento. ¿Qué datos necesita? (`respuestas-contador.md` C8)

### 7. Si un saldo a favor vence sin usarse, ¿qué pasa con el IGV?

Ejemplo: una nota de crédito de S/ 59.90 que el cliente nunca usó. La nota ya bajó el IGV, pero no se devolvió el dinero. **Proponemos:** dejarlo como deuda con el cliente y no pasarlo a ingreso. (`respuestas-contador.md` C12)

## Para programar la contabilidad

### 8. ¿Qué programa usa, en qué formato recibe los asientos y cuál es el primer periodo del SIRE?

**Proponemos:** el sistema genera los asientos desde el inicio de actividades del RUC y usted lleva los libros. En el SIRE, aceptar la propuesta de SUNAT cuando cuadre con el sistema. (`respuestas-contador.md` C1, C2 y C16)

### 9. ¿Está de acuerdo con el mapa de cuentas?

**Proponemos**, sobre el PCGE 2019:

- Venta neta de descuentos a la 7012, envío a la 7032 y devoluciones a la 7092.
- Costo de ventas a la 6912.
- Yape y Plin a la 1041; tarjeta e Izipay a la 103 hasta el abono.
- Pérdidas a la 659 y sobrantes a la 7599.
- Puntos de clientes: descuento al canjear, sin pasivo durante el año; se revisa en el cierre.

(`contabilidad.md` sección 4; `respuestas-contador.md` C3 a C6, C9 y C11)

### 10. Si la mercadería llega antes que la factura, ¿la registramos como factura no emitida?

**Proponemos:** al recibir, 6011 contra 4211 y 201 contra 6111. Al llegar la factura, 4211 y 40111 contra 4212. (`respuestas-contador.md` C7)

### 11. En una importación, ¿cada anticipo fija su propio tipo de cambio?

Ejemplo: compra de US$ 10,000, con US$ 3,000 adelantados a 3.70 y el resto a 3.80 en la fecha de la DUA. Según la CINIIF 22, el costo sería S/ 37,700 y no S/ 38,000. **Proponemos:** seguir la CINIIF 22. ¿Hay algún ajuste para el impuesto a la renta? (`respuestas-contador.md` D6)

## Personal

### 12. ¿Qué necesita para la planilla y qué día?

**Proponemos:** entregarle el día 5 la asistencia, los feriados, todos los minutos extra y las comisiones, que se pagan como remuneración. ¿Está bien descontar el refrigerio cuando el trabajador no lo marcó? (`respuestas-contador.md` E1 a E4)

## Después de la reunión

1. Pasar cada respuesta a su documento, con fecha, en la sección «Revisión».
2. Si una respuesta cambia algo ya programado (3, 4, 11 y 12), abrir una entrega aparte con sus casos.
3. Con 8 a 10 respondidas, cerrar la spec `contabilidad.md` y aprobar sus casos.
4. Llevar a un abogado: plazo de garantía por producto, vencimiento del saldo a favor, productos que el cliente no recoge y términos de los puntos.
