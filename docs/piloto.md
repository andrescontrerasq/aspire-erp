# Guía del piloto: vender por chat y después abrir la tienda

Pasos para vender con el ERP y con boletas reales (L8 de `roadmap-maestro.md` §5). Escrita el 2026-12-30 y rehecha ese día por decisión de Andrés: **primero todo online (WhatsApp, Instagram y Facebook) para afinar el ERP; después las tiendas físicas.** Lo del servidor está en [`despliegue.md`](despliegue.md); aquí solo se dice cuándo hacerlo.

**Este repo es público:** claves, IP, RUC, nombres y teléfonos no se anotan aquí. Van en el gestor de contraseñas.

| Etapa                      | Qué se vende                                                                 | Secciones |
| -------------------------- | ---------------------------------------------------------------------------- | --------- |
| **1. Online**              | Pedidos por chat, cobrados por Yape o Plin y enviados con courier o motorizado | 1 a 8     |
| **2. Primera tienda física** | Venta en caja, cuando la etapa 1 esté estable                                | 9         |

No entran en ninguna de las dos la tienda web, los puntos (sus términos siguen en borrador) ni la guía de remisión desde el ERP.

> **Todavía no se puede empezar.** Faltan tres cosas en el ERP (sección 10). Sin la primera, el pedido se arma y la clienta paga, pero el pago no se puede confirmar.

## 1. Datos por completar

| Dato                                                                                       | Valor         |
| ------------------------------------------------------------------------------------------ | ------------- |
| Lugar de donde sale la mercadería: una de las tiendas o el almacén central (sección 2)     | Por decidir   |
| Código de establecimiento de ese lugar en la ficha RUC (4 dígitos)                         | Por completar |
| Código de establecimiento de «Ventas por chat» (lo dice el contador)                       | Por completar |
| Quién atiende los chats                                                                    | Por completar |
| Quién confirma los pagos. **Otra persona**, que vea los abonos en la cuenta de la empresa  | Por completar |
| Quién empaca y despacha                                                                    | Por completar |
| Números de Yape y Plin de la empresa (se escriben en el ERP, no aquí)                      | Tras el banco |
| Fecha del ensayo · fecha de la primera boleta real · fecha de apertura                     | Por completar |

Se necesitan **dos personas como mínimo**: quien arma un pedido nunca puede confirmar su pago. El despacho puede hacerlo el admin.

## 2. Antes de empezar

No se emite ninguna boleta real hasta marcar todo.

**Decidir de dónde sale la mercadería.** Recomendamos **una de las tiendas**, aunque todavía no venda con el ERP. Un pedido enviado solo se cambia o se devuelve en la caja de una tienda (`pedidos-mensaje.md` §14, decisión del 2026-11-30). Si todo sale del mismo lugar, ahí se despacha, se recoge y se cambia sin trasladar nada. Si sale del central, no hay dónde registrar un cambio hasta cargar una tienda.

**Banco (Andrés, desde el martes 5 de enero de 2027)**

- [ ] Cuenta de la empresa abierta.
- [ ] Preguntar al banco cómo tener **Yape o Plin a nombre de la empresa**. El chat solo cobra por esos dos medios: no acepta transferencia, tarjeta ni efectivo contra entrega. Cobrar en el Yape de una persona mezcla su dinero con el de la empresa (`respuestas-contador.md` C5).
- [ ] Que quien confirma los pagos pueda ver los abonos, sin prestarse claves.

**Trámites (Andrés)**

