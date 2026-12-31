# Módulo: pedidos por mensaje (WhatsApp, Instagram, Facebook y teléfono)

**Estado:** aprobada por Andrés el 2026-11-28 (sección 13).
**Roadmap:** etapa E5b de `docs/roadmap-tienda.md`; trae la **reserva de stock** que luego usa la W5. **Tablas:** `docs/modelo-datos.md` (sección 3 de la venta y cambios de la sección 11 de esta spec).

## 1. Objetivo

Que cada venta cerrada por chat quede registrada en el ERP con stock real, precio y descuento con tope, pago confirmado, comprobante SUNAT y despacho, igual que una venta de caja. Y que quien atiende los chats vea en una **bandeja** qué pedidos esperan pago, cuáles vencen pronto y cuáles faltan despachar.

**Qué decisión ayuda a tomar (ADR 0018):** cuántos pedidos por chat se pierden por reserva vencida, cuánto tarda cada paso (del mensaje al pago, del pago al despacho), qué canal vende más y qué productos se piden por chat y se agotan. Todo sale de los estados y fechas de la sección 4.

## 2. Alcance

**Entra**

- Pedido por canal `whatsapp`, `instagram`, `facebook` (desde el 2026-12-30, sección 17.3) o `telefono`, con una o más líneas por SKU.
- **Reserva de stock con vencimiento** (3 horas sin pago). Es una tabla propia, **no** un movimiento de kardex.
- Estados: `nuevo → esperando_pago → pagado → despachado`, más `vencido` y `cancelado`.
- Pago por **Yape o Plin** (un solo pago por pedido en V1), confirmado por otra persona.
- La venta y su comprobante (boleta o factura) se generan **al confirmar el pago**; la salida del kardex ocurre ahí.
- Entrega: **despacho desde el almacén central** (por defecto) o **recojo en una tienda**.
- Descuentos con el tope por rol y la aprobación de la encargada que ya existen en el POS.
- Texto del mensaje de pago listo para copiar y pegar en el chat (monto, plazo, número de Yape o Plin).

**No entra**

- Integración con la API oficial de Meta (WhatsApp Business, Instagram): fuera hasta que el volumen la justifique (`docs/negocio.md`). El pedido se digita a mano.
- Confirmación **automática** del Yape: ver sección 6. Queda preparada la puerta (`confirmado_por = 'automatico'`) pero no se construye.
- Pago por pasarela (tarjeta): es la W6.
- Pagos parciales o adelantos, y pedidos personalizados (`pedido_personalizacion`, Fase 2).
- Tarifario de envíos y seguimiento de la guía del courier: en V1 el costo de envío se digita a mano y solo se anotan courier y número de guía.
- Carrito compartido y enlaces de producto desde la tienda web: etapa posterior de la tienda.
- Devolución de un pedido por chat: usa la devolución y la nota de crédito que ya existen sobre la venta.

## 3. Entregas

- **A0:** rol `ventas_online` (sección 10).
- **A:** reglas puras en `core` (estados y transiciones, vencimiento de la reserva, disponibilidad, montos del pedido, validación del pago), con TDD.
- **B1:** migración (tablas de la sección 11) y seed demo. **B2:** servicios (crear, reservar, enviar a pago, confirmar pago con venta y comprobante, despachar, cancelar, vencer) y sus pruebas de integración, incluida la concurrencia del último SKU.
- **C1:** bandeja y creación del pedido. **C2:** confirmar pago, despacho y recojo; tarea del worker que vence reservas.

## 4. Estados

| Estado           | Significa                                                                 | Reserva             | Sale a                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `nuevo`          | La atendedora arma el pedido (cliente, líneas, entrega). Se puede editar. | No                  | `esperando_pago`, `cancelado`                                                                                                |
| `esperando_pago` | Se reservó el stock y se envió el monto a la cliente. Ya no se edita.     | Sí, 3 h             | `pagado`, `vencido`, `cancelado`                                                                                             |
| `pagado`         | Pago confirmado; ya hay venta, comprobante y salida de kardex.            | Convertida en venta | `despachado`                                                                                                                 |
| `despachado`     | Salió del almacén central o la cliente lo recogió. Terminal.              | —                   | —                                                                                                                            |
| `vencido`        | Pasaron las 3 h sin pago; la reserva se liberó.                           | Liberada            | `esperando_pago` solo por «Reabrir»; `cancelado` si el pago llegó tarde y ya no hay stock (sección 7). Cambio del 2026-11-28 |
| `cancelado`      | Cancelado con motivo. Terminal.                                           | Liberada            | —                                                                                                                            |

- Cada cambio de estado guarda fecha y quién lo hizo (de ahí salen los tiempos del objetivo).
- Para corregir un `esperando_pago` (cambió una cantidad, el producto) se **cancela y se crea otro**: lo enviado a la cliente no cambia en silencio.

## 5. Reserva de stock (decisión 2026-11-28: 3 horas)

- Al pasar a `esperando_pago`, por cada línea se crea una `reserva_stock` con `vence_en = ahora + 3 h` y el almacén de origen (sección 8).
- **Disponible = existencia − reservas activas** (estado `activa` y `vence_en` en el futuro). El POS y los demás pedidos ven ese disponible: una reserva activa **no se puede vender** a otra persona.
- La reserva **no mueve el kardex** ni toca la existencia (regla de oro 3). El kardex se mueve una sola vez, al confirmar el pago.
- Concurrencia: reservar toma el candado de la fila de existencia del SKU y almacén, calcula el disponible dentro de la transacción y falla con «No hay stock suficiente» si no alcanza. Dos pedidos por el último SKU: gana uno, el otro recibe el error y no se reserva nada de ninguna de sus líneas (todo o nada).
- **Vencimiento:** una reserva con `vence_en <= ahora` ya no cuenta como activa **aunque el estado aún no se haya actualizado** (se evalúa por la hora, no por la tarea). La tarea del worker (cada minuto) marca la reserva `vencida` y el pedido `vencido`; si se retrasa, el stock igual ya está libre.
- El límite es exacto: a las 2 h 59 min 59 s la reserva vale; a las 3 h 00 min 00 s ya no.
- La atendedora ve en la bandeja el tiempo que falta y los pedidos que vencen en menos de 30 minutos van resaltados.

## 6. Pago y quién lo confirma (decisión 2026-11-28)

**Recomendación y por qué.** Lo ideal es confirmar el Yape sin intervención humana, pero **no se asume que exista una forma oficial de hacerlo**: Yape y Plin no publican una API abierta para consultar si un pago a una cuenta personal o de negocio llegó, y leer las notificaciones del celular es frágil y fácil de falsificar (una captura de pantalla editada engaña a cualquiera). Hasta confirmarlo con el proveedor, la V1 hace lo seguro:

