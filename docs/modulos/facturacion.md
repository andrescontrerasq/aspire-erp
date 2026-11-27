# Módulo: facturación electrónica (comprobantes, bajas, guías y datos para contabilidad)

**Estado:** borrador para revisión (2026-11-26). Nada de esta spec se programa hasta que Andrés la apruebe.
**Roadmap:** V1, paso 8. **Tablas:** `docs/modelo-datos.md`, sección 10 (con los cambios de la sección 13 de esta spec). **Decisión de fondo:** ADR 0016 (la contabilidad se calcula desde los documentos).

## 1. Objetivo
Que cada boleta, factura y nota de crédito que hoy se crea `pendiente` en el POS llegue a SUNAT por el proveedor PSE/OSE, que quede su constancia (CDR) y que el ticket deje de decir «SIN VALOR TRIBUTARIO». Las transferencias pasan a salir con su guía de remisión electrónica.

Además, este paso deja fijado lo que la contabilidad y las finanzas van a necesitar (sección 11). Esas áreas se construyen en la Fase 2, pero sus asientos se calcularán desde los documentos de hoy. Lo que hoy no se guarde no se podrá reconstruir.

## 2. Alcance

**Entra en V1 (este paso)**
- Elegir el proveedor PSE/OSE y dejarlo detrás de la interfaz de `packages/sunat`, con un adaptador falso para las pruebas.
- Envío de boletas, facturas y notas de crédito por una **cola con reintentos** en `apps/worker` (pg-boss).
- Respuesta de SUNAT: aceptado, observado o rechazado, con XML, CDR y PDF guardados como enlaces.
- **Baja** de los comprobantes de ventas anuladas: resumen diario para boletas y comunicación de baja para facturas.
- **Representación impresa:** ticket de 80 mm con QR, hash y leyenda. Para la factura, el PDF A4 del proveedor.
- **Guía de remisión electrónica** (remitente, motivo `04`) para las transferencias; desde entonces será obligatoria para enviar.
- Pantalla **«Comprobantes»**: estado ante SUNAT, filtros, reintentar y descargar.
- Datos para contabilidad y finanzas (sección 11): solo lo que no se puede reconstruir después.

**No entra**
- Asientos contables, plan de cuentas, libros y registros electrónicos: Fase 2 (ADR 0016).
- Cuentas por cobrar y por pagar, conciliación bancaria y flujo de caja: Fase 2.
- Notas de débito, comprobantes en dólares y exportaciones.
- Consulta automática del DNI o RUC (RENIEC/SUNAT): se sigue escribiendo a mano.
- Venta sin internet dentro del sistema: sigue el talonario de contingencia (`pos.md`, sección 2).
- Guías por venta con despacho (motivo `01`): con la tienda virtual (Fase 2).

## 3. Antes de programar (decisiones de Andrés, con el contador)
1. **Proveedor PSE/OSE.** Se cotizan Nubefact y al menos una alternativa. Hay que comparar:
   - El precio por comprobante o por plan mensual.
   - La API para boleta, factura, nota de crédito, baja y **guía de remisión**.
   - El ambiente de pruebas.
   - La firma: si el proveedor firma con su certificado o con uno propio.
   - Cuánto tiempo guarda los XML y los CDR.
   - Si es OSE (valida en lugar de SUNAT), PSE (emite por la empresa) o las dos cosas.
2. **Régimen tributario** (General o MYPE Tributario). No cambia los comprobantes: el IGV es 18% en los dos y el XML es el mismo. Sí cambia la contabilidad y las finanzas: qué libros son obligatorios, los pagos a cuenta y la tasa de la renta. Se confirma antes de activar el RUC. **No frena este paso.**
3. **Trámites en SUNAT** (los hace Andrés o el contador con la Clave SOL; el ERP nunca la guarda):
   - Activar el RUC.
   - Darse de alta como emisor electrónico.
   - Autorizar al proveedor.
   - Registrar los establecimientos anexos (el código de cada local ya existe: `local.codigo_establecimiento_sunat`).
   - Dar de alta las series.
4. **Credenciales del proveedor:** solo en variables de entorno del worker, nunca en la base ni en los logs (`seguridad.md`). Hay una para pruebas y otra para producción, y cada una está en su ambiente.