- [ ] El lugar de salida, declarado en el RUC con su código de establecimiento. **Va primero:** en el ERP ese código no se puede cambiar después de crear el local.
- [ ] Empresa afiliada en SUNAT como emisor electrónico, con Nubefact como PSE.
- [ ] Cuenta de producción de Nubefact activa, con su ruta y su token. Nubefact puede pedir documentos de prueba antes de activarla.
- [ ] Series del chat creadas en esa cuenta, una fila por tipo: factura `F003`, boleta `B003`, nota de crédito `F003` y nota de crédito `B003`. Las dos de nota de crédito se olvidan con facilidad: faltaron en la demo. Si habrá cambios en una tienda, también las cuatro de esa caja (sección 9).
- [ ] **Respuesta de Nubefact sobre el QR.** Pregunta para enviar: «En producción, ¿podemos entregar al cliente la boleta y su nota de crédito impresas con el QR y el hash que ustedes devuelven, antes de que SUNAT las acepte en el resumen diario?». Si dicen que no, se corrige el ticket antes de seguir.
- [ ] VPS, bucket de respaldos (`despliegue.md` §2 y §3) y bucket de fotos. No hacen falta Resend ni Izipay: `CORREO=archivo` y `PASARELA=ninguna`.
- [ ] **IP fija en cada lugar donde se trabaje.** El ERP solo abre desde las IP permitidas. Quien atienda desde su casa o con datos del celular verá «Acceso restringido».

**Preguntas para el contador**

- [ ] ¿«Ventas por chat» se declara como establecimiento en el RUC, y con qué código? El ERP exige uno que no use otro local, pero no lo envía en las boletas ni en las facturas.
- [ ] Una factura enviada necesita guía de remisión. Mientras sean pocas, se hace en el portal de SUNAT con la clave SOL. La boleta impresa basta para el envío a un consumidor final.

**Servidor**

- [ ] ERP instalado (`despliegue.md` §4), con `NUBEFACT_MODO=demo`, la ruta y el token **de la cuenta demo**, y `FACTURACION_DESDE` con la fecha de hoy.
- [ ] `GUIA_REMISION_DESDE` vacía.
- [ ] Respaldo restaurado en otro servidor limpio (`despliegue.md` §4, paso 11).
- [ ] Lista de `despliegue.md` §9 revisada en el VPS real.

**Equipos**

- [ ] Cada computadora de trabajo abre el ERP. Un celular con datos móviles ve «Acceso restringido».
- [ ] La impresora imprime la hoja de despacho en A4 y la boleta en 80 mm, con un QR que se lee con el celular.

## 3. Carga inicial

En este orden. Lo hace el admin, salvo lo que dice otra cosa.

1. **Entrar como admin.** El primer admin se creó al instalar. En su primer ingreso el ERP pide configurar el doble factor con una app autenticadora. Guarda los 10 códigos de respaldo fuera del celular.
2. **Empresa** (Administración → Empresa): RUC, razón social, dirección fiscal y ubigeo, iguales a la ficha RUC. Más abajo, **los números de Yape y Plin** y «Guardar cuentas»: salen en el mensaje que se le copia a la clienta. Sin al menos uno, ningún pedido se puede enviar a pago.
3. **Locales** (Administración → Locales): crea el lugar de donde sale la mercadería, con su código de establecimiento. Nace con su almacén «Principal».
4. **Ventas por chat y sus series** (Administración → Locales): _pendiente de programar, sección 10._ Se crea el local «Ventas por chat» con las cuatro series de la sección 2, idénticas a las de Nubefact.
5. **Usuarios** (Administración → Usuarios → Nuevo usuario): una cuenta por persona, nunca compartida.

   | Quién                | Rol             | Qué hace                                                                           |
   | -------------------- | --------------- | ---------------------------------------------------------------------------------- |
   | Quien atiende chats  | `ventas_online` | Arma pedidos y ve solo los suyos. No ve costos ni cambia precios                   |
   | Quien ve los abonos  | `gerente`       | Confirma pagos y cancela pedidos pagados. Configura doble factor al entrar         |
   | Quien empaca         | `operaciones`   | Despacha, abre y cierra el inventario. Otra persona lo aprueba                     |
   | Contador             | `contador`      | Configura doble factor al entrar. **Entra solo desde una IP permitida**            |

   Cada persona cambia su contraseña la primera vez que entra. Un descuento sobre el tope lo aprueba una encargada o el admin, desde su propia computadora.