1. **V1: confirmación manual por una persona distinta a quien atendió el pedido** (separación de funciones: quien vende no confirma su propio cobro). Quien confirma revisa la **aplicación o el extracto de la cuenta**, no la captura que envía la cliente.
2. **Quién confirma (aprobado 2026-11-28):** la acción nueva `pedidos.confirmar_pago` es del área de **cuentas por cobrar** (finanzas), que es quien ve los abonos de la cuenta de la empresa. Esa área aún no tiene persona ni rol (ADR 0016: los roles se crean cuando hay quien los ocupe), así que **hoy la acción la tienen `gerente` y `admin`**; el `contador` externo no. Cuando entre la persona, se agrega su rol por migración y se le pasa la acción, sin tocar el resto. Con la pasarela de la W6 el pago se verificará solo (punto 5).
   - El número de Yape y Plin de la empresa **no se escribe en el código**: es un dato de Empresa (con `maestros.gestionar`) que el texto del mensaje de pago lee.
3. **Evidencia que se guarda:** medio (`yape` o `plin`), **número de operación**, monto, fecha y hora del pago, y quién confirmó. El número de operación es **único**: el mismo número no puede confirmar dos pedidos.
4. **El monto debe ser exacto** al total del pedido. Si la cliente pagó de menos o de más, no se confirma: se resuelve fuera y se anota en el motivo (pago parcial y adelanto no entran en V1).
5. **Mejora futura:** si el proveedor de la cuenta (o la pasarela de la W6, que ofrece Yape y Plin con webhook firmado) permite confirmar solo, el webhook llama la misma función de `core` con `confirmado_por = 'automatico'`. Nada de esta spec cambia; solo deja de hacer falta la persona.
6. Antes de la W6 se pregunta al banco o al proveedor si existe notificación oficial de abono. **No se programa nada sobre eso sin respuesta.**

## 7. Pago que llega tarde

Si la cliente paga después de las 3 h:

- Quien confirma pulsa **«Reabrir»**: el sistema intenta reservar de nuevo el mismo stock. Si alcanza, el pedido vuelve a `esperando_pago` y se confirma de inmediato.
- Si **no alcanza** (otro lo compró), no se confirma. La cliente recibe su dinero de vuelta **fuera del ERP** y el pedido se cancela con motivo «pago tardío sin stock». Queda registrado para contabilidad.
- Reabrir exige `pedidos.confirmar_pago` y queda en auditoría.
- **Número de operación ya usado (aprobado 2026-12-29):** se rechaza con «Ese número de operación ya confirmó otro pedido.» **antes** de cualquier salida; el pedido no se cancela.

| Caso  | Entrada                                                                                 | Resultado esperado                                                          |
| ----- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| OP-01 | Pago tardío sin stock, con un número de operación que ya confirmó otro pedido **(int)** | Rechazado, el pedido no se cancela. Con el número correcto, sigue su camino |
| OP-02 | Igual, habiendo stock **(int)**                                                         | Rechazado, sin venta ni reserva vigente                                     |

La misma regla vale para «pago tardío sin puntos» y «en tienda desactivada» (sección 16): la comprobación es una sola.

## 8. Entrega y de dónde sale el stock (decisión 2026-11-28)

- **Despacho:** sale del **almacén central** (preferido). Lo prepara y lo marca `despachado` el área de **logística** (decisión 2026-11-28). Logística hoy es parte de Supply chain y la cubre `operaciones`; cuando haya un almacenero o jefe de logística se agrega su rol por migración y se le pasa `pedidos.despachar`, igual que en compras.
- **Recojo con la tienda cerrada:** no se marca. El recojo se entrega y se marca solo cuando la tienda atiende; la cliente recibe el horario en el mensaje de pago.
- **Recojo en tienda:** la cliente elige un local; la reserva se hace en el **almacén de esa tienda** y la encargada o vendedora de ese local lo marca `despachado` al entregarlo.
- Si el producto no está en el almacén elegido pero sí en otro, **no se completa solo**: la atendedora ve el disponible por almacén al armar el pedido y elige; mover stock entre almacenes sigue siendo una transferencia normal (módulo de inventario).
- Un pedido tiene **un solo almacén de origen** (todas sus líneas). Si hace falta de dos, **son dos pedidos** (aprobado 2026-11-28), cada uno con su reserva, su pago y su comprobante.
- **Costo de envío (aprobado que sí hay):** en un despacho, la atendedora digita el costo de envío antes de enviar a pago; suma al total que paga la cliente. Al despachar se anotan el courier (o motorizado) y el número de guía. En un recojo no hay envío. Cómo se factura el envío: sección 9.
- Datos de entrega: nombre, teléfono y, solo en despacho, dirección y distrito, **obligatorios**. Son datos personales (Ley 29733): se piden solo los necesarios y los ve quien tiene `pedidos.ver`.

## 9. Venta y comprobante (decisión 2026-11-28: se factura al pagar)

Al confirmar el pago, **en una sola transacción**:

1. se crea la `venta` con `canal = whatsapp | instagram | telefono`, sus líneas con base, IGV, total y **costo unitario del SKU en ese momento** (`datos.md`), y el `venta_pago` por el medio (`yape` o `plin`);
2. se convierte la reserva (queda `consumida`) y se registra la salida de kardex;
3. se encola la emisión del comprobante (boleta o factura) con el mismo mecanismo del POS (`facturacion.md`); el pedido no espera a SUNAT: si el envío falla, queda visible en «Comprobantes» como en caja.

- La venta por chat **no pertenece a un turno de caja** (no hay dinero físico): `turno_caja_id` es nulo y el pago no entra al arqueo. Es un cambio al modelo (sección 11) y a las reglas del arqueo, que solo cuenta pagos de su turno.
- **Boleta o factura:** igual que el POS. Factura exige RUC; la boleta de S/ 700 o más exige documento de la cliente. El tipo se elige al crear el pedido y no cambia después del pago.
- **Series y correlativo (aprobado 2026-11-28):** una **serie propia para chat** (por ejemplo B003 y F003), ligada a un «local virtual» registrado en Series SUNAT. Separa las ventas por chat en los reportes y en el registro de ventas. Su almacén de salida es el del pedido, no el del local virtual. Hay que crear ese local y sus series en el seed demo y, en producción, registrarlos con el contador.
- **Envío (aprobado 2026-11-28):** va **en el mismo comprobante** como una línea de servicio gravada con IGV (el precio digitado incluye IGV), con unidad de medida `ZZ` (servicio), que la API de Nubefact acepta (`docs/Proveedor PSE/NUBEFACT DOC API JSON V1.md`, `unidad_de_medida`). Como no es una prenda, no tiene SKU, costo ni kardex: pide una migración (sección 11) y una regla en `core` para que la línea de servicio no mueva stock ni entre al margen de productos. Si el courier cobra a la empresa, ese gasto entra como compra aparte.
- Una venta por chat se anula o devuelve **con la misma devolución y nota de crédito** del POS. Si la cliente no retiró el pedido, se cancela el despacho antes de devolver.
- **Descuentos:** mismos topes por rol y aprobación de la encargada (`/ventas/por-aprobar`). La venta bajo costo sigue bloqueada salvo aprobación del `admin`. Un pedido con descuento pendiente de aprobación **no pasa a `esperando_pago`** hasta que se resuelva.

## 10. Permisos