## 4. Ciclo de un comprobante
- **Nace** `pendiente` en la transacción de la venta o de la devolución. Eso ya existe y no cambia.
- Al confirmarse esa transacción, se **encola** el envío. La venta no espera a SUNAT: el ticket sale igual.
- El worker arma el documento con una **función pura de `core`** (`documentoElectronico(comprobante)`) y lo envía con el adaptador del proveedor.
- Estados (`estado_sunat`):

| Estado | Qué significa |
|---|---|
| `pendiente` | El comprobante se creó y todavía no se envía. |
| `enviado` | El proveedor lo recibió y aún no llega la respuesta de SUNAT. |
| `aceptado` | SUNAT lo aceptó. |
| `observado` | Aceptado con observaciones. Vale, pero se revisa. |
| `rechazado` | SUNAT no lo acepta: para SUNAT, ese comprobante no existe (sección 6). |
| `de_baja` | La baja se aceptó. |

  Solo se avanza en el orden de la tabla. La transición es una regla de `core` con TDD.
- **Idempotencia:** el envío se identifica por serie y correlativo. Si un reintento encuentra que el proveedor ya tiene ese documento, se **consulta** su estado; no se emite otro. Cada intento queda en `envio_sunat`, sin datos personales ni credenciales.
- **Reintentos:** se reintenta con espera creciente solo cuando el error es pasajero (red, proveedor caído, tiempo agotado). Un rechazo de SUNAT no se reintenta.
- **Alertas:** un comprobante sigue `pendiente` o `enviado` más de N horas (propuesta: 6). Se muestra en «Comprobantes» y en el inicio del ERP de admin y contador. **Plazo de envío** según el tipo de documento: se confirma con el proveedor y el contador (pregunta 2).
- **Lo que se envía es la copia** en `comprobante` y `comprobante_linea`, nunca la venta. Si el cliente se corrige después, el comprobante no cambia.
- **Descuentos:** la línea declara `precio_unitario` antes del descuento y el descuento por separado (`pos.md`, punto agregado al implementar). La suma de las líneas tiene que cuadrar con el total del comprobante (prueba de `core`).

### Bolsas de plástico (ICBPER)
Las bolsas se cobran (punto 4 de la revisión), así que llevan el impuesto al consumo de bolsas de plástico (ICBPER). Monto por bolsa: el vigente que fija SUNAT (hoy S/ 0.50; se confirma con el contador).
- **La bolsa es un producto del catálogo** marcado `afecto_icbper`, con su SKU, precio y stock como cualquier otro: se compra al proveedor y sale por kardex. En el POS se agrega con un botón «Bolsa» o se escanea.
- **Montos de la línea** (regla de `core` con TDD). Propuesta: el precio de la etiqueta incluye todo, como el IGV en el resto de la tienda (pregunta 12).
  - Primero se separa el ICBPER (cantidad × monto vigente).
  - Del resto salen la base y el IGV, igual que en cualquier línea.
  - Ejemplo con una bolsa a S/ 1.00: ICBPER S/ 0.50; base S/ 0.42; IGV S/ 0.08.
- **El ICBPER no es venta ni lleva IGV:** va en su propia columna en la línea y en el total del comprobante, y se declara aparte en el XML.
- Una bolsa no admite descuento. Si se devuelve, la nota de crédito devuelve también su ICBPER.
- Esto toca `pos.md` y `catalogo.md`. Se anota en su revisión cuando esta spec se apruebe.

## 5. Representación impresa
- **Ticket de 80 mm:**
  - Ya no dice «SIN VALOR TRIBUTARIO».
  - Agrega «Representación impresa de la boleta (o factura) electrónica», el **hash**, el **QR** con el formato que pide SUNAT (RUC, tipo, serie, número, IGV, total, fecha, documento del cliente y hash) y dónde consultar el comprobante.
  - El QR y el texto salen de una función pura de `core`.
- **El ticket se imprime antes de que llegue la respuesta de SUNAT.** El hash se calcula al firmar. Si el proveedor firma en su servidor, el ticket tiene que esperar ese paso, que tarda segundos (pregunta 3).
- **Factura:** además del ticket, el PDF A4 del proveedor, que se puede descargar o enviar por correo.
- La reimpresión desde «Ventas del turno» y «Comprobantes» usa los mismos datos.