6. **Categorías y marcas** (Catálogo → Categorías y tallas): empiezan vacías y el Excel no las crea. Las tallas, los colores y la lista base ya vienen.
7. **Productos** (Catálogo → Productos → Importar desde Excel): descarga la plantilla **después** del paso 6, porque su hoja «Ayuda» trae las categorías y marcas que existen. Una fila por talla y color. Empieza con 30 a 80 SKU. Los precios incluyen IGV y van en múltiplos de S/ 0.10. Un código de barras vacío se genera solo.
8. **Inventario inicial:**
   1. Operaciones abre la toma (Inventario → Tomas de inventario): almacén de salida, tipo «Inicial», una zona por línea.
   2. Se cuenta escaneando o escribiendo el código y se pulsa «Terminé esta zona». Después ya no se puede sumar en esa zona.
   3. Operaciones pulsa «Cerrar conteo» y luego «Poner costos». El costo va **sin IGV** si hubo factura (S/ 35.40 pagados son S/ 30.00) y completo si se compró sin factura. Si no se sabe, uno aproximado con la casilla «Estimado».
   4. **El admin** abre el ajuste que se generó y lo aprueba. Recién ahí hay stock.

   **Lo que se vende por chat no se vende a la vez sin el ERP.** Si la tienda sigue vendiendo con talonario, separa la mercadería del chat y cuenta solo esa.
9. **Envíos** (Administración → Envíos): zonas y tarifas. Es opcional: sin tarifa, quien atiende escribe el costo a mano.
10. **Banco y efectivo** (Análisis → Banco y efectivo → Cuentas y medios de cobro): crea la cuenta del banco con su saldo inicial y elige a qué cuenta llegan Yape y Plin. Sin eso, los cobros no suman en ninguna cuenta.

## 4. Ensayo, sin boletas reales

Las ventas no se borran nunca. Por eso se guarda la base antes de ensayar y se vuelve a ella después: así no queda ninguna venta de mentira y la primera boleta real es la `B003-1`.

1. Con la carga inicial terminada, haz un respaldo y **anota su nombre** (`diario/aspire-….dump.age`):
   ```bash
   aspire run --rm respaldo
   ```
2. Ensaya con `NUBEFACT_MODO=demo`, sin mover dinero, con todas las personas que van a trabajar:

   - [ ] Un pedido por cada red, desde que escribe la clienta hasta el despacho.
   - [ ] Boleta con DNI (obligatorio desde S/ 700.00) y factura con RUC.
   - [ ] Un pedido que nadie paga: a las 3 horas vence y libera el stock.
   - [ ] Un pago que llega tarde: «Reabrir y confirmar».
   - [ ] Un monto que no coincide: el ERP no lo confirma.
   - [ ] Quien armó el pedido entra a verlo: no debe tener el botón de confirmar.
   - [ ] Un descuento sobre el tope, aprobado por otra persona.
   - [ ] Un pedido pagado que se cancela antes de salir, con su nota de crédito.
   - [ ] Leer juntos la sección 7.

   En la demo las facturas se aceptan, pero **las boletas se quedan «En proceso»**: es normal ahí.
3. Vuelve a la base limpia con `despliegue.md` §7.2, con un cambio: en vez de `ultimo` usa el nombre anotado. El respaldo de la noche ya incluiría las ventas del ensayo.
   ```bash
   ssh root@<vps> 'aspire run --rm -T restaurar restaurar diario/aspire-<fecha>.dump.age' < respaldo-aspire.txt
   ```
   El aviso de §7.4 no aplica aquí: los comprobantes del ensayo son de la demo.
4. **No enciendas todavía.** Sigue con la sección 5: el cambio a producción se hace antes de `aspire up`.
5. La base del ensayo queda guardada como `aspire_previa`. Bórrala cuando las ventas reales ya marchen bien, porque una restauración de emergencia usa ese mismo nombre. Comprueba antes que `aspire` es la que está en uso:
   ```bash
   aspire exec postgres psql -U aspire -d postgres -c 'drop database aspire_previa'
   ```

Si entre el respaldo y la apertura entró o salió mercadería, regístrala de nuevo después de restaurar.