Acciones nuevas (la matriz vive en `core` y se aprueba aquí; la propuesta toma el rol como persona-área, ADR 0016):

| Acción                                                  | admin | operaciones | encargada | vendedora | **ventas_online** | gerente | contador | compras |
| ------------------------------------------------------- | :---: | :---------: | :-------: | :-------: | :---------------: | :-----: | :------: | :-----: |
| `pedidos.crear` (armar, reservar, cancelar los propios) |   ✔   |      ✔      |     L     |     —     |       **✔**       |    —    |    —     |    —    |
| `pedidos.ver` (bandeja; con datos de entrega)           |   ✔   |      ✔      |     L     |     —     | **✔ (los suyos)** |    ✔    |    —     |    —    |
| `pedidos.confirmar_pago` (también «Reabrir»)            |   ✔   |      —      |     —     |     —     |         —         |    ✔    |    —     |    —    |
| `pedidos.despachar` (central)                           |   ✔   |      ✔      |     —     |     —     |         —         |    —    |    —     |    —    |
| `pedidos.entregar_recojo` (en su tienda)                |   ✔   |      —      |     L     |     L     |         —         |    —    |    —     |    —    |
| `pedidos.cancelar` (los de otra persona)                |   ✔   |      ✔      |     L     |     —     |         —         |    —    |    —     |    —    |

- `L` = limitado a su tienda (rol × tienda × acción, verificado en el servidor).
- **Rol nuevo `ventas_online`** (aprobado 2026-11-28): la «vendedora online», quien atiende WhatsApp, Instagram y teléfono. Es un rol distinto de `comercial` (el jefe comercial de la ADR 0016, que sigue previsto y sin crear): `ventas_online` no cambia precios. Se agrega a `CLAUDE.md`, `organizacion.md` y la ADR 0016 como cambio fechado. Como `compras`, ve todos los locales (no usa `usuario_local`) y **no** vende en caja, no maneja turnos, no cambia precios, no ajusta inventario y no ve costos. Ve el disponible por almacén, no costos. Se agrega en una entrega A0 (migración del `CHECK` del rol, matriz en `core`, pantalla de Usuarios, usuario demo, `acceso.md`, `CLAUDE.md` y ADR 0016).
- La `vendedora` de tienda **no** arma pedidos por chat; solo entrega los recojos de su local.
- **Quien creó el pedido no confirma su pago** (aunque tenga la acción). Lo exige el servidor y un `CHECK` o trigger, no la pantalla.
- La `ventas_online` ve en la bandeja solo sus pedidos; la encargada, los de su local; operaciones, admin y gerente, todos.

## 11. Cambios al modelo de datos (migración 0024; la 0023 es el rol de la A0)

> **Cómo se entrega (2026-11-28).** La B1 se parte en dos por el tamaño del cambio. **B1** (migración 0024): las tablas nuevas (`pedido_mensaje`, `_linea`, `_pago`, `_estado`, `reserva_stock`), el local `virtual`, las acciones de auditoría y los triggers. **B1b** (migración 0025): lo que toca `venta`, `venta_linea` y `comprobante_linea` (turno de caja nulo para los canales de mensaje y la línea de servicio del envío), porque cambia los tipos de todo `core` y se prueba aparte. Agregado al implementar la B1: la tabla `pedido_mensaje_estado` (quién y cuándo de cada cambio de estado, solo inserción), `aprobacion_id` en la línea (descuento por aprobar), `confirmacion` (`manual` o `automatico`) en el pago, y `despachado_por` y `despachado_en` en el pedido. La app no tiene `UPDATE` de tabla en el pedido (solo las columnas que permite su trigger) ni en las líneas (core las borra y las vuelve a insertar mientras el pedido está nuevo).

- **`pedido_mensaje`:** `id`, `numero` (`PM-000001`), `canal` (`whatsapp` | `instagram` | `telefono`), `estado` (sección 4), `cliente_id` (obligatorio al pasar a `esperando_pago`), `tipo_comprobante` (`boleta` | `factura`), `entrega` (`despacho` | `recojo`), `local_recojo_id` (solo si `recojo`), `almacen_origen_id`, datos de entrega (`nombre`, `telefono`, `direccion`, `distrito`), `costo_envio` (`numeric(14,2)`, 0 si recojo), `courier` y `guia_courier` (al despachar), `atendido_por`, `venta_id` (al pagar), `enviado_a_pago_en`, `vence_en`, `motivo_cancelacion`, `created_at`, `updated_at`, `created_by`.
- **`pedido_mensaje_linea`:** `pedido_id`, `sku_id`, `cantidad`, `precio_lista`, `descuento_*` (igual que `venta_linea`), `afectacion_igv`, `base_imponible`, `igv`, `total`. Un SKU por pedido.
- **`pedido_mensaje_pago`:** `pedido_id` (único), `medio` (`yape` | `plin`), `numero_operacion` (**único global**), `monto`, `pagado_en`, `confirmado_por` (usuario o `automatico`), `confirmado_en`.
- **`reserva_stock`** (compartida con la W5): `id`, `origen` (`pedido_mensaje` | `pedido_web`) y su id, `sku_id`, `almacen_id`, `cantidad`, `estado` (`activa` | `consumida` | `vencida` | `liberada`), `vence_en`. Índice por `(almacen_id, sku_id)` para el disponible; nunca se borra.
- **`venta_linea`:** `sku_id` pasa a nulo para una línea de `tipo = 'servicio'` (nueva columna, `producto` por defecto), sin costo, sin kardex y con `unidad_medida = 'ZZ'`; un `CHECK` exige SKU, costo y kardex solo en las líneas de producto. La línea de envío solo se devuelve por falla de la empresa (sección 13, punto 19). Aplica a `comprobante_linea` igual.
- **`local` y series:** un local de tipo `virtual` para las series de chat (sin caja ni stock propios).
- **`venta.turno_caja_id`:** pasa a nulo permitido para los canales de mensaje (con `CHECK`: `canal = 'tienda'` exige turno). `canal` ya admite `whatsapp`, `instagram` y `telefono`.
- **`auditoria.registro`:** acciones `reservar`, `confirmar_pago`, `reabrir`, `despachar` y `cancelar`.
- **Triggers:** quien confirma ≠ quien creó; el `numero_operacion` no se repite; un pedido `pagado` o `despachado` no se edita ni se borra.
- Dinero en `numeric(14,2)`; los costos, en `numeric(14,6)`.
- **B1b (hecha 2026-11-29, migración 0028):** `venta.turno_caja_id` y `venta.caja_id` pasan a nulo (la spec solo nombraba el turno; el local virtual tampoco tiene caja), con el `CHECK` `venta_turno_segun_canal` (turno y caja si y solo si `canal = 'tienda'`); `CANALES_VENTA` admite `whatsapp`, `instagram` y `telefono`. `venta_linea.tipo` (`producto` por defecto o `servicio`) con `sku_id` nulo solo en el servicio y costo 0 (`venta_linea_servicio_sin_sku`); `comprobante_linea.sku_id` nulo solo con unidad `ZZ`. Una venta sin turno no se anula en caja (`ANULACION_OTRO_TURNO`): se devuelve. La devolución de la línea de envío (punto 19) queda para la B2: hoy la lista de líneas a devolver deja fuera las de servicio.
- **B2a (hecha 2026-11-29, migración 0029):** `empresa.yape_numero` y `empresa.plin_numero` (9 dígitos que empiezan en 9; sin ninguno, `enviarAPago` falla con `SIN_CUENTA_DE_PAGO`). Servicios en `core/pedidos`: `crearPedido`, `editarPedido`, `enviarAPago` (reserva todo o nada, 3 h, texto de pago), `cancelarPedido`, `vencerReservas`, `listarPedidos`, `obtenerPedido`. Falta la pantalla de Empresa para digitar Yape y Plin (con la C1). Un descuento sobre el tope o una venta bajo costo usan la `aprobacion_id` de la línea (una sola por línea); crear la aprobación del pedido llega con la B2b/C1.
- **B2b (hecha 2026-11-29, sin migración):** `confirmarPago` y `reabrirYConfirmar` en `core/pedidos` (solo `gerente` y `admin`; quien creó o atendió el pedido no confirma, `CONFIRMA_QUIEN_CREO`). Una transacción: venta sin turno ni caja en el local virtual (serie B003/F003 con `tomarCorrelativoDeLocal`), línea de servicio del envío (`ZZ`), `venta_pago`, comprobante `pendiente`, salida de kardex y reserva `consumida`. El monto debe ser exacto, el número de operación único (`OPERACION_REPETIDA`) y la fecha del pago ni futura ni anterior al pedido (`FECHA_PAGO_INVALIDA`). Pasadas las 3 h, `confirmarPago` da `PEDIDO_VENCIDO`; `reabrirYConfirmar` reserva de nuevo y confirma, o cancela con «pago tardío sin stock» y **devuelve** `cancelado` (no lanza, para que quede guardado). Si el costo promedio subió y una línea quedó bajo costo, confirma solo el admin (su confirmación es la aprobación: una línea ya enviada a pago no recibe aprobaciones nuevas). Pendiente: el comprobante lo envía el worker con la serie del local virtual registrada en el PSE/OSE (paso 8).
- **B2c (hecha 2026-11-30, sin migración):** `despacharPedido` (operaciones y admin; courier y guía obligatorios; solo un pedido `pagado` de despacho) y `entregarRecojo` (admin y encargada o vendedora del local de recojo), ambos sin mover el kardex (la salida ocurrió al pagar). `registrarVenta` (POS) y `enviarTransferencia` restan las reservas activas del disponible; los ajustes de inventario no. **La devolución de una venta por chat (y de su línea de envío) queda para la B2d:** hoy la devolución exige que la venta sea del local de la caja (`servicio-devolucion.ts`), y una venta por chat es del local virtual; hace falta decidir dónde y quién la hace, a qué almacén vuelve la mercadería y cómo se trata el envío. La pantalla del POS sigue mostrando el stock físico, no el disponible.

