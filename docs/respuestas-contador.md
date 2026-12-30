# Respuestas contables y tributarias (propuesta)

Preparada el 2026-12-26. Responde las 47 preguntas que estaban repartidas en las specs, para llevar al contador solo las que dependen de él (`reunion-contador.md`).

**Qué es y qué no es.** La preparó Claude leyendo las normas. No la firma un contador colegiado y no reemplaza su opinión. **Nada de aquí es una decisión aprobada:** pasa a cada spec cuando Andrés o el contador lo confirmen, con fecha.

**Qué tan segura es cada respuesta:**

- **Norma:** leí el texto oficial, enlazado al final.
- **Criterio:** es una interpretación o una práctica razonable; la norma no lo dice con esas palabras.
- **Sin verificar:** no pude abrir la fuente oficial. No usarla sin confirmarla.

## Lo que hay que atender primero

1. **El régimen se elige con la primera declaración, y vence en enero (A1).** Quien inicia actividades entra al Régimen MYPE «únicamente» con la declaración mensual del mes de inicio que figura en el RUC, presentada dentro del vencimiento. Si ese mes es diciembre de 2026, vence en la segunda mitad de enero de 2027 según el último dígito del RUC (fechas de portales privados, no de SUNAT: confirmarlas). Se presenta aunque no haya ventas. **La empresa figura en el Régimen General (Andrés, 2026-12-27):** el paso al MYPE sería con la declaración de enero de 2027, que se presenta en febrero. La de diciembre se presenta igual, en enero.
2. **El cambio por garantía sin comprobante tiene condiciones que hoy no cumplimos del todo (D4).** La norma pide una guía de remisión que cite el comprobante original, cuando corresponda emitirla.
3. **Lo comprado sin factura no baja el impuesto a la renta (C8).** El costo de S/ 23.60 sirve para medir el margen, pero en principio no se deduce.
4. **El borrador contable tenía cuentas equivocadas.** En el PCGE vigente, 7011 y 6911 son de exportación y 704 es de subproductos. Ya se corrigió en `contabilidad.md`, que sigue en borrador.
5. **El plazo de 15 días no puede limitar las fallas de fábrica (A12).** Sirve para cambios por gusto o talla.

## A. Comprobantes

### A1. Régimen tributario · Norma

**Régimen MYPE Tributario (RMT)**, si los ingresos netos del año no pasan de 1,700 UIT (S/ 9,350,000 con la UIT 2026 de S/ 5,500) y no hay empresas vinculadas que sumadas lo superen. Con ingresos de hasta 300 UIT (S/ 1,650,000) se llevan tres libros: registro de ventas, registro de compras y libro diario de formato simplificado. [1]

**La empresa figura en el Régimen General** (Andrés, 2026-12-27). Por eso no entra por la vía del inicio de actividades, pero sí por el cambio de régimen: con la declaración de enero del año siguiente, si no superó el límite ni tiene las vinculaciones que lo impiden (art. 8.1). Sería la de enero de 2027, que se presenta en febrero.

**Va al contador:** sí, por el plazo.

### A2. Alta como emisor electrónico · Criterio

Orden propuesto: ficha RUC correcta (régimen y locales), clave SOL, alta en SUNAT con Nubefact como proveedor, series, y primer comprobante real. Quién hace el trámite se acuerda con el contador.

### A3. Locales y series · Norma para los locales, criterio para las series

El almacén y las dos tiendas se declaran como establecimientos anexos si no son el domicilio fiscal: el comprobante debe llevar la dirección del establecimiento donde está el punto de emisión. [2] Las ventas por chat y web no son un local. **Proponemos** que sus series usen el código del lugar desde donde se emite y despacha (el almacén central).

**Va al contador:** sí, para confirmar el código de esas series.

### A4. Plazo de envío · Norma

Factura y sus notas: el mismo día o hasta 3 días calendario después. Pasado ese plazo, lo enviado no tiene calidad de factura electrónica. [3] Para las boletas, la página de SUNAT indica también 3 días. El sistema envía al vender, así que estamos dentro. Si algo queda fuera de plazo, detener y avisar es lo correcto: no se debe cambiar la fecha para que pase.

### A5. Boletas: envío y baja · Norma para la baja