## 5. Primeras boletas reales, con personas conocidas

**Pasar a producción.** En `/etc/aspire/produccion.env`: `NUBEFACT_MODO=produccion`, `NUBEFACT_RUTA` y `NUBEFACT_TOKEN` de la cuenta de producción, y `FACTURACION_DESDE` con la fecha de hoy. Luego:

```bash
aspire run --rm migrar
aspire up -d --wait
aspire logs --tail 20 worker
```

En Administración → Locales → «Ventas por chat», «Último número» debe decir **0** en las cuatro series. Si no, no vendas: la base no es la limpia.

Son ventas de verdad: alguien conocido escribe, paga y recibe. Toma unos tres días, porque SUNAT acepta las boletas al día siguiente.

| Día | Qué se hace                                                                                                                                       | Qué se espera                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| 1   | Pedido A: se paga y se despacha con su boleta. Pedido B: se paga y, antes de despachar, se cancela con reembolso. Se revisan RUC, dirección, total, QR y hash | Las dos boletas y la nota de crédito, «En proceso» |
| 2 y 3 | El admin mira Ventas y caja → Comprobantes                                                                                                       | Todo «Aceptado»                                    |

- [ ] Dos boletas aceptadas · [ ] nota de crédito aceptada · [ ] el abono de cada Yape coincide con el ERP · [ ] boleta impresa revisada a ojo

Con las cuatro marcas se abre al público. Si a las 72 horas algo sigue sin respuesta, el ERP deja de consultar y avisa: **no abras** y revisa con Nubefact.

La **baja** de una boleta, que también pide L8, no se puede probar por chat: un pedido pagado se cancela con nota de crédito. Se comprueba en la etapa 2.

## 6. El día a día

**Quien atiende.** Ventas y caja → Pedidos → Nuevo pedido.

1. Busca a la clienta por su documento y, si es nueva, la registra ahí mismo.
2. Agrega los productos, elige la red por la que escribió, el comprobante y la entrega.
3. «Reservar y enviar a pago» aparta el stock **3 horas** y muestra el mensaje listo para copiar al chat.
4. Pide la captura con el número de operación y se la pasa a quien confirma.

No promete un producto que el ERP no deja reservar. Si la clienta cambia de idea antes de pagar, se cancela y se arma otro.

**Quien confirma.** Abre la **app o el estado de cuenta, nunca la captura**: una captura se edita. Comprueba que el abono entró y que el monto es exacto, escribe el número de operación y pulsa «Confirmar pago». En ese momento sale la boleta y baja el stock.

**Quien despacha.** Imprime la hoja de despacho y la boleta, empaca con la boleta dentro, y anota el courier y el número de guía del courier. Una factura no sale sin su guía de remisión.

**Cambios y devoluciones**

| Caso                                   | Qué se hace                                                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Pagó y se arrepiente antes del envío   | El gerente devuelve el dinero por Yape o Plin y luego pulsa «Cancelar y emitir la nota de crédito»                                |
| Ya lo recibió y quiere cambiarlo       | Lo lleva a la tienda cargada en el ERP, hasta 15 días después del despacho. La nota de crédito se usa en esa caja, no en otro pedido por chat |
| Ya lo recibió y tiene falla            | Igual, pero se puede devolver el dinero y el envío                                                                                |

**Cada día (gerente o admin), 10 minutos**

- [ ] Comparar los abonos de Yape y Plin con Análisis → Banco y efectivo. Un abono sin pedido es una clienta que pagó y nadie atendió.
- [ ] Pedidos: ninguno pagado de ayer sigue sin despachar.
- [ ] Ventas y caja → Comprobantes (admin): filtra por «Por revisar» y mira que las boletas de anteayer estén aceptadas.
- [ ] El respaldo corrió: `journalctl -u aspire-respaldo -n 30`. **Nadie avisa si falla.**

**Cada semana.** Una toma «Cíclica» de una categoría, para comparar el stock con lo que hay. Y anotar qué costó usar del ERP: para eso es esta etapa. **Cada mes.** Prueba de restauración (`despliegue.md` §7.1) y los registros para el contador (Análisis → Impuestos del mes).