## 12. Pantallas (menú «Ventas y caja» → «Pedidos por mensaje»)

- **Bandeja** `/ventas/pedidos`: columnas por estado (o pestañas en celular), con tiempo restante de la reserva, canal, cliente, total y quién atiende; filtros por canal, estado y atendedora.
- **Nuevo pedido** `/ventas/pedidos/nuevo`: cliente (documento), líneas por SKU o escaneo, almacén de origen con disponible por almacén, entrega y datos, descuentos. Botón «Reservar y enviar a pago» que muestra el texto listo para pegar en el chat.
- **Detalle:** historial de estados, evidencia del pago, venta y comprobante, botones según estado y permiso.
- **Confirmar pago:** formulario con medio, número de operación, monto y fecha; solo `pedidos.confirmar_pago`.
- **Hoja de despacho** A4 para preparar el paquete (sin precios ni costos).
- Texto de la marca en español de Perú, en «tú»; se revisa a ojo con usuarios demo antes de cerrar cada entrega.

## 13. Revisión

Respuestas de Andrés (2026-11-28):

1. Volumen: **2 a 3 personas atienden y entran 20 a 100 pedidos por semana**; por eso hay bandeja con estados, no un registro mínimo.
2. Reserva sin pago: **3 horas** (sección 5).
3. Origen del stock: **almacén central** (preferido) y **recojo en tienda** como opción (sección 8).
4. Confirmación del Yape: la **mejor opción es automática**; si no existe, **el área que maneja las cuentas**. Se recomienda manual por otra persona hasta confirmar si existe confirmación oficial (sección 6).
5. Quién despacha: **almacén central**, o **la tienda si es recojo** (sección 8).
6. Cuándo se factura: **al pagar** (sección 9).

Segunda ronda (2026-11-28): 7. Quién confirma el pago: **el gerente** (y `admin`); no el contador. Debe haber **pasarelas de pago que también lo verifiquen** (W6): queda previsto en la sección 6. 8. Pago tardío: **de acuerdo** con la propuesta de la sección 7. 9. Quién atiende: **una persona nueva, la «vendedora online»**, con un **rol propio `ventas_online`** (decisión del 2026-11-28; no reusa `comercial`, que es del jefe comercial y cambia precios) (sección 10). 10. Pedido con productos de dos almacenes: **dos pedidos** (sección 8). 11. Costo de envío: **sí hay** (sección 8). 12. Ampliar la reserva: **no**; vencida, se vuelve a reservar (sección 5; al pagar tarde, «Reabrir» de la sección 7). 13. Cuenta de Yape y Plin: **la de la empresa**.

Tercera ronda (2026-11-28): 14. Cuentas por cobrar: **debe haber un área de finanzas** que ve los abonos y confirma el pago (sección 6). Hoy, sin persona, la acción es de `gerente` y `admin`. 15. Serie del comprobante: **serie propia para chat** en un local virtual (sección 9). 16. Envío: **línea de servicio con IGV en el mismo comprobante** (sección 9). 17. Despacho: **área de logística**; hoy `operaciones` (sección 8).

Cuarta ronda (2026-11-28): 18. Nombre del rol: **`ventas_online`**, rol nuevo propio (sección 10). 19. Devolución del envío: **no se devuelve** salvo falla de la empresa (prenda equivocada o con defecto); quien aprueba la devolución lo decide. Una devolución total con el envío incluido por falla genera la nota de crédito de la línea de servicio.

**Preguntas abiertas:** ninguna. La spec queda **lista para que Andrés la apruebe**.

**Pruebas que se escriben primero (entrega A, TDD):** reserva a las 2 h 59 min 59 s y a las 3 h 0 min 0 s; disponible con reservas activas y vencidas; dos pedidos por el último SKU; pedido de tres líneas donde falla la última (no reserva ninguna); transiciones válidas e inválidas de estado; monto del pedido con IGV redondeado y suma de líneas igual al total; descuento en el tope exacto y un céntimo por encima; venta bajo costo; pago con monto distinto al total; número de operación repetido; quien creó el pedido intentando confirmarlo; pago tardío con y sin stock; recojo con almacén de la tienda; cancelación con reserva activa.