## 6. Rechazos, bajas y notas de crédito
- **Comprobante rechazado:**
  - Su correlativo queda usado y no se reutiliza.
  - Si la causa fue un dato mal puesto (por ejemplo, un RUC inválido), se emite **otro comprobante** para la misma venta, con un correlativo nuevo.
  - La venta queda ligada a los dos: el rechazado como historial y el nuevo como vigente.
  - Hace falta un cambio al modelo: hoy hay un comprobante por venta (sección 13).
  - Quién lo hace y con qué permiso: pregunta 4.
- **Venta anulada** (`por_dar_de_baja = true`):
  - Boleta: va en el **resumen diario** con estado de baja.
  - Factura: **comunicación de baja**, que tiene un plazo (pregunta 2).
  - Si la baja se rechaza o se vence el plazo, el camino es una nota de crédito.
- **Nota de crédito rechazada o dada de baja:** su saldo no se puede usar como pago. `estadoSaldoNota` deja de verla `vigente` (cambio con TDD). Si ya se usó antes del rechazo, se avisa a admin y contador (pregunta 5).
- **Anulación de una venta ya aceptada en un mes anterior:** no se da de baja; se emite una nota de crédito en el mes en curso (pregunta 2).

## 7. Guía de remisión electrónica (transferencias)
- **Al «Enviar» una transferencia** se crea su guía (`guia_remision`, sección 10 del modelo):
  - Serie `T001` del local de partida, correlativo en la misma transacción y motivo `04`.
  - Las líneas son las de la transferencia.
  - Peso bruto estimado (pregunta 6).
- **La forma de traslado varía** (punto 3 de la revisión): quien envía la elige en cada transferencia.
  - **Privada** (vehículo propio o de la familia): DNI, nombre y licencia del conductor, y la placa. Son datos personales: solo los ven `admin` y `operaciones`, y no van a los logs. Se eligen de un maestro corto de conductores y vehículos, no se escriben cada vez.
  - **Pública** (courier o empresa de transporte): RUC y razón social del transportista, de un maestro corto de transportistas.
  - **Taxi o aplicativo:** se confirma con el contador si va como pública, como privada o con otros datos (pregunta 6). Hasta tener la respuesta, esta opción no aparece.
- La guía se envía por la misma cola que los comprobantes.
- **Sin guía aceptada la transferencia no sale de `enviada`:** la mercadería no debe moverse sin guía válida. Si SUNAT tarda, la hoja A4 de la transferencia sigue sirviendo como control interno.
- La recepción ciega y los faltantes no cambian (`inventario.md`).

## 8. Pantalla «Comprobantes»
- **Lista:** fecha, local, tipo, serie y número, cliente, total y estado ante SUNAT.
  - Filtros por fecha, local, tipo y estado.
  - Atajos: «Con problemas» (rechazados, observados, pendientes vencidos) y «Por dar de baja».
- **Detalle:** cabecera, líneas, historial de envíos (`envio_sunat`) y respuesta de SUNAT.
  - Descargar XML, CDR y PDF.
  - Botón **Reintentar** (`comprobantes.reintentar`).
- **Guías:** una pestaña igual, con su transferencia ligada.
- **Exportar a Excel** lo filtrado. Mientras no exista el módulo contable, es lo que usa el contador para cuadrar con la propuesta de SUNAT (sección 11).

## 9. Permisos
Se usan los que ya existen en `acceso.md`:
- `comprobantes.ver`: admin y contador en todos los locales; encargada y vendedora en el suyo.
- `comprobantes.reintentar`: admin y contador.

Dos nuevos:
- **`comprobantes.reemplazar`** (emitir otro comprobante tras un rechazo): admin y contador, con motivo obligatorio y auditoría (aprobado, punto 2 de la revisión).
- **`guias.ver_transportista`** (ver los datos del conductor y elegir conductor, vehículo o transportista): admin y operaciones.

## 10. Reglas puras en `core` (con TDD donde hay montos)
- `documentoElectronico`: del comprobante al documento del proveedor. Con TDD:
  - Totales que no dividen exacto.
  - Línea con descuento.
  - Nota de crédito parcial.
  - Boleta desde S/ 700.00 con documento del cliente.
  - Factura solo con RUC.
  - Bolsa con ICBPER: una y varias bolsas, junto con otras líneas, y devolución de una bolsa.