**Mercadería que llega.** Con orden: Compras → Por recibir. Sin orden: Compras → Recepciones. Toda compra necesita que otra persona la libere.

**Traslados entre locales.** Toda salida entre direcciones distintas lleva guía de remisión aceptada antes de salir. Mientras la del ERP esté apagada, se hace en el portal de SUNAT con la clave SOL. En el piloto conviene no trasladar.

## 7. Si algo falla

**Regla principal:** si el ERP no funciona, **no se cobra**. Se le avisa a la clienta que se le escribe en un rato. Así no hace falta talonario ni queda una venta sin registrar.

| Qué pasa | Qué hacer | Quién lo resuelve y cómo |
| --- | --- | --- |
| La clienta pagó de más o de menos | No confirmar. Devolver el pago por fuera y pedir uno por el monto exacto | Gerente. El pedido solo se confirma con un monto exacto |
| Pagó después de las 3 horas | No armar otro pedido | Gerente: «Reabrir y confirmar». Si ya no hay stock, el ERP cancela el pedido y se le devuelve el dinero por fuera |
| «Ese número de operación ya confirmó otro pedido» | No despachar | Gerente: revisa el abono. Puede ser una captura repetida |
| El abono no aparece en la cuenta | No confirmar, aunque haya captura | Gerente, con el banco |
| Se confirmó un pago por error | No despachar | Gerente: «Cancelar y emitir la nota de crédito» |
| «No hay un local virtual para las ventas por chat» | No cobrar más pedidos | Admin: falta el paso 4 de la sección 3 |
| La boleta sigue «En proceso» | Despachar igual | Nadie: el ERP reintenta solo |
| Franja roja «Envío a SUNAT pausado» | Seguir vendiendo | Admin: revisa la cuenta de Nubefact y pulsa «Reanudar» |
| Un comprobante «Rechazado» o detenido | No volver a emitirlo | Admin o contador: abren el detalle en Comprobantes y leen el motivo. «Reintentar» solo si está detenido y la causa ya se corrigió. Un rechazo lo decide el contador |
| «Stock insuficiente» con la prenda en la mano | No vender otro código en su lugar | Encargada u operaciones crea el ajuste; lo aprueba el admin u operaciones, nunca quien lo creó |
| «Acceso restringido» | No cobrar mientras se arregla. **Compartir datos del celular no sirve:** esa IP no está permitida | Admin: cambió la IP del lugar (`despliegue.md` §8) |
| El ERP no abre en ninguna parte | No cobrar | Admin: `aspire ps` y `aspire logs --tail 50 erp`. Tras una actualización, volver atrás (`despliegue.md` §6) |
| Se dañó la base o se perdió el servidor | No cobrar | Admin: `despliegue.md` §7. **Antes de volver a vender, comparar las series con Nubefact (§7.4).** Si Nubefact va más adelante, no se confirma ningún pago |
| Se perdió el celular del doble factor | — | Entrar con un código de respaldo, u otro admin con «Quitar 2FA». Si era el único admin: `aspire run --rm app-tarea pnpm --filter @aspire/core quitar-2fa <usuario>` |
| Contraseña olvidada | — | Admin: ficha del usuario → «Restablecer contraseña» |

**Parar el piloto** si pasa cualquiera de estas: dos comprobantes con el mismo número, un total distinto al que pagó la clienta, boletas rechazadas en serie, o un stock que cambia sin un movimiento en el kardex.

## 8. Cuándo se pasa a la tienda física

**Propuesta para medirlo, por aprobar por Andrés:** siete días seguidos de atención, con al menos 20 pedidos, en los que

- [ ] toda boleta y nota quedó aceptada en 72 horas o menos;
- [ ] los abonos de Yape y Plin coincidieron con el ERP todos los días;
- [ ] hubo respaldo todas las noches;
- [ ] ninguna venta quedó fuera del ERP por una falla;
- [ ] la toma cíclica de la semana cuadró, o su diferencia se explicó.