**Para tener presente:** la confirmación automática del Yape, el cobro por pasarela y el carrito compartido de la tienda web reutilizan `reserva_stock` y la función de confirmación; no se rehace nada de esta spec.

## 14. Devolución de una venta por chat (entrega B2d)

**Estado:** aprobada por Andrés el 2026-11-30 (preguntas 20 a 26, con las recomendaciones tal como están escritas). Las reglas de la devolución en tienda están en `pos.md`, sección 9, y no cambian.

**Por qué una entrega aparte.** Hoy la devolución del POS exige que la venta sea del local de la caja que la registra (`servicio-devolucion.ts`). Una venta por chat es del local virtual, que no tiene caja, así que **ninguna caja de tienda puede devolverla**. Además, la nota de crédito, el reingreso del stock y el dinero dependen de dónde y quién la haga.

**Qué decisión ayuda a tomar (ADR 0018):** cuántos pedidos por chat se devuelven, por qué (cambio o falla), cuánto tarda la devolución y si el chat vende lo que luego se devuelve.

### 14.1 Los tres casos

1. **Todavía no salió (estado `pagado`).** La cliente pagó y se arrepiente antes de que el pedido se despache o se recoja. Ejemplo: pagó S/ 191.50 el lunes y el martes avisa que ya no lo quiere; el pedido sigue en el almacén.
2. **Ya salió (estado `despachado`) y la cliente quiere cambiar o devolver.** Ejemplo: le llegó una talla M y quería S.
3. **Ya salió y tiene falla** (prenda con defecto o equivocada). Aplica la garantía legal: puede pedir el dinero.

### 14.2 Lo que se propone

- **Caso 1, «cancelar un pedido pagado»** (acción nueva, de `gerente` y `admin`, que ya confirman los pagos): la venta se anula con una **nota de crédito total** (motivo SUNAT `01`, anulación de la operación), el stock **vuelve al almacén de origen al costo de la venta** y el pedido pasa a `cancelado` (hoy `pagado` solo avanza a `despachado`). El dinero se devuelve **fuera del ERP** por Yape o Plin, como en el pago tardío sin stock (sección 7), y queda anotado: número de operación del reembolso, quién lo hizo y cuándo. El envío se devuelve entero, porque el pedido no salió.
- **Caso 2, cambio:** la cliente **lleva la prenda a una tienda** y la encargada registra la devolución en su caja, como cualquier otra. Cambia solo que la venta original es del chat: la regla «misma tienda que la venta» no se exige. El stock reingresa **al almacén de la tienda donde se devuelve** (la prenda está ahí), al costo de la venta, y la nota de crédito sale con la serie de esa caja. Plazo de 15 días, política y saldo como en `pos.md`. El envío **no** se devuelve (punto 19).
- **Caso 3, falla:** igual que el caso 2, pero sin las exclusiones de cambio, con el envío incluido si la falla es de la empresa (punto 19) y con reembolso **por el mismo medio de pago** (Yape o Plin) con su número de operación. Ese reembolso no entra al arqueo de ningún turno (no hay dinero físico).
- **Devolución por courier hacia el central:** **fuera de la V1**. Si hiciera falta, la cliente llega a una tienda; el central recibe la prenda con una transferencia normal.

### 14.3 Preguntas para Andrés (con ejemplo)

20. **Caso 1, ¿se devuelve el dinero si el pedido no salió?** La regla de tienda es «no se devuelve dinero, solo saldo, salvo falla». Aquí el producto nunca salió del almacén. _Ejemplo:_ pagó S/ 191.50 y cancela al día siguiente: ¿se le devuelven los S/ 191.50 por Yape, o se le deja un saldo para comprar en tienda? **Recomendación:** devolver el dinero, porque no hubo entrega ni uso; es lo habitual cuando el pedido no salió.
21. **Caso 1, ¿quién cancela un pedido ya pagado?** **Recomendación:** `gerente` y `admin` (los que confirman los pagos), con motivo escrito y auditoría. La atendedora (`ventas_online`) no, para que quien vende no deshaga un cobro.
22. **Caso 2, ¿dónde se devuelve?** **Recomendación:** solo en una tienda, con la encargada. La mercadería entra al almacén de esa tienda. _Ejemplo:_ la cliente de Lince lleva la prenda a la tienda 1; el stock queda en la tienda 1, no en el central.
23. **Plazo de 15 días: ¿desde cuándo?** _Ejemplo:_ pagó el 1 de diciembre, se despachó el 2 y le llegó el 8. **Recomendación:** contar desde la fecha de despacho o de entrega del recojo (`despachado_en`), porque antes la cliente no tiene la prenda; la venta se considera ese día.
24. **El saldo de la nota de crédito de una venta por chat: ¿dónde vale?** Hoy el saldo solo se usa en la tienda de la venta original, y la venta por chat no tiene tienda. **Recomendación:** vale en **cualquier tienda** durante 15 días; no se usa para pagar un pedido por chat en la V1.
25. **Reembolso por falla de una venta por chat:** **recomendación:** por el mismo medio (Yape o Plin) con número de operación, fuera del arqueo. ¿Quién lo autoriza? **Recomendación:** quien aprueba la devolución (encargada o admin), como en tienda.
26. **Una venta por chat con descuento o pagada con nota de crédito:** el chat no acepta nota de crédito como medio (solo Yape o Plin), así que no aparece el caso. Solo confirmar que se mantiene así en la V1.

### 14.4 Efecto en el código (para estimar, no para programar todavía)

- Quitar la exigencia «misma tienda» en la devolución cuando la venta es de un canal de mensaje, y reingresar el stock al almacén de la caja que registra la devolución.
- Una transición nueva `pagado → cancelado` (trigger de la base y `core`) con la anulación de la venta, la nota de crédito total y el stock de vuelta.
- Reembolso por Yape o Plin sin turno de caja.
- La devolución de la línea de envío (nota de crédito de una línea de servicio, sin kardex).
- Migración probable: motivo `01` de la nota de crédito y la anotación del reembolso. Se confirma al escribir las pruebas.

### 14.4b Entrega B2d-1 (hecha 2026-11-30, migración 0030)

`cancelarPedidoPagado` (acción `pedidos.cancelar_pagado`: gerente y admin) cancela un pedido `pagado` que no salió: devolución total con motivo nuevo `cancelacion` y nota de crédito con motivo SUNAT `01` (serie B003 o F003 según el original), stock de vuelta al costo de la venta y reembolso anotado (Yape o Plin, número de operación, sin turno de caja). La venta queda `completada` con su devolución total, como una devolución total del POS. La migración 0030 amplía los `CHECK` de `devolucion` y `comprobante` (motivos `cancelacion` y `01`; el reembolso por Yape o Plin no exige turno) y deja que un pedido cancelado conserve su `venta_id`; el trigger del pedido admite `pagado → cancelado`. Nubefact recibe `tipo_de_nota_de_credito = 1`. Sigue la B2d-2 (devolver en una tienda lo que ya salió).