- Transiciones de `estado_sunat` y cuándo se reintenta un error.
- Texto del QR y de la leyenda del ticket.
- Plazos de envío y de baja (cuando estén confirmados), y qué comprobantes van en el resumen diario de una fecha.
- `estadoSaldoNota` con las notas rechazadas o dadas de baja.
- Guía: armado desde la transferencia y validación de los datos del traslado.

## 11. Qué necesitan contabilidad y finanzas (se decide ahora)
Principio (ADR 0016): **los asientos se calculan desde los documentos; no se digitan.** Cuando exista el módulo contable, los documentos anteriores se pasan a asientos una sola vez. Para eso, cada hecho económico tiene que quedar en un documento que no cambia, con fecha, local, montos separados y adónde fue el dinero.

### Ya está
- Montos separados por línea: base, IGV, total y afectación. Costo unitario y total en cada línea de venta y de devolución. Con eso salen las ventas, el IGV y el costo de ventas.
- Los comprobantes no cambian y guardan una copia del cliente. La nota de crédito está ligada a su comprobante y a su motivo.
- Factura del proveedor con IGV, percepción, vencimiento y sus recepciones.
- Pagos de la venta con su medio y su número de operación. Arqueo, movimientos de caja y retiro a bóveda por turno.
- Local en cada venta, turno y almacén.

### Falta (puntos 1 a 4 aprobados el 2026-11-26, punto 1 de la revisión)
1. **Adónde llega cada pago** (para cuadrar con el banco en Fase 2). Hoy un pago dice «yape», pero no a qué Yape ni a qué cuenta. Propuesta:
   - Una tabla **`cuenta_financiera`**: caja de cada tienda, bóveda, cuenta bancaria, Yape o Plin, y POS de tarjeta.
   - Otra **`destino_pago`**: local × medio de pago → cuenta, con vigencia desde una fecha.
   - Así cada pago se asigna a una cuenta sin tocar `venta_pago`, y si mañana cambia el Yape de una tienda, la historia sigue bien.
   - El número de cuenta se muestra enmascarado.
2. **Centro de costo en las compras.** `factura_proveedor` no tiene local. Si se liga a recepciones, el local sale de ellas, pero una factura de gasto no lo tiene. Propuesta: `factura_proveedor.local_id` opcional, que se llena solo desde las recepciones y es obligatorio en la factura de gasto (punto 4). Sin esto no hay rentabilidad por tienda.
3. **Tipo de gasto.** Una línea sin SKU (flete, embalaje) solo tiene una descripción libre. Propuesta: `categoria_gasto` con un catálogo corto que el contador revisa (flete, embalaje, servicios, alquiler, publicidad, otros). La cuenta contable se le asigna en Fase 2.
4. **Facturas que no son de mercadería** (alquiler, luz, internet, contador). Hoy una factura del proveedor exige al menos una recepción, así que no se pueden registrar. Para el registro de compras y para la utilidad real hacen falta todas. **Se habilita la «factura de gasto» en este paso:**
   - Es una factura del proveedor **sin recepciones**, con local obligatorio y solo líneas de gasto, cada una con su categoría.
   - La registra quien tiene `compras.gestionar` y la ve quien tiene `compras.ver_documentos` (incluido el contador). Se anula igual que una factura de mercadería.
   - No mueve stock ni costo.
   - Cambia el punto 33 de `compras.md` (anotado en su revisión con fecha). Qué categorías se usan: pregunta 7.
5. **Periodo.** El periodo de un documento es el mes de su `fecha_emision` en Lima. Una nota de crédito cae en su propio mes, no en el del comprobante original. Los documentos ya guardan la fecha; aquí solo se deja escrito. El **cierre de periodo**, que impide registrar documentos con fecha de un mes declarado, llega con la contabilidad. Mientras tanto, la factura del proveedor puede tener fecha pasada, como hoy.
6. **Moneda y tipo de cambio.** Todo es en soles (`CHECK` en `comprobante`). Las importaciones (Fase 2) traerán el tipo de cambio de SUNAT por fecha. No se agrega nada ahora.
7. **Cobros con retención.** Si un cliente con factura es agente de retención del IGV, paga menos que el total y entrega un comprobante de retención. Hoy el POS no lo contempla (pregunta 8).