La boleta se da de baja con el resumen diario, marcada como anulada. Desde el 1 de enero de 2027 el plazo es de **7 días calendario contados desde el día siguiente a su generación**, ya no desde la respuesta de SUNAT. [3] [4] La baja es para un comprobante que no se entregó; si el cliente ya lo tiene, corresponde una nota de crédito.

**Sin verificar:** si el ticket «en proceso» puede salir sin QR. Es una pregunta para Nubefact, no para el contador.

### A6. Identificar al cliente · Norma

Es obligatorio cuando la boleta **supera** S/ 700.00, o si el cliente lo pide: nombres, tipo y número de documento. [2] El sistema lo pide desde S/ 700.00 exactos, un céntimo antes. No hace daño y no hay que cambiarlo.

### A7. Motivos de nota de crédito · Criterio

01, 06 y 07 cubren lo que el sistema hace hoy. La norma admite notas por anulación, descuento, bonificación y devolución. A un consumidor final el descuento se le da en la misma boleta, no después con una nota. [2] Desde 2027 cada nota modifica un solo comprobante. [4]

### A8. Cambio de talla · Criterio

Está bien como nota de crédito más venta nueva: hay una devolución y otra venta, y ambas quedan sustentadas. La regla especial del canje (D4) es para fallas, no para tallas.

### A9. Código de producto SUNAT · Criterio

No ponerlo. No está entre los datos mínimos que revisamos de la boleta. Un código equivocado es peor que ninguno: un blog advierte que desde 2027 se rechazarían los inválidos, algo que la página de cambios de SUNAT no menciona.

### A10. Bolsas plásticas · Norma

Si se entrega una bolsa plástica para llevar lo comprado, **sí corresponde**, aunque se regale: S/ 0.50 por bolsa, fuera de la base del IGV, con la cantidad y el total en el comprobante. La empresa lo cobra y lo declara cada mes. Además, la ley obliga a cobrar la bolsa a precio de mercado como mínimo. [5]

**Decisión de Andrés (2026-12-26):** habrá bolsas de plástico y de papel. El impuesto corresponde solo a las de plástico. El cambio en el sistema está propuesto en `modulos/bolsas.md`.

### A11. Envío regalado · Criterio, hay dos lecturas

- Si el envío es un servicio que se regala, la norma pide la leyenda «servicio prestado gratuitamente» y su valor. [2]
- Si el envío gratis es una condición de la venta, el precio de S/ 59.90 ya lo incluye y no hay nada que mostrar aparte.

**Proponemos** la segunda, que es lo que hace el sistema.

**2026-12-30:** en la reunión el contador pidió mostrarlo, así que la propuesta pasa a ser la primera (CONT-2, `reunion-contador.md`).

**Va al contador:** sí.

### A12. Ticket y política de cambios · Norma

Los 15 días sirven para cambios por talla o gusto, si se informan antes de la compra. **No sirven como límite para las fallas:** el cliente tiene derecho a reparación, cambio o devolución del dinero cuando el producto no sirve por un defecto, y la ley que leímos no fija ahí un número de días. [6]

**Texto propuesto:** «Cambios por talla o modelo: hasta 15 días, sin uso y con etiquetas. Las fallas de fábrica se atienden según la garantía del producto y la ley». El caso de garantía permite atender fuera de los 15 días, pero **solo si la marca o el producto tiene un plazo cargado**: sin plazo, el sistema rechaza el caso (GS-26 de `garantias.md`). Hay que cargar un plazo para todo lo que se vende.

### A13. Si el sistema falla · Norma para la contingencia, criterio para el respaldo

- **Sin sistema:** se usan comprobantes impresos por imprenta autorizada, con la leyenda de contingencia. Solo valen cuando la causa es ajena a la empresa, y se informan a SUNAT hasta el sétimo día calendario. Para empezar, el límite de impresión es de 100 formatos por tipo y por local. [7]
- **Respaldo restaurado:** los comprobantes que Nubefact ya emitió son válidos. Se vuelven a registrar con su mismo número y fecha, y la numeración sigue desde el último de Nubefact. Nunca se emiten otra vez.

**Proponemos** pedir un talonario de boletas y otro de facturas por tienda antes de abrir.

## B. Guías de remisión

### B1. Vehículo de un familiar · Norma con una duda

El transporte es **privado** solo con «unidades propias» o en arrendamiento financiero. El que presta un tercero es **público**. [8] Leído así, el auto de un familiar es transporte público. Hay un alivio: en autos (categoría M1) y motos (categoría L), si hay guía del remitente, no se exige la del transportista.