### 14.4c Entrega B2d-2 (hecha 2026-12-06, sin migración)

La devolución del POS (`registrarDevolucion`, `buscarVentaParaDevolver`, `cotizarDevolucion`) acepta una venta por chat: la consulta la hace quien devuelve o vende en alguna tienda; no se exige «misma tienda»; solo se devuelve un pedido `despachado` (`PEDIDO_NO_DESPACHADO`: uno que no salió se cancela); el plazo de 15 días cuenta desde `despachado_en`; la mercadería entra al almacén de la caja que la registra, al costo de la venta; la nota sale de la serie de esa caja. El envío viene aparte (`envio`) y solo se devuelve por falla con `incluirEnvio` (`ENVIO_SOLO_POR_FALLA`): sin incluirlo, la devolución nunca es total (motivo 07); incluido, la nota lleva la línea `ZZ` y no mueve stock. El reembolso por falla es por el mismo medio con que se pagó (Yape o Plin) y sin turno de caja, así que no entra al arqueo. El saldo de la nota vale en cualquier tienda (`NotaCreditoSaldo.localId = null`).

### 14.4d Entrega C1a (hecha 2026-12-06, sin migración)

Pantallas: «Pedidos por mensaje» en «Ventas y caja» (`pedidos.ver`), la bandeja `/ventas/pedidos` (columnas por estado, pestañas en celular, filtros por estado, canal y atendedora, tiempo que falta de la reserva con aviso bajo 30 min) y el detalle `/ventas/pedidos/[id]` (cliente y entrega, productos con totales, historial, «Reservar y enviar a pago» con el mensaje para copiar, y cancelar con motivo). Empresa suma las cuentas de Yape y Plin (`maestros.gestionar`). En `core`: `obtenerPedido` con nombres, `textoDePagoDelPedido` y `registrarClienteParaPedido` (autoriza con `pedidos.crear`, sin caja). Siguen la C1b (formulario de pedido y búsqueda de la cliente por documento) y la C2.

### 14.4e Entrega C1b (hecha 2026-12-06, sin migración)

El formulario `/ventas/pedidos/nuevo` y `/ventas/pedidos/[id]/editar` (solo un pedido `nuevo`): cliente por documento (se registra ahí mismo si no existe), canal, comprobante, entrega (despacho con envío y almacén de origen, o recojo, que sale del almacén de la tienda y no lleva envío), productos con lector y cámara, descuento por línea (soles o porcentaje, con motivo), disponible por almacén y totales en vivo, con «Guardar» (queda `nuevo`) y «Reservar y enviar a pago». Si pasa el tope de descuento la línea avisa que requiere aprobación y se bloquea el envío a pago (guardar sí). Si se guardó pero no se pudo reservar (por ejemplo, sin stock), el detalle muestra el motivo y el pedido queda `nuevo`. En `core`: `disponiblePorAlmacen`, `cotizarPedido` (sin costos; avisa `requiereAprobacion` por descuento o venta bajo costo), `buscarClientesParaPedido` y `almacenesParaPedido`. Un descuento a un céntimo del tope no se distingue: el total de la línea sube al múltiplo de S/ 0.10, así que el siguiente paso real es S/ 0.10. Sigue la C2.

### 14.4f Entrega C2a (hecha 2026-12-06, sin migración)

La tarea del worker `vencer_reservas_pedidos` (cada minuto, `apps/worker/src/pedidos.ts`) llama a `vencerReservas` de `core`. En el detalle del pedido: «Confirmar el pago» (medio, número de operación, monto precargado, fecha y hora de Lima; pide confirmación; la vendedora que atendió no lo ve), «Pago tardío» («Reabrir y confirmar»; si ya no alcanza el stock, el pedido se cancela y la pantalla avisa que se devuelva el dinero fuera del ERP), «Despachar» (courier y guía), «Entregar el recojo» y «Cancelar con reembolso» (gerente y admin; nota de crédito y reembolso anotado; pide confirmación), más las tarjetas de Pago, Comprobante (con su estado ante SUNAT y las notas de crédito) y Despacho. `obtenerPedido` trae el pago, el comprobante, las notas y el despacho. Siguen en la C2b la hoja de despacho en A4 y la devolución en caja de un pedido por chat (envío incluido).

### 14.4g Entrega C2b (hecha 2026-12-06, sin migración)

La hoja de despacho A4 `/hojas/despacho/[id]` (o «Constancia de recojo»), con quién recibe, a dónde y qué se empaca, **sin precios ni costos**; es la única hoja con teléfono y dirección de la cliente y la ve quien tiene `pedidos.ver`; se imprime con el pedido `pagado` o `despachado`, desde el detalle. La pantalla de devolución en caja entiende un pedido por chat: aviso de que es un pedido por mensaje (el stock entra a la tienda y el saldo vale en cualquier tienda), el plazo corre desde el despacho, un pedido que no salió no se devuelve y explica que lo cancela el gerente o el admin, «Devolver también el envío» solo por falla, y el reembolso solo por el medio de la venta (Yape o Plin, con número de operación) sin pasar por la caja del turno. Corrección: la nota de crédito se autoriza y se imprime con la tienda de su serie (la caja donde se registró), no con el local virtual de la venta. Con esto termina la C2.

### 14.5 Revisión

Respuestas de Andrés (2026-11-30): **de acuerdo con las recomendaciones de las preguntas 20 a 26**: dinero devuelto por Yape o Plin si el pedido no salió (20); cancela el pedido pagado `gerente` y `admin` (21); el cambio y la falla se devuelven solo en una tienda (22); plazo de 15 días desde `despachado_en` (23); saldo de la nota válido en cualquier tienda y no para pagar un pedido por chat (24); reembolso por falla por el mismo medio, sin pasar por el arqueo, autorizado por quien aprueba la devolución (25); el chat no acepta nota de crédito como medio de pago en la V1 (26).

## 15. Aprobaciones en un pedido (descuento sobre el tope y venta bajo costo)

Propuesta del 2026-12-08, **aprobada por Andrés el 2026-12-09** (con el cambio de la regla «Tienda de la encargada»). Completa la sección 9 («Descuentos»).

### 15.1 Qué registra y qué decisión ayuda a tomar

Registra quién pidió y quién aprobó cada descuento sobre el tope o venta bajo costo de un pedido por chat, con el motivo. Ayuda a ver cuánto margen se regala por canal y por vendedora online.

### 15.2 Reglas (respuestas de Andrés, 2026-12-08)