Si uno falla, se corrige y la cuenta vuelve a empezar. La web no se publica ni cobra hasta tener «una semana estable» (`roadmap-maestro.md` §5): falta que Andrés diga si basta con la de esta etapa o si también cuenta la de la tienda.

## 9. Etapa 2: la primera tienda física

Se suma a lo anterior, sin volver a empezar: el catálogo, los usuarios y las ventas por chat siguen igual.

**Antes**

- [ ] Series de la caja en Nubefact: factura `F001`, boleta `B001`, nota de crédito `F001` y nota de crédito `B001`.
- [ ] Talonarios de contingencia de boleta y de factura, de imprenta autorizada (`respuestas-contador.md` A13).
- [ ] IP fija de la tienda. La ticketera, el lector, la Xprinter y la cámara, probados ahí mismo.
- [ ] Una segunda persona con PIN, presente o ubicable: nadie aprueba lo que pidió.

**Carga**

1. El local, si aún no existe, con «Caja 1» y sus cuatro series.
2. Usuarios `encargada` y `vendedora`, marcando su tienda. A las temporales, llenar «Acceso hasta».
3. PIN de 6 dígitos de la encargada y del admin (Mi cuenta → PIN de aprobación). Sin PIN no se puede anular ni aprobar una devolución en la caja.
4. Etiquetas (Catálogo → Etiquetas) para lo que no trae código de fábrica.
5. Inventario inicial del almacén de la tienda, con la tienda cerrada. Si ya se contó en la etapa 1, una toma normal con lo que falta.
6. Vincular la laptop (Caja → Vincular este equipo): el admin entra **en la laptop del mostrador**, elige «Caja 1» y le pone nombre. Solo ese navegador podrá vender. Al terminar, cierra su sesión.
7. Saldo inicial de la caja (S/ 100.00) y de la bóveda, y la cuenta a la que llega cada medio de cobro nuevo.

**Ensayo.** Aquí **no se vuelve a la base limpia**: borraría las ventas reales del chat. Se practica en otra instalación con datos demo, no en el servidor real: turno, venta en efectivo con vuelto, factura, descuento con PIN, anulación, cambio de talla, bolsa plástica, movimientos de caja y cierre con y sin diferencia.

**Primeras boletas de la caja, a puerta cerrada**

| Día | Qué se hace                                                                                                              | Qué se espera                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| 1   | Venta A. Venta B, que se anula en «Ventas del turno» **ese mismo día y antes de cerrar turno**                            | A «En proceso», B «Por dar de baja»                             |
| 2   | Con A aceptada, se registra su devolución y la nota de crédito se usa en una compra nueva                                 | A «Aceptado». B «De baja», ese día o el siguiente               |
| 3   | Se mira Comprobantes otra vez                                                                                            | La nota de crédito, «Aceptado». Las bajas tienen un plazo de 7 días |

**Al abrir (encargada).** Contar el fondo y abrir turno. El fondo es de S/ 100.00; si hay otro monto, se escribe el real y se explica.

**Al vender.** Escanear, F4 para cobrar, entregar el ticket. No se aceptan cambios de medias ni ropa interior, aunque la caja lo permita (sección 10).

**Al cerrar (encargada).** Contar cada medio y cerrar turno. El ERP no muestra lo esperado hasta el final, a propósito. Imprimir el reporte, dejar S/ 100.00, llevar el resto a la bóveda y pulsar «Terminar». Cada mañana se miran las diferencias en Análisis → Turnos de caja.