**Va al contador:** sí. La duda es si un préstamo o alquiler por escrito basta para llamarla unidad propia.

### B2. Auto propio sin datos del conductor · Norma y criterio

La norma tiene un indicador propio para vehículos de categoría M1 o L. [9] Que se omita el conductor es lo que valida Nubefact; no encontramos la frase exacta en la resolución. Mantener lo que hace el sistema.

### B3. Plazo de la guía · Norma

Se envía **antes de iniciar el traslado**. SUNAT solo habla de un «plazo prudencial» hasta el destino, sin número. [8] [9] Si no se sale ese día, dar de baja y emitir otra es lo correcto: la baja se permite mientras no empezó el traslado.

### B4. Número sin usar · Criterio

No debería ser un problema si queda registrado por qué no se usó. No encontramos una norma que lo prohíba.

### B5. Dos guías para un traslado · Norma

Se da de baja la que no viajó, porque ese traslado nunca empezó. Se hace en SUNAT Operaciones en Línea con la clave SOL. [9] La otra ya no se toca.

### B6. Talonario de guías · Norma

Está permitido, con autorización, serie nueva y la leyenda de contingencia. [9] **Proponemos no pedirlo al inicio:** si nada funciona, la mercadería espera. Se revisa si pasa más de una vez.

### B7. Conservación y sanción · Norma

Se guardan **5 años o el plazo de prescripción, el que sea mayor**; los 5 años se cuentan desde el 1 de enero siguiente al vencimiento de la declaración. **Proponemos** guardar todo 7 años, para tener margen. Trasladar sin guía se sanciona con **comiso de la mercadería o multa**. [10]

## C. Contabilidad

### C1. Dónde se llevan los libros · Criterio

En el programa del contador. El sistema genera los asientos y los exporta. Con ingresos de hasta 300 UIT bastan tres libros, y dos van por SIRE: no se justifica construir libros oficiales propios.

**Va al contador:** qué programa usa y qué formato necesita.

### C2. SIRE · Criterio

Aceptar la propuesta de SUNAT cuando cuadre con el sistema, y corregirla o reemplazarla cuando no. El sistema debe mostrar las diferencias. Un contribuyente nuevo queda obligado, según la página del SIRE, desde el tercer mes de adquirida la obligación: **confirmar el primer periodo**.

### C3. Descuentos · Norma y criterio

**Neto**, S/ 67.80, igual que el comprobante. Para renta, los descuentos restan del ingreso bruto. [11] La cuenta correcta es la **7012** (venta local), no la 7011.

### C4. Devoluciones · Norma

A la **7092** (mercaderías, venta local). La 709 existe para eso en el PCGE. [12]

### C5. Yape, Plin, tarjeta e Izipay · Norma y criterio

Yape y Plin a la 1041 **solo si la cuenta es de la empresa**. Tarjeta e Izipay a la 103 hasta el abono: el PCGE describe la 103 como fondos en movimiento, sin nombrar las tarjetas. [12]

Si el Yape está a nombre de una persona, lo correcto es **cambiarlo antes de abrir**: mezcla dinero personal con el de la empresa y complica probar los ingresos. Mientras tanto sería una cuenta por cobrar a esa persona, no una cuenta bancaria.

### C6. Efectivo · Criterio

Una subcuenta por caja y una bóveda por tienda, como proponíamos.

### C7. Recepción y factura · Criterio, cambia nuestra propuesta

Nuestra propuesta descuadra cuando la factura llega otro mes: el inventario sube sin que exista la compra. **Proponemos:**

- Al recibir: 6011 contra **4211** (no emitidas), y 201 contra 6111.
- Al llegar la factura: 4211 y 40111 contra 4212.
- Si la factura llega antes que la mercadería: 6011 y 40111 contra 4212, y la mercadería queda «por recibir» (28).

**Va al contador:** sí, porque cambia el borrador.

### C8. Compras sin factura · Norma

- **En el sistema:** S/ 23.60 es correcto. Es lo que costó, y no hay IGV que recuperar.
- **En el impuesto a la renta:** el costo debe estar sustentado con comprobantes de pago. [11] Sin comprobante, en principio no se deduce.
- **Con boleta:** solo se aceptan las emitidas por contribuyentes del Nuevo RUS, hasta el 6 % de las compras sustentadas en el registro de compras y con tope de 200 UIT. [13]