- **Quién aprueba, de forma remota** (la vendedora online no está en la tienda para teclear un PIN): una **encargada** el descuento hasta el tope de encargada; el **admin** el descuento mayor, y la venta bajo costo siempre. Nadie aprueba lo que pidió.
- **Tienda de la encargada:** la del almacén de salida del pedido. **Si el pedido sale del central (sin tienda), lo aprueba la encargada de cualquier tienda**, hasta su tope; lo que pase de ese tope y la venta bajo costo, el admin (decidido por Andrés el 2026-12-09; antes solo aprobaba el admin). Construido en la entrega 2.2 de `docs/roadmap-maestro.md` (2026-12-09): el central es el local de tipo `almacen` (`localQueAprueba`).
- **Vigencia:** la solicitud espera hasta **3 horas** (lo mismo que la reserva; no los 10 minutos del POS). Una vez aprobada, vale **mientras no cambie la línea** (SKU, cantidad, total y clienta); si se edita, se pide otra. La aprobada no vence por el tiempo.
- El pedido con una línea sin aprobar sigue sin pasar a `esperando_pago` (ya lo exige `enviarAPago`).

### 15.3 Efecto en el modelo y las pantallas (entregas 2 y 3)

- Migración 0031: `aprobacion.caja_id` pasa a ser opcional y se agrega `pedido_id`; un check exige caja **o** pedido.
- Permiso: «Por aprobar» deja de exigir `costos.ver` para el descuento de encargada; la encargada solo ve lo de su tienda y no ve costos.
- «Por aprobar» lista también los pedidos; el detalle y el formulario del pedido ganan «Pedir aprobación» y el estado de cada línea.

### 15.4 Reglas puras (entrega 1)

`packages/core/src/pedidos/aprobaciones.ts`: `venceEnSolicitudPedido`, `estadoSolicitudPedido`, `aprobacionDePedidoVale`, `aprobadorRequerido` y `validarAprobadorDePedido`. Sus pruebas son `aprobaciones.test.ts`.

### 15.5 Entregas hechas (2026-12-08)