### Por qué basta con esto
Con los puntos 1 a 4, cada sol que entra o sale queda en un documento con su local y su cuenta. En la Fase 2, el asiento de cada documento es una función pura (documento + plan de cuentas → asiento), que se prueba con TDD y se aplica también a los documentos anteriores. Las finanzas (cuentas por cobrar y por pagar, flujo, conciliación) salen de los mismos documentos y de las cuentas.

## 12. Pruebas
- **`core`:** TDD de `documentoElectronico` (casos de la sección 10), transiciones de estado, QR, resumen diario por fecha y saldo de una nota rechazada.
- **`packages/sunat`:**
  - Adaptador falso que acepta, observa, rechaza, tarda o falla.
  - Pruebas del adaptador real **contra el ambiente de pruebas del proveedor**, a mano, fuera de la CI. Las credenciales de prueba solo van en el `.env` local.
- **Integración:**
  - La venta encola su envío.
  - Un reintento no duplica el envío.
  - Una baja de boleta entra en el resumen de su fecha.
  - Una transferencia no sale sin guía aceptada.
- **E2e:** venta → comprobante aceptado (con el adaptador falso) → ticket con QR; devolución con nota de crédito aceptada; «Comprobantes» con un rechazado y su reintento.

## 13. Cambios al modelo de datos (propuestos; migraciones nuevas, nunca editar las aplicadas)
- **`comprobante`:**
  - Se reemplaza el único por venta (`comprobante_una_por_venta`) por uno **parcial**: un solo comprobante no rechazado por venta.
  - Columna `reemplaza_a_id` para el que se emite tras un rechazo.
- **Lote de baja y resumen diario:** `resumen_diario` y `comunicacion_baja` (fecha, identificador, estado ante SUNAT, ticket del proveedor) con sus líneas, ligadas a los comprobantes.
- **`envio_sunat`:** como está en el modelo (sección 10), más la referencia al resumen o a la baja.
- **`guia_remision` y `guia_remision_linea`:** como en el modelo. `transferencia.guia_remision_id` ya tiene el hueco. Más **`conductor`** y **`vehiculo`** (maestros cortos con `activo`).
- **Contabilidad y finanzas** (sección 11, aprobada): `cuenta_financiera`, `destino_pago`, `factura_proveedor.local_id` y `factura_proveedor.clase` (`mercaderia` | `gasto`; la de gasto no lleva recepciones y exige local), y `factura_proveedor_linea.categoria_gasto` (obligatoria en las líneas sin SKU).
- **Bolsas (ICBPER, sección 4):**
  - Columna `icbper` (`numeric(14,2)`, cero por defecto) en `venta`, `venta_linea`, `devolucion`, `devolucion_linea`, `comprobante` y `comprobante_linea`.
  - Los `CHECK` de cuadre pasan a total = base + IGV + ICBPER, con una migración nueva.
  - `producto.afecto_icbper` (booleano).
- **Transportistas:** `transportista` (RUC y razón social, con `activo`) y `guia_remision.modalidad` con su transportista o su conductor y vehículo, según corresponda.
- **Auditoría:** acciones `enviar`, `reintentar`, `dar_de_baja` y `reemplazar` sobre comprobantes y guías.

## 14. Entregas (propuesta)
- **A:** reglas puras en `core` con TDD (sección 10). Puede empezar con el proveedor aún sin elegir.
- **B1:** migración de la sección 13 (sin lo contable), interfaz completa de `packages/sunat` y adaptador falso.
- **B2:** cola del worker (envío, consulta, reintento, alertas) y resumen diario y bajas.
- **B3:** adaptador del proveedor elegido y pruebas contra su ambiente de pruebas.
- **C1:** ticket con QR y hash, y el PDF de la factura. **C2:** pantalla «Comprobantes».
- **D:** guía de remisión de las transferencias (tablas, servicio y pantalla).
- **E1:** datos para contabilidad y finanzas (sección 11): migración, cuentas financieras y destinos de pago (pantalla de admin), local y categoría en la factura del proveedor. **E2:** pantalla «Factura de gasto».
- **F:** bolsas con ICBPER. Las reglas de montos van con TDD en A; la migración, el producto «Bolsa» y su línea en el POS y en el ticket van aquí.
- E y F tocan otras tablas y archivos que B1, así que pueden ir en paralelo, pero **nunca dos migraciones al mismo tiempo** (ADR 0012).