| Qué pasa | Qué hacer en la tienda | Quién lo resuelve y cómo |
| --- | --- | --- |
| El ticket dice «COMPROBANTE EN PROCESO» | Entregarlo y seguir vendiendo. Si la cliente espera, reimprimir desde «Ventas del turno» | Nadie: el ERP reintenta solo |
| Se cobró algo equivocado | Mismo día y turno abierto: «Anular», con el PIN de otra persona. Después: «Devolución» | Encargada |
| Se eligió mal el medio de pago | «Corregir pago» en «Ventas del turno», mismo turno | Encargada, con PIN |
| PIN bloqueado | Esperar 15 minutos, o que apruebe otra persona con PIN | — |
| «Turno de otro día» | Cerrarlo y abrir uno nuevo: con el viejo no se vende | Encargada |
| Sin internet | Contingencia. **Compartir datos del celular no sirve:** esa IP no está permitida | Proveedor de internet |
| Se perdió la laptop de caja | — | Admin: Administración → Locales → «Desvincular». Restablecer las contraseñas usadas ahí |

**Contingencia (propuesta, falta confirmarla con el contador).** Se vende con el talonario. Al volver el sistema:

1. **No se registra la venta en la caja:** saldría una segunda boleta por lo mismo.
2. El stock se descuenta con un ajuste de motivo «Otro», con los números del talonario en la observación.
3. El efectivo entra en «Movimientos de caja» → «Entra efectivo», con los mismos números, para que cuadre el cierre.
4. Las copias del talonario van al contador. **Esas ventas no salen** en Impuestos del mes, en los registros ni en los reportes de venta. Se informan a SUNAT hasta el sétimo día calendario.

## 10. Pendientes que encontró esta guía

**Hay que programarlos antes de la etapa 1** (casos aprobados por Andrés el 2026-12-30 en `modulos/pedidos-mensaje.md` §17):

1. **No se puede crear «Ventas por chat» en producción.** Es un local «virtual» y hoy solo lo crean los datos demo: «Nuevo local» ofrece Tienda y Almacén, y las series de factura y boleta exigen una caja. Al confirmar un pago sale «No hay un local virtual para las ventas por chat».
2. **La boleta de un pedido por chat no se puede imprimir.** «Ver ticket» da error 404 hasta para el admin, y quien atiende, el gerente y operaciones no tienen acceso a Comprobantes. El contador dice que la boleta impresa sustenta el envío.
3. **Facebook no existe como red.** Solo hay WhatsApp, Instagram y Teléfono.

**Pueden esperar a la etapa 2:**

- **El fondo de S/ 100.00 no se puede cambiar en pantalla.** `pos.md` §4 dice que el admin lo cambia en Maestros; esa pantalla no existe.
- **Las medias y la ropa interior no se pueden marcar como «sin cambio».** El ticket dice que no se cambian, pero ninguna pantalla ni el Excel permite marcarlas, así que la caja aceptaría su devolución. Mientras tanto, la encargada la rechaza a mano.

**Sin decidir:** qué hacer con los comprobantes emitidos después del respaldo que se restaura (`despliegue.md` §7.4). Conviene acordarlo con el contador antes de abrir.

## 11. Qué se comprobó (2026-12-30)

Con el build de producción, el simulador de Nubefact y una base vacía como la del VPS (solo migraciones, datos base y primer admin):

- **Etapa 1, en pantalla:** sección 3 (pasos 1 a 3 y 5 a 8), un pedido por WhatsApp desde el registro de la clienta hasta el despacho, su hoja de despacho, y un pedido por Instagram pagado y cancelado con su nota de crédito. **Para poder confirmar los pagos se agregó a mano, solo en esa base de prueba, el local de chat con sus series.** Salió del almacén central.
- **Etapa 2, en pantalla:** la carga de la tienda, dos ventas en efectivo, la anulación con PIN, el cierre de turno y su reflejo en Banco y efectivo.
- **La vuelta a la base limpia:** se renombró la base, se restauró una copia y las sesiones, la laptop vinculada y las ventas seguían ahí. Se hizo con `pg_dump` directo, sin el cifrado ni R2.
- **Leído en el código, las pruebas o las specs, sin repetirlo en pantalla:** despacho y recojo desde una tienda, pago tardío, vencimiento a las 3 horas, descuentos, factura, devolución en caja de un pedido por chat, tarifas de envío y saldos iniciales.
- **Sin probar:** todo lo que pide el VPS, Nubefact en producción, SUNAT, el banco o los equipos.