Ejemplo: 10 pelotas a S/ 23.60 sin factura, vendidas en S/ 400 sin IGV. La ganancia real es S/ 164, pero el impuesto se calcularía sobre S/ 400. Con la tasa de 10 %, se pagan S/ 40.00 en vez de S/ 16.40.

**Va al contador:** cómo llevar el control de lo no deducible.

### C9. Mermas, robos y diferencias · Norma para el sustento

Cuentas: 659 para pérdidas y 7599 para sobrantes. El sustento cambia según el caso: [13] [14] [15]

- **Merma:** informe técnico de un profesional independiente y colegiado, si SUNAT lo pide. En ropa y calzado casi no aplica: lo que falta en un conteo no es merma.
- **Producto malogrado (desmedro):** se destruye avisando a SUNAT al menos 2 días hábiles antes. Hasta 10 UIT de costo al año basta un informe; por encima, notario o juez de paz.
- **Robo:** denuncia policial dentro de 10 días hábiles para el IGV. Para renta, además, que el delito esté probado judicialmente o que sea inútil seguir la acción judicial.
- **Faltante sin explicación:** no deducible.

### C10. Gastos menores · Norma para movilidad

Sí a la lista corta. **Movilidad:** planilla firmada por el trabajador, con fecha, motivo, destino y monto, hasta 4 % de la remuneración mínima vital por día y por trabajador. [13] [14] **Útiles, limpieza y otros:** pedir siempre factura con el RUC de la empresa; una boleta común no sirve para deducir.

### C11. Puntos · Criterio

El canje como descuento en la misma boleta es correcto y es lo que pide la norma para consumidores finales. [2] En contabilidad, las normas NIIF tratan los puntos como un ingreso que se difiere hasta el canje. Con un valor cercano al 2 % de la venta, **proponemos** no registrar el pasivo durante el año y revisarlo en el cierre anual.

**Va al contador:** sí, junto con el resto del mapa de cuentas.

### C12. Saldo a favor vencido · Criterio, con riesgo

No pasarlo a ingreso en automático. La nota de crédito bajó el IGV, y la ley condiciona esa rebaja a que se devuelvan los bienes **y el dinero**. Si el saldo vence sin usarse, el cliente no recibió ninguno. Además, un vencimiento corto puede ser reclamado como abuso.

**Proponemos** mantenerlo en la 122.

**Va al contador:** sí, por el IGV. También al abogado, por el vencimiento.

### C13. Factura de un mes cerrado · Norma

Son dos cosas distintas:

- **IGV:** el comprobante puede anotarse después; anotarlo tarde no hace perder el crédito. [16] Se registra en el mes abierto.
- **Gasto o costo:** pertenece al año en que ocurrió, aunque se pague después. [17] Una factura de diciembre que llega en enero se incluye en el cierre de diciembre si aún no se presentó la declaración anual.

Nuestra propuesta (no dejarla entrar y que el contador decida) es correcta.

### C14. Cuenta sin configurar · Criterio

La venta no se detiene. Queda pendiente con aviso. Es una decisión del sistema: **la confirma Andrés**.

### C15. Asientos a mano · Criterio

No, si los libros los lleva el contador en su programa (C1).

### C16. Desde cuándo se contabiliza · Criterio

Desde el **inicio de actividades del RUC**, no desde el piloto. Las obligaciones empiezan ahí, y los gastos previos a abrir (alquiler, muebles, licencias) deben quedar registrados con su factura. El asiento de apertura necesita el inventario inicial con su sustento.

## D. Operaciones nuevas

### D1. Adelanto por personalizados · Norma

**Correcto como está.** El comprobante se emite al entregar o al cobrar, lo que ocurra primero, y el IGV nace por el monto recibido. [18] [14]

### D2. Comprobante final en S/ 0.00 · Criterio

Correcto: el IGV ya se pagó con el anticipo y el final lo descuenta. Falta probar con Nubefact que acepta el total en cero.

### D3. Costo del taller · Norma

Correcto: sin IGV si da factura, completo si no la da. Sin factura vale lo mismo que en C8: no se deduce.

### D4. Cambio por garantía · Norma, falta algo

No hace falta comprobante **si se cumplen todas estas condiciones**: [19] [20]

- El cambio responde a una garantía de calidad que la empresa ofrece a todos por igual.
- El producto es de la misma naturaleza y del mismo valor.
- La devolución se acredita con una **guía de remisión que cite el comprobante original**, «siempre que corresponda su emisión».