## 15. Preguntas
**Para Andrés**
- **1.** ¿Qué proveedor PSE/OSE? (sección 3; antes de B3).
- **11.** Guías: ¿basta un peso estimado (por ejemplo, por bulto) o hace falta pesar?
- **12.** Bolsas: ¿el precio de la etiqueta incluye el ICBPER, como el IGV en todo lo demás (propuesta de la sección 4)? ¿Cuántos tamaños de bolsa hay y a qué precio?

**Para el contador** (se suman a la pregunta 13 de `pos.md`)
- **2.** Plazos vigentes: de envío de boletas y facturas, del resumen diario, y de la comunicación de baja. Y si una venta anulada de un mes ya declarado va con nota de crédito.
- **3.** ¿Le basta que el ticket salga con QR y hash al firmar, aunque SUNAT responda unos minutos después?
- **5.** Una nota de crédito que SUNAT rechaza después de que el cliente usó su saldo: ¿qué se hace?
- **6.** Transferencias en taxi o aplicativo: ¿cómo va la guía (modalidad y datos)?
- **7.** Facturas de gasto: ¿qué categorías quiere? Propuesta: flete, embalaje, servicios, alquiler, publicidad y otros.
- **8.** ¿Habrá clientes con factura que sean agentes de retención? ¿Con qué frecuencia?
- **10.** ¿Qué registros electrónicos le corresponden a la empresa según su régimen y tamaño, y desde cuándo? ¿Le sirve el Excel de «Comprobantes» para cuadrar con la propuesta del registro de ventas que arma SUNAT?

## 16. Revisión
Respuestas de Andrés (2026-11-26):
1. **Sección 11, puntos 1 a 4: aprobados.**
   - Cuentas financieras y destinos de pago.
   - Local en la factura del proveedor.
   - Categoría en las líneas de gasto.
   - **Factura de gasto desde este paso**, sin esperar a la Fase 2.
2. **Comprobante que reemplaza a uno rechazado:** lo emiten **admin o contador**, desde «Comprobantes», con motivo y auditoría (sección 9).
3. **Traslado de las transferencias: varía.** En cada transferencia se elige privada (conductor y vehículo) o pública (transportista). El caso del taxi o aplicativo queda para el contador (sección 7, pregunta 6).
4. **Las bolsas de plástico se cobran:** cada bolsa es una línea del comprobante con su ICBPER (sección 4).

Siguen abiertas: la pregunta 1 (proveedor PSE/OSE), la 11 y la 12 para Andrés, y las del contador. La spec no está aprobada completa todavía.

## 17. Agregado al implementar

**Entrega A** (2026-11-26, pruebas aprobadas por Andrés), en `packages/core/src/facturacion`:
- `montoEnLetras`: en mayúsculas, con tildes y sin el prefijo «SON:». Por ejemplo, «CUATROCIENTOS DIECINUEVE CON 30/100 SOLES». Llega hasta S/ 999,999,999.99.
- `calcularLineaBolsa`: el precio de la etiqueta incluye el ICBPER (responde a la pregunta 12, salvo los tamaños y precios). El monto por bolsa se recibe como dato (`ICBPER_POR_BOLSA`).
- `documentoElectronico`:
  - No recalcula montos: verifica que cada línea cuadre (base + IGV + ICBPER = total) y que la cabecera sea la suma de las líneas (`COMPROBANTE_DESCUADRADO`).
  - El descuento sin IGV es el redondeo de (cantidad × precio − ICBPER) ÷ 1.18, menos la base.
  - Repite las validaciones del cliente (`validarClienteComprobante`) y las de la nota de crédito: referencia obligatoria y serie con la letra del comprobante que corrige.
- `siguienteEstadoSunat`: repetir el mismo estado no es error.
- `planDeBajas`: recibe el plazo (`diasPlazoBaja`) como dato, hasta que el contador confirme el vigente (pregunta 2).
- `validarTraslado` y `normalizarPlaca`.
- `estadoSaldoNota` devuelve `sin_validez` cuando la nota fue rechazada o se dio de baja. Los servicios todavía no le pasan `estadoSunat`; eso llega con la entrega B2, junto con la lista de notas sin validez en «Saldos de notas».
- Quedan fuera: el texto del QR (lo entrega el proveedor), qué errores se reintentan (dependen del proveedor) y la devolución de bolsas (entrega F).