- **Entrega 1 (#133):** reglas puras en `core/pedidos/aprobaciones.ts`.
- **Entrega 2 (#134, migración 0031):** `aprobacion.pedido_id` y los servicios `pedirAprobacionesPedido`, `responderAprobacionPedido` y `listarAprobacionesPedido`. Aprobar o rechazar varias filas de un pedido es todo o nada; rechazar exige motivo.
- **Entrega 3 (pantallas, sin migración):**
  - «Por aprobar» entra con `ventas.aprobar` o `ventas.aprobar_bajo_costo`. El admin ve las solicitudes de caja y de pedidos; la encargada, solo las de pedidos de su tienda (o del central, desde la entrega 2.2) que ella puede aprobar y que no pidió ella (`listarPorAprobarPedidos`). Lo que pide al admin no le aparece. Costos y márgenes solo para quien tiene `costos.ver`; no se muestran teléfono ni dirección de la clienta.
  - El detalle del pedido nuevo tiene la sección «Aprobaciones» (estado de cada solicitud, «Ya no vale: se editó la línea», motivo del rechazo), el botón «Pedir aprobación» y «Reservar y enviar a pago» bloqueado mientras falte algo (`aprobacionesFaltantes`). La página se refresca sola mientras espera.
  - El formulario ya no promete aprobar «después» sin decir cómo: remite al detalle.
- **Entrega 2.2 del roadmap maestro (2026-12-09, sin migración):** la encargada de cualquier tienda aprueba, hasta su tope, el descuento de un pedido que sale del central, y lo ve en «Por aprobar» sin costos. Lo que pasa su tope y la venta bajo costo siguen siendo del admin; nadie aprueba lo que pidió.
- **Entrega 2.3 del roadmap maestro (2026-12-11, migración 0036):** aviso en el encabezado, en cualquier página, para quien pidió una aprobación de un pedido cuando se la aprueban o rechazan (`avisoAprobacionesPedido`). Nombra hasta 5 pedidos, los de respuesta más reciente, con un enlace a cada uno. Cada quien ve solo lo que pidió. Se limpia cuando **esa misma persona** abre el detalle del pedido (`marcarAprobacionesPedidoVistas`); si lo abre el admin o una encargada, no se marca. Sin una marca de «visto» no se podía saber si ya lo vio: Andrés eligió el 2026-12-11 la columna `aprobacion.vista_por_solicitante_en` (nula = no vista) en lugar de guardar las aperturas en la auditoría o en el navegador. La migración marca como vistas las respuestas que ya existían.
- **Sigue pendiente:** la columna `pedido_mensaje_linea.aprobacion_id` sin uso (retirarla pide plan de migración). Plan en la sección 15.6 (ola 8, 2026-12-16).

### 15.6 Plan para retirar `pedido_mensaje_linea.aprobacion_id` (ola 8, entrega 8.2, migración 0051)

**Estado:** **aprobado por Andrés el 2026-12-16** («ok»), incluido el retiro de las columnas del PIN en la misma 0051. Es un cambio destructivo: se sigue el orden de los pasos.

**Qué hay hoy.** La columna viene de la B1 (una aprobación por línea). Desde la entrega 2 de esta sección, las aprobaciones de un pedido se guardan en `aprobacion.pedido_id` y se emparejan con la línea por SKU, cantidad, total, cliente y vigencia (`coincideConLinea`). Ninguna pantalla llena ya `aprobacion_id`, pero el código todavía la **lee** en un lugar: al confirmar el pago (`servicio-pagos.ts`, `aprobacionesDeLineas`) se toma de ahí quién aprobó el descuento o la venta bajo costo para copiarlo en la venta. Como siempre está vacía, una venta de un pedido con descuento aprobado por la encargada podría quedar sin «quién lo autorizó» en la línea (hay que confirmarlo con una prueba antes de tocar nada; si es así, es un error de hoy que este cambio corrige).

**Pasos**

1. **Prueba primero:** un pedido con descuento sobre el tope aprobado por una encargada (sección 15) se paga y la línea de la venta guarda `descuento_autorizado_por` = esa encargada; lo mismo con venta bajo costo aprobada por el admin. Si falla hoy, se anota como error encontrado.
2. **Código:** el pago lee las aprobaciones del pedido (`aprobacion.pedido_id`) con la misma regla `coincideConLinea` del detalle, y se quitan `aprobacionId` de la entrada de `crearPedido`/`editarPedido`, del esquema Drizzle y de los tipos. Se corre todo en verde **con la columna todavía en la base**.
3. **Migración 0051:** antes de borrar, copia a la auditoría (`auditoria.registro`, acción `pedido.linea_aprobacion_retirada`) cada fila con `aprobacion_id` no nulo (pedido, línea y aprobación), para que no se pierda el rastro; luego borra el índice `pedido_linea_aprobacion`, la llave foránea y la columna. En producción no hay filas (el ERP aún no está en el VPS); en las bases locales, las que haya son de pruebas.
4. **Vuelta atrás:** si algo sale mal antes de producción, una migración nueva agrega la columna nula otra vez; los datos quedan en la auditoría.

**En la misma migración (propuesta):** borrar `usuario.pin_intentos_fallidos` y `usuario.pin_bloqueado_hasta`, sin uso desde la 0045 (ADR 0003). Su check `usuario_intentos_no_negativos` se rehace solo con `intentos_fallidos`. Antes de borrarlas no se copia nada: eran contadores de bloqueo temporal, sin valor de historial. Ahorra una migración destructiva aparte.

**Pruebas:** integración del pago de un pedido con aprobaciones (paso 1), las de `pedidos` y `acceso` completas, y una e2e de pedido con descuento aprobado.

## 16. Local desactivado (aprobado 2026-12-29)

Un local desactivado **no toma ventas nuevas por chat**, sea tienda o el central. Lo que ya tiene reserva vigente o está pagado sigue su curso, como en la web (`recojo-tienda.md`, sección 7). El stock no se mueve.

| Caso  | Entrada                                                         | Resultado esperado                                                                                          |
| ----- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| LD-01 | Crear un despacho que sale de un local desactivado **(int)**    | Rechazado: «El local de origen está desactivado: elige otro.» No se crea el pedido                          |
| LD-02 | Crear un recojo en un local desactivado **(int)**               | Igual que LD-01                                                                                             |
| LD-03 | Editar un pedido nuevo cuyo origen se desactivó **(int)**       | Sin cambiar el origen, se rechaza; cambiando al central, se guarda                                          |
| LD-04 | Pedido nuevo; se desactiva el local y se envía a pago **(int)** | Rechazado, sin reserva ni uso de cupón                                                                      |
| LD-05 | Con reserva vigente; se desactiva y luego paga **(int)**        | Pagado, con su venta                                                                                        |
| LD-06 | Reserva vencida; se desactiva y llega el pago **(int)**         | Cancelado con «pago tardío en tienda desactivada», sin venta ni kardex. El dinero se devuelve fuera del ERP |
| LD-07 | Ya pagado; se desactiva **(int)**                               | Se despacha o se entrega normalmente                                                                        |
| LD-08 | Se reactiva el local **(int)**                                  | Vuelve a aceptar pedidos                                                                                    |
| LD-09 | Cancelar un pedido sin pagar de un local desactivado **(int)**  | Se cancela normalmente                                                                                      |

## 17. Vender por chat en producción (aprobado por Andrés, 2026-12-30)

**Por qué.** Andrés decidió el 2026-12-30 que el piloto empiece solo online, por WhatsApp, Instagram y Facebook (`docs/piloto.md`). Al probar el flujo en una base como la de producción faltaron tres cosas. No cambian ningún cálculo de dinero, stock ni IGV.

### 17.1 Crear el local virtual en pantalla (sin migración)

«Nuevo local» ofrece también «Ventas por chat» y «Tienda web». Nace sin almacén y sin caja, y sus series de factura, boleta y nota de crédito son del local. Lo hace quien tiene `maestros.gestionar`.

| Caso  | Entrada                                                                       | Resultado esperado                                                                    |
| ----- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| LV-01 | Crear «Ventas por chat» con código de establecimiento libre **(int)**         | Creado como virtual, canal `chat`, sin almacén ni caja, con auditoría                  |
| LV-02 | Crear otro «Ventas por chat» con uno activo **(int)**                         | Rechazado: «Ya hay un local activo para las ventas por chat.»                          |
| LV-03 | Reactivar uno con otro activo del mismo canal **(int)**                       | Rechazado con el mismo mensaje                                                         |
| LV-04 | Agregarle F003 y B003, de comprobante y de nota de crédito, sin caja **(int)** | Creadas, con último número 0                                                           |
| LV-05 | Agregarle una serie de guía (`T…`) o una caja                                 | Rechazado: no tiene almacén ni turno                                                   |
| LV-06 | Serie de boleta sin caja en una **tienda**                                    | Se sigue rechazando: «Elige la caja donde se emitirá esta serie.»                      |
| LV-07 | Confirmar un pago con el local y las series creados en pantalla **(int)**     | Venta y boleta B003-1                                                                  |

### 17.2 La boleta del pedido se abre y se imprime (sin migración)

Hoy `leerTicket` exige un turno de caja, y una venta por chat no lo tiene: «Ver ticket» da 404 para todos. El detalle del pedido suma «Ver boleta» o «Ver factura» junto a la hoja de despacho.

**Quién la ve:** quien puede ver ese pedido (`pedidos.ver`), solo desde el pedido. No abre la pantalla Comprobantes ni las ventas de caja. Lleva el nombre y el documento de la clienta, que esas personas ya ven en el pedido.

| Caso  | Entrada                                                              | Resultado esperado                                                             |
| ----- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| BC-01 | Pedido pagado con envío de S/ 10.00; lo abre operaciones **(int)**   | Boleta con sus productos, la línea de envío, el pago por Yape y el total del pedido; sin caja ni turno |
| BC-02 | La vendedora online abre la de un pedido suyo **(int)**              | La ve                                                                          |
| BC-03 | La vendedora online abre la de un pedido ajeno **(int)**             | «Esa venta no existe.»                                                         |
| BC-04 | Gerente, operaciones o vendedora online abren un ticket de caja **(int)** | Se sigue rechazando                                                       |
| BC-05 | Admin o contador, desde Comprobantes **(int)**                       | La ven, sin 404                                                                |
| BC-06 | El ticket de una venta de caja                                       | Igual que hoy, sin cambios                                                     |

### 17.3 Facebook como red (con migración)

`facebook` se suma a `CANALES_PEDIDO`, `CANALES_MENSAJE` y `CANALES_VENTA`, y a los `CHECK` de `pedido_mensaje` y `venta`. Es la migración **0066**; el envío gratis (`facturacion.md` §14), que la tenía prevista sin abrirla, pasa a la siguiente libre. El contrato con la tienda web no cambia: para ella todo pedido por mensaje es `chat`.

| Caso  | Entrada                                                          | Resultado esperado                                                   |
| ----- | ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| FB-01 | Pedido por Facebook, pagado **(int)**                            | La venta queda con canal `facebook` y serie B003                     |
| FB-02 | Bandeja de pedidos y clientes por contactar, filtro «Facebook»   | Solo los de Facebook                                                 |
| FB-03 | Comisiones, CRM, cupones y garantías de una venta por Facebook   | Igual que una por Instagram                                          |
| FB-04 | «Mis compras» de la tienda web                                   | La compra sale con canal `chat`                                      |

### 17.4 Entregas

A: 17.1 y 17.2, un PR sin migración. B: 17.3, un PR con migración. Los dos llevan «Revisión manual» (comprobantes, permisos y datos personales).

**Entrega A (hecha 2026-12-30, sin migración).** «Nuevo local» ofrece «Ventas por chat» y «Tienda web» (`crearLocal` con `tipo: "virtual"` y `canalVirtual`). `leerTicket` ya no exige turno ni caja; el de una venta por chat lo ve además quien ve su pedido (`vePedidoDeVenta`, en `pedidos/acceso.ts`). El ticket de chat no imprime caja ni cajero, y su política dice lo aprobado en la sección 14 (puntos 23 y 24): el plazo corre desde el despacho y el saldo vale en cualquier tienda. También se abre desde Comprobantes el ticket de una venta web, que daba el mismo 404.

**Entrega B (hecha 2026-12-30, migración 0066).** `facebook` en las listas de canales de la base y de `core`, y en los filtros y el Excel del CRM. Análisis lo cuenta como «chat», igual que WhatsApp e Instagram. El historial demo no cambia.