El sistema cumple lo segundo. Para lo primero falta una política de garantía escrita. Lo tercero no lo hace: el caso de garantía guarda la venta original, pero no emite guía.

**Va al contador:** si hace falta guía cuando el cliente trae el producto al mostrador y se lleva otro. Mientras tanto, la alternativa segura es nota de crédito más venta nueva.

### D5. Costo de importación · Norma

Correcto. La ley incluye flete, seguro, despacho, derechos de aduana y otros gastos necesarios, y excluye los intereses. [11] El IGV, el IPM y la percepción se recuperan, por eso no entran. Dejar fuera los gastos bancarios es lo prudente.

### D6. Tipo de cambio con anticipos · Norma contable, cambia lo programado

**Los anticipos sí fijan su propio tipo de cambio.** La CINIIF 22 dice que cada pago anticipado se convierte con el de su fecha. [21]

Ejemplo: FOB de US$ 10,000, con US$ 3,000 adelantados a 3.70 y el resto a 3.80 en la fecha de la DUA. El costo sería S/ 37,700, no los S/ 38,000 que calcula hoy el sistema.

**Va al contador:** sí. Si lo confirma, es un cambio con casos nuevos, antes de la primera importación real.

### D7. Diferencia al cerrar el costo · Criterio

Es razonable y conservador: S/ 135 al inventario y S/ 15 al costo de ventas. Hay un reparto más fino, pero la diferencia es pequeña. No hace falta consultarlo.

## E. Personal

### E1. Registro de asistencia · Fuente secundaria

Puede ser digital, el trabajador marca personalmente, debe impedir que se adultere y se conserva hasta 5 años. [22] El sistema cumple. **Cuidado con las correcciones:** la Corte Suprema, según El Peruano, no admite que el empleador modifique registros pasados a su criterio. Nuestra corrección agrega una marca y no borra la original; conviene que el trabajador la acepte.

### E2. Refrigerio · Criterio

Descontarlo sin que se marque es **un riesgo**: si el trabajador dice que atendió durante su almuerzo, la empresa no tiene cómo probar lo contrario. El sistema ya admite marcar la salida y el regreso. **Proponemos** pedir esa marca y dejar el descuento automático solo como respaldo. El mínimo de 45 minutos quedó **sin verificar** en la norma.

### E3. Feriados y horas extra · Fuente secundaria

Las dos primeras horas extra se pagan con 25 % más y las siguientes con 35 %. [23] **Cuidado con el mínimo de 30 minutos:** es una regla nuestra. El Excel debe mostrar también los minutos por debajo, para que el contador decida.

**Va al contador:** sí.

### E4. Cierre de asistencia y comisiones · Criterio

El día 5 es razonable. Las comisiones de un trabajador en planilla son remuneración y entran al cálculo de sus beneficios. La fecha se acuerda con quien haga la planilla.

## F. Para el abogado

- **Plazo de garantía:** la ley que leímos no fija un número de días por producto. Habla de garantía legal, explícita e implícita. [6] Conviene ofrecer un plazo por escrito.
- **Productos que el cliente no recoge** y **términos de los puntos:** siguen pendientes.
- **Vencimiento del saldo a favor:** se agrega (C12).

## Qué cambiaría en el sistema

Nada se programa hasta que se confirme.

| Tema | Cambio                                                                           | Depende de             |
| ---- | -------------------------------------------------------------------------------- | ---------------------- |
| D4   | Guía de remisión en el cambio por garantía, o nota de crédito más venta          | Contador               |
| D6   | Tipo de cambio propio para cada anticipo de importación                          | Contador               |
| C7   | Asientos de recepción con la 4211                                                | Contador               |
| C8   | Reporte de compras sin sustento tributario                                       | Contador               |
| E3   | Mostrar en el Excel los minutos extra por debajo de 30                           | Contador               |
| A12  | Texto de la política en el ticket y un plazo de garantía cargado para cada marca | Andrés                 |
| A10  | ICBPER en la caja (`modulos/bolsas.md`)                                          | Andrés aprueba la spec |

## Fuentes

1. [D. Leg. 1269, Régimen MYPE Tributario](https://www.sunat.gob.pe/legislacion/renta/rmt/dl1269.pdf), arts. 1, 3, 7, 8 y 11.
2. [Reglamento de Comprobantes de Pago, cap. III](https://www.sunat.gob.pe/legislacion/comprob/regla/capituloIII.pdf), arts. 8 y 10.
3. [R. S. 000048-2026/SUNAT](https://www.sunat.gob.pe/legislacion/superin/2026/000048-2026.pdf); su vigencia pasó al 1 de enero de 2027 por la [R. S. 000143-2026](https://www.sunat.gob.pe/legislacion/superin/2026/000143-2026.pdf).
4. [SUNAT, cambios para 2027](https://cpe.sunat.gob.pe/cambios-para-2027).
5. [Ley 30884, texto consolidado](https://leyes.congreso.gob.pe/Documentos/2016_2021/ADLP/Texto_Consolidado/30884-TXM.pdf), arts. 2 y 12.
6. [Ley 29571, Código de Protección y Defensa del Consumidor](https://perso.unifr.ch/derechopenal/assets/files/legislacion/l_20101207_03.pdf), arts. 20, 21 y 97. Es una copia del texto de 2010: puede no tener cambios posteriores.
7. [SUNAT, procedimiento de contingencia](https://cpe.sunat.gob.pe/informacion_general/procedimiento_contingencia).
8. [Reglamento de Comprobantes de Pago, cap. V](https://www.sunat.gob.pe/legislacion/comprob/regla/capituloV.pdf), arts. 17, 19 y 21.
9. [R. S. 000123-2022/SUNAT](https://www.sunat.gob.pe/legislacion/superin/2022/123-2022.pdf).
10. [Código Tributario](https://www.sunat.gob.pe/legislacion/codigo/textoCompleto-TUO-CT.pdf), art. 87 num. 7, y [Tabla I](https://www.sunat.gob.pe/legislacion/codigo/tablaI.pdf), art. 174.
11. [Ley del Impuesto a la Renta, cap. V](https://www.sunat.gob.pe/legislacion/renta/ley/capv.pdf), art. 20.
12. [PCGE modificado 2019](https://www.mef.gob.pe/contenidos/conta_publ/pcge/PCGE_2019.pdf). El PCGE 2026 rige desde 2028, según El Peruano.
13. [Ley del Impuesto a la Renta, cap. VI](https://www.sunat.gob.pe/legislacion/renta/ley/capvi.pdf), art. 37.
14. [Reglamento de la Ley del Impuesto a la Renta, cap. VI](https://www.sunat.gob.pe/legislacion/renta/regla/cap6.pdf), art. 21, y [Reglamento de la Ley del IGV](https://www.sunat.gob.pe/legislacion/igv/regla/cap2.pdf), arts. 2 y 3.
15. [Ley del IGV, cap. I](https://www.sunat.gob.pe/legislacion/igv/ley/capitul1.pdf), art. 3.
16. [Ley del IGV, cap. VI](https://www.sunat.gob.pe/legislacion/igv/ley/capitul6.htm), art. 19. La devolución de C12 está en el [cap. VII](https://www.sunat.gob.pe/legislacion/igv/ley/capitul7.htm), art. 26.
17. [Ley del Impuesto a la Renta, cap. VIII](https://www.sunat.gob.pe/legislacion/renta/ley/capviii.pdf), art. 57.
18. [Reglamento de Comprobantes de Pago, cap. I](https://www.sunat.gob.pe/legislacion/comprob/regla/capituloI.pdf), art. 5.
19. Reglamento de Comprobantes de Pago, art. 7, inciso 1.10.
20. [Informe 76-2014-SUNAT/5D0000](https://www.sunat.gob.pe/legislacion/oficios/2014/informe-oficios/i076-2014-5D0000.pdf).
21. [CINIIF 22](https://www.mef.gob.pe/contenidos/conta_publ/con_nor_co/oficializada/CINIIF22_2017_oficializada.pdf), párrafos 8 y 9.
22. D. S. 004-2006-TR, citado por [LP Derecho](https://lpderecho.pe/disposiciones-registro-control-asistencia-salida-regimen-laboral-privada-decreto-supremo-004-2006-tr/), y [El Peruano](https://www.elperuano.pe/noticia/289440-registro-de-asistencia-suprema-exige-resguardar-su-integridad).
23. [El Peruano, cálculo de horas extras](https://elperuano.pe/noticia/193404-precisan-modo-de-calcular-pago-de-horas-extras).
