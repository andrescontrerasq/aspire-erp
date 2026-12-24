# Módulo: Facturación electrónica (SUNAT vía Nubefact)

**Estado:** APROBADA (Andrés, 2026-11-27). Las preguntas del contador (sección 11) bloquean la salida a producción, no la construcción.
**Roadmap:** V1, paso 8. **Proveedor:** Nubefact como PSE (decisión de Andrés, 2026-11-27), primero en su cuenta demo.
**Documentación del proveedor:** `docs/Proveedor PSE/` (API JSON V1 y guía de remisión; retención y percepción no se usan en la V1).
**Tablas:** `docs/modelo-datos.md`, sección 10 (`comprobante`, `comprobante_linea`, `envio_sunat`).

## 1. Qué registra y qué decisión ayuda a tomar
- **Registra:** que cada boleta, factura y nota de crédito del POS llegó a SUNAT (o por qué no), con su hash, QR y enlaces al XML, CDR y PDF; cada intento de envío; cada baja.
- **Ayuda a decidir:** cuántos comprobantes quedan pendientes o rechazados y desde cuándo (riesgo de multa por plazo), y qué tienda o caja los genera. Es la base para el Análisis de ventas formales y para el asiento contable de Fase 2.

## 2. Alcance de este módulo
**Entra:** emitir boleta (`03`), factura (`01`) y nota de crédito (`07`) de lo que ya crea el POS; consultar su estado; dar de baja; cola de reintento; pantallas de estado y pendientes; el ticket con QR y hash cuando el comprobante se acepta.
**No entra (entregas aparte):** guía de remisión de las transferencias (motivo 04), con su propia sección en esta spec cuando toque; notas de débito; ventas a crédito, detracción, percepción, retención, anticipos, exportación y dólares (la V1 vende en soles, al contado, operación gravada).

## 3. Lo que dice la documentación de Nubefact y cómo lo usamos
| Tema | Nubefact | Nuestra decisión |
|---|---|---|
| Autenticación | `POST` a una **ruta** única por cuenta, con el **token** en el header `Authorization` y `Content-Type: application/json` | `NUBEFACT_RUTA` y `NUBEFACT_TOKEN` solo en variables de entorno. Nunca en logs, en `envio_sunat` ni en el navegador: solo el worker y `core` llaman |
| Operaciones | `generar_comprobante`, `consultar_comprobante`, `generar_anulacion`, `consultar_anulacion` | Se mapean a `emitir`, `consultar` y `anular` de la interfaz `ProveedorComprobantes` (`packages/sunat`) |
| Correlativo | **Lo enviamos nosotros** (`serie` de 4 caracteres y `numero` entero sin ceros), consecutivo desde 1 por tipo. Las notas de crédito de facturas (serie F) y de boletas (serie B) llevan correlativo propio | Ya lo asigna el POS en la transacción de la venta. El adaptador solo lo transmite |
| Duplicados | Error `23` «ya existe» | Es **éxito idempotente**: se consulta el documento y se toma su estado |
| Tipo de documento | `1` factura, `2` boleta, `3` nota de crédito | Mapeo en el adaptador desde `01`, `03`, `07` |
| Cliente | `6` RUC, `1` DNI, `4` carné de extranjería, `7` pasaporte, `-` VARIOS (ventas menores a S/ 700) | `clientes` ya guarda el tipo; VARIOS se manda con documento `-` y nombre `VARIOS` |
| Líneas | `valor_unitario` (sin IGV) y `precio_unitario` (con IGV) hasta con 10 decimales; `descuento` **antes de impuestos**; `subtotal`, `igv` y `total` por línea; `tipo_de_igv` `1` = gravado oneroso; unidad `NIU` | `comprobante_linea` ya guarda esos valores. El descuento por línea se convierte a base sin IGV (ver 4) |
| Totales | `total_gravada`, `total_igv`, `total`; **la suma de las líneas debe coincidir con los totales** | Una función pura de `core` arma el documento y comprueba el cuadre antes de enviar |
| Nota de crédito | `documento_que_se_modifica_tipo`, `_serie`, `_numero` y `tipo_de_nota_de_credito` (`6` devolución total, `7` devolución por ítem) | Coincide con los motivos `06` y `07` del POS |
| Respuesta | `aceptada_por_sunat`, `sunat_description`, `sunat_note`, `sunat_responsecode`, `sunat_soap_error`, `enlace`, `enlace_del_pdf`, `_xml`, `_cdr`, `cadena_para_codigo_qr`, `codigo_hash` | Se guardan en las columnas de estado de `comprobante` (las únicas mutables) |
| Baja | `generar_anulacion` con `motivo` (hasta 100 caracteres) devuelve un ticket de SUNAT; `consultar_anulacion` da el resultado | La baja es asíncrona: se registra el ticket y la cola consulta hasta que SUNAT responda |
| Errores | `10` token, `11` ruta, `12` content-type, `20` formato, `21` operación con mensaje, `22` fuera de plazo, `23` ya existe, `24` no existe, `40` interno, `50` y `51` cuenta suspendida | Ver sección 6 |
| Producción | Antes de activar piden documentos de prueba: factura y boleta en soles y dólares, exoneradas, combinadas, notas de crédito y débito, bajas y consultas | Lista de aceptación en la sección 9 |

## 4. Reglas de negocio (van en `packages/core/src/facturacion`, con TDD)
1. **Armar el documento** desde `comprobante` y `comprobante_linea` ya guardados. Nunca se recalcula nada del POS: se transcribe lo declarado.
2. **Descuento por línea:** el POS guarda `precio_unitario` antes del descuento y el total de la línea. Para Nubefact, `descuento = (precio × cantidad − total) / 1.18` (base sin IGV), `valor_unitario = precio / 1.18` con 10 decimales, y `subtotal = valor_unitario × cantidad − descuento` redondeado a 2. Prueba obligatoria con cantidades y descuentos que no dividen exacto.
3. **Cuadre:** la suma de `subtotal` = `total_gravada`, la suma de `igv` = `total_igv`, la suma de `total` = `total`. Si no cuadra a 0.01, **no se envía**: se marca error de cuadre y se alerta (es un defecto de montos, no de red).
4. **Cliente:** boleta de S/ 700 o más exige documento (ya lo valida el POS). Factura solo con RUC. VARIOS solo para boletas menores a S/ 700.
5. **Textos:** UTF-8, sin comillas dobles sin escapar, descripción hasta 250 caracteres, dirección hasta 100.
6. **Fecha de emisión:** la del comprobante, en `America/Lima`, formato `DD-MM-AAAA`. Nubefact la exige «actual»: un reintento tardío puede chocar con el plazo (error `22`).
7. **Estados** (mapeo desde la respuesta; el grafo de la migración 0019 se revisa contra esto, ver 7):
   - `aceptada_por_sunat = true` y sin `sunat_note` → `aceptado`.
   - `aceptada_por_sunat = true` con `sunat_note` → `observado`.
   - `aceptada_por_sunat = false` con `sunat_responsecode` de rechazo → `rechazado` (terminal; se corrige con una nota de crédito o una venta nueva, nunca editando).
   - Error de red, `40`, o respuesta sin definir → sigue `pendiente`, se reintenta.
   - Baja aceptada → `de_baja`.

## 5. Flujo
1. **Venta o devolución (POS, ya existe):** crea el comprobante `pendiente` con su correlativo en la misma transacción y publica un trabajo `emitir_comprobante` en pg-boss **dentro de esa transacción** (si la venta no se confirma, el trabajo tampoco existe).
2. **Worker:** toma el trabajo, arma el documento, llama a Nubefact y guarda el resultado y el intento en `envio_sunat`. Reintenta con espera creciente y un tope de intentos; después de eso queda `pendiente` visible y alertado.
3. **Cobro en caja:** la caja **nunca espera a SUNAT para cobrar**. Imprime el ticket al instante; ver pregunta 1 sobre qué trae ese ticket.
4. **Anulación o devolución:** una venta anulada el mismo día marca `por_dar_de_baja` (ya existe) y el worker emite la baja; una devolución genera la nota de crédito (`07`) y se emite como cualquier comprobante.
5. **Conciliación:** un trabajo periódico consulta (`consultar_comprobante`) los `pendiente` y `enviado` con más de N minutos y los que quedaron `por_dar_de_baja`, para cerrar los que se enviaron pero cuya respuesta se perdió.

## 6. Errores y reintentos
| Caso | Qué hace el worker |
|---|---|
| Red, timeout, `40`, HTTP 500 | Reintenta con espera creciente |
| `23` ya existe | Consulta y toma el estado real; no cuenta como error |
| `20` formato o `21` con mensaje | **No reintenta solo**: es un defecto del documento; queda visible con el mensaje para corregir el código |
| `22` fuera de plazo | No reintenta; alerta a admin y contador (decisión de ellos) |
| `10`, `11`, `12`, `50`, `51` | Pausa la cola y alerta a admin: es configuración o cuenta, reintentar no sirve |
| `21` cuyo texto dice «Su estado y condición…» (estado del emisor en SUNAT) | Pausa la cola como los anteriores: es la cuenta, no el documento (revisión 2026-12-22) |
| Rechazo de SUNAT | `rechazado`, sin reintento; alerta |
| Rechazo de SUNAT **2010** (emisor no activo) o **2011** (emisor no habido) | `rechazado`, sin reintento, y además **pausa la cola**: el siguiente se rechazaría igual (revisión 2026-12-23) |

Nunca se tragan excepciones: todo intento deja su fila en `envio_sunat`, sin token ni datos personales.

## 7. Datos
- **Tablas existentes:** `comprobante` (columnas de estado, `por_dar_de_baja`, `hash`, `enlace_xml`, `enlace_cdr`; falta confirmar `enlace_pdf` y el `ticket` de la baja) y `comprobante_linea`. **`envio_sunat` aún no existe en el esquema** (solo en el modelo): se crea en este módulo.
- **Migración nueva** (la numera la coordinadora; no se lanza otra en paralelo): `envio_sunat`, cualquier columna que falte (`enlace_pdf`, `qr_cadena`, `ticket_baja`) y el ajuste del grafo de `estado_sunat` de la 0019 si hace falta. Un cambio a la 0019 se hace con una migración nueva, no editándola.
- **Permisos:** ya existen `comprobantes.ver` y `comprobantes.reintentar` (admin y contador). Reenviar a mano no cambia el comprobante, solo pide al worker que lo intente de nuevo. **Se señala para revisión manual.**
- **Variables de entorno nuevas:** `NUBEFACT_RUTA` y `NUBEFACT_TOKEN` (sin valor en `.env.example`), más `NUBEFACT_MODO` (`demo` o `produccion`) para que el worker no emita en producción por accidente.

## 8. Pantallas (entrega E; borrador para aprobar, 2026-11-27)
Se parte en dos entregas, cada una con su rama y su PR.

### E1 — Caja: ticket con QR, estado en «Ventas del turno» y correo
**Qué registra:** el estado de cada comprobante ante SUNAT a la vista de quien vende y el correo que la cliente aceptó. **Qué decisión ayuda a tomar:** si la cliente se puede ir con su comprobante válido o hay que ofrecerle el correo.

1. **Ticket aceptado** (`/hojas/ticket/[id]`, 80 mm). Desaparece «SIN VALOR TRIBUTARIO» y el ticket pasa a ser la representación impresa:
   - Título: «BOLETA DE VENTA ELECTRÓNICA» o «FACTURA ELECTRÓNICA», con la serie y el número.
   - Lo de hoy: empresa, RUC, tienda, fecha, cliente, líneas, totales con op. gravada e IGV, pagos y política.
   - **QR** con `qr_cadena`, de unos 25 mm, dibujado con `bwip-js` (ya está en el ERP; sin dependencia nueva).
   - **Hash** (`hash`) en una línea.
   - Leyenda «Representación impresa de la … electrónica» y dónde consultarla. El texto exacto se confirma con el contador (pregunta 12).
   - Se mantiene el Code 128 del número (lo usa el lector en «Devolución»).
2. **Ticket en proceso** (`pendiente` o `enviado`). Mismo ticket, sin QR ni hash, con un recuadro: «COMPROBANTE EN PROCESO: válido como constancia de pago; el comprobante electrónico se emite en minutos». Si la cliente dio su correo: «Te llegará a c\*\*\*@gmail.com» (correo enmascarado).
3. **Ticket rechazado o de baja.** Ya no se reimprime como comprobante. Sale una constancia de pago con «Comprobante rechazado por SUNAT: la tienda lo regulariza», para no dejar a la cliente sin papel.
4. **Al cobrar.** La pantalla de venta ya espera a la acción (hasta 5 s más). Mientras tanto, el botón dice «Emitiendo comprobante…». Luego abre el ticket como hoy, sea aceptado o en proceso. Si sale en proceso, un aviso en la caja: «Comprobante en proceso: reimprímelo desde Ventas del turno cuando esté aceptado».
5. **«Ventas del turno»** (`/caja/ventas`): una columna **Comprobante** con una etiqueta por estado:
   - En proceso (gris), Aceptado (verde), Observado (verde con aviso), Rechazado (rojo), De baja (gris tachado) y Por dar de baja.
   - «Ticket» reimprime con lo que haya en ese momento.
   - La lista se puede actualizar sin salir (botón «Actualizar»; no se refresca sola).
6. **Correo, antes de cobrar** (diálogo de cobro). Hay un campo opcional «Enviar el comprobante al correo» y una casilla obligatoria si se escribe correo: «La cliente acepta recibir su comprobante en este correo».
   - Sin la casilla no se guarda el correo.
   - Va en `cliente_email` y `enviar_al_cliente` del comprobante. Nubefact lo manda al aceptar.
   - Se valida con Zod en el servidor.
   - No se guarda en la ficha de la cliente: eso queda para el módulo de clientes.
   - *Por qué antes:* el correo viaja con el documento y no se puede agregar después de emitir.

### E2 — ERP: «Comprobantes», reintento manual y avisos
**Qué registra:** el estado de cada comprobante, sus intentos y quién pidió un reintento. **Qué decisión ayuda a tomar:** qué falta regularizar ante SUNAT y si la cuenta de Nubefact tiene un problema.

1. **«Comprobantes»** (`/ventas/comprobantes`, en «Ventas y caja»; `comprobantes.ver`):
   - **Filtros:** estado, tienda, tipo (boleta, factura, nota de crédito) y fechas (hoy por defecto).
   - **Orden:** primero los detenidos y rechazados, luego los pendientes del más viejo al más nuevo y al final los demás.
   - **Columnas:** número, fecha y hora, tienda, cliente (documento y nombre), total, estado, antigüedad si está pendiente y el último mensaje de Nubefact (cortado a una línea).
   - **Alcance por rol:**
     - Encargada: solo su tienda, sin «Reintentar».
     - Vendedora: no entra; ve el estado en «Ventas del turno».
     - Contador: todas las tiendas, sin costos (la lista no los tiene).
2. **Detalle de un comprobante.** Muestra los datos del comprobante y la tabla de intentos de `envio_sunat`:
   - Por intento: fecha, operación, origen (caja, worker o manual con quién), resultado, código, mensaje y duración.
   - Si está detenido: el motivo en palabras («Defecto del documento: revisar con soporte», «Fuera de plazo: decide el contador», «Cuenta de Nubefact con problema»…).
   - Enlaces al XML, CDR y PDF de Nubefact cuando existan.
3. **«Reintentar»** (`comprobantes.reintentar`: admin y contador). Pide confirmación con el motivo de la detención a la vista. Llama a `procesarComprobante` con origen `manual` y `solicitadoPor`, y muestra el resultado. Queda en `envio_sunat` (quién y cuándo) y en la auditoría. **Revisión manual.**
4. **Avisos.** En el encabezado del ERP, para admin y contador: «N comprobantes por revisar» (detenidos o rechazados de los últimos 30 días), con enlace a la lista filtrada. Para la encargada: los de su tienda. Hoy no hay correo de alerta; llega con la cola de correos.
5. **Cola pausada.** El worker guarda la pausa en una tabla de estado (un registro con motivo y hora) en vez de solo en memoria. El aviso del encabezado lo muestra en rojo («Envío a SUNAT pausado: revisar la cuenta de Nubefact»). Admin tiene «Reanudar» y el worker lo lee en cada revisión. *Necesita una migración pequeña: va en E2, sin otra migración en paralelo.*

### Fuera de la E (se proponen después)
- **Análisis** (pendientes por antigüedad, rechazados por tienda y caja): queda en pausa con el resto de «Análisis» hasta tener datos del piloto (ADR 0018, decisión del 2026-11-27). La lista de «Comprobantes» cubre lo urgente.
- Correo de alerta a admin y contador: con la cola de correos del worker.

## 9. Pruebas
- **Unitarias en `core` (TDD, se muestran antes de implementar):** armado del documento y cuadre con totales que no dividen exacto; descuento por línea convertido a base; boleta en S/ 699.99 y 700.00; factura sin RUC rechazada; nota de crédito total y parcial; mapeo de respuestas (aceptado, observado, rechazado, red, `23`, `22`); backoff de reintentos; textos con comillas y tildes.
- **Adaptador Nubefact:** contra un servidor HTTP falso con respuestas copiadas de la documentación. Las pruebas normales **no llaman** a Nubefact.
- **Integración con PostgreSQL:** el comprobante se crea y su trabajo se publica en la misma transacción; si la venta falla, no queda trabajo; dos workers no emiten el mismo comprobante.
- **Contra la cuenta demo (manual y opt-in, `NUBEFACT_MODO=demo`):** la lista de aceptación que pide Nubefact para pasar a producción, en la medida que aplique a la V1: boleta y factura en soles, boleta con descuento, nota de crédito de boleta y de factura, consulta de estado, baja de boleta y de factura, consulta de baja. Anotar en esta spec qué se probó y qué no.
- **E2e:** una venta en caja muestra el comprobante `pendiente` y luego `aceptado` (con el adaptador falso). El e2e no usa la cuenta demo.

## 10. Entregas
- **A:** esta spec aprobada, con las preguntas resueltas.
- **B:** reglas puras en `core` con TDD.
- **C:** `packages/sunat`: tipos y adaptador Nubefact más doble de pruebas.
- **D:** migración, servicios de `core` (emitir, consultar, anular, conciliar) y cola en `apps/worker`.
- **E:** pantallas.
- **F:** pasada manual contra la cuenta demo y lista de producción.
- Guía de remisión: su propia secuencia después, con la spec ampliada.

## 11. Preguntas abiertas
**Para Andrés**
1. ~~**El ticket del cobro**~~ **Resuelta (2026-11-27):** la caja espera la respuesta de Nubefact hasta 5 s y imprime con QR y hash; pasado el tope o sin red, imprime «comprobante en proceso» y el worker sigue. Ver sección 12.
2. ~~**Series de la cuenta demo**~~ **Resuelta (2026-11-27):** la demo deja crear series; se crean las del seed y no hace falta un seed aparte. Ver sección 12.
3. ~~**Correos**~~ **Resuelta (2026-11-27):** envío al correo solo si la cliente lo pide, en especial cuando el ticket sale «en proceso». Ver sección 12.
4. ~~**¿Quién ve los rechazados?**~~ **Resuelta (2026-11-27):** la encargada los ve, solo los de su tienda y sin reintentar. Ver sección 12.

**Para el contador**
5. Régimen tributario y fecha de activación del RUC.
6. **Plazos de envío** de boletas y facturas y qué hacer con un comprobante fuera de plazo.
7. **DNI desde S/ 700 en boleta** (lo aplicamos así; confirmar el umbral y qué documentos valen).
8. **Notas de crédito:** motivos que usará (hoy `06` y `07`), el saldo que vence sin usarse y el cambio de talla con nota más venta nueva (pregunta 13 de `pos.md`).
9. **Código de producto SUNAT** (opcional en Nubefact): ¿uno genérico para todo o por categoría?
10. ¿Venden bolsas plásticas? (impuesto ICBPER).
11. **Resumen diario de boletas** (Nubefact tiene el módulo «Resúmenes de Boletas»): cómo se envían las boletas a SUNAT, qué plazo corre desde la emisión y cómo se da de baja una boleta ya emitida.
12. **Pendientes de `pos.md`** que también son suyos: texto de la política del ticket (hoy un borrador), plazo de la devolución por falla, si la lista de facturas de proveedor le sirve para el registro de compras y el costo de las compras sin factura.

*Estas preguntas no bloquean construir ni probar en la demo; sí bloquean la salida a producción (RUC, plazos, motivos de nota y umbral de DNI).*

## 12. Revisión
**2026-11-27 — Ticket al cobrar (Andrés):** el cobro llama a Nubefact con **tope de 5 s**.
- Responde a tiempo: el ticket sale con QR y hash, como comprobante completo.
- Pasa el tope, hay error de red o Nubefact no contesta: la venta se confirma igual, el ticket sale con «comprobante en proceso» y el trabajo queda en la cola del worker. Nunca se bloquea ni se revierte el cobro por SUNAT.
- Si Nubefact recibió el documento pero la respuesta se perdió, el reintento recibe el error `23` y se consulta el estado (sin duplicar).
- Consecuencia técnica: la llamada inline y el worker usan la **misma función de emisión**, idempotente por serie y correlativo; solo cambia quién la dispara. El comprobante «en proceso» se puede reimprimir con QR en cuanto se acepte (desde «Ventas del turno»).
- Pendiente de probar con la cuenta demo: cuánto tarda Nubefact en responder (para validar que 5 s alcanza).

**2026-11-27 — Series de la cuenta demo (captura de «Locales y Series»):**
- Local `001` «LOCAL PRINCIPAL» (la cuenta dice «Locales disponibles: 4»). Series asignadas: `FFF1` (factura, nota de crédito y de débito de factura), `BBB1` (boleta, nota de crédito y de débito de boleta), `TTT1` (guía remitente), `VVV1` (guía transportista), `RRR1` (retención), `PPP1` (percepción) y `0001` (contingencia).
- Las cuatro de venta cumplen el formato de nuestra tabla `serie` (`F` + 3 caracteres para factura, `B` + 3 para boleta, `[FB]` + 3 para nota de crédito). La guía `TTT1` también (`T` + 3).
- **Decisión (Andrés, 2026-11-27): se crean en la demo las series de nuestro seed** con el botón «Nueva Serie» del local, y **no hace falta un seed aparte**. El seed normal (`F001`/`B001`/nota de crédito para el local 1; `F002`/`B002` para el 2; guías `T001`–`T003`) sirve tal cual para probar. Producción usará las series reales de la empresa, creadas en la cuenta de producción.
- Regla para el módulo: **cada serie de la tabla `serie` debe existir en Nubefact** (mismo tipo, mismo código) antes de emitir con ella. Si no existe, Nubefact rechaza el documento: eso es error de configuración, no se reintenta (sección 6) y se alerta a admin.
- Series creadas en la demo: ver la lista que anote Andrés al final de esta sección (pendiente de confirmar cuáles, para saber qué cajas del seed se pueden probar).
- La captura mostró 16 series en el local principal; los demás locales de la cuenta («Locales disponibles: 4») no se usaron.

**Riesgo anotado (a probar en la entrega F): la demo recuerda lo emitido.**
- Nubefact guarda cada número que recibe. Si en desarrollo se reinicia la base (`pnpm db:reset`), el correlativo vuelve a 1 y chocaría con lo ya enviado: error `23` «ya existe».
- Hoy la spec toma el `23` como éxito y consulta el estado. Con la demo eso puede **dar por aceptado un documento distinto del nuestro**, porque la consulta no devuelve el contenido.
- Mitigación propuesta: al recibir `23`, comparar el `codigo_hash` de la respuesta con el hash que ya guardamos, o, si no lo tenemos, marcar `pendiente` con alerta en lugar de aceptar. Se decide con lo que muestre la prueba. Mientras tanto, el seed de pruebas puede arrancar los correlativos de la demo en un número alto.

**2026-11-27 — Envío por correo (Andrés):** es una **opción en caja, no un envío para todas las ventas**.
- La caja ofrece «Enviar al correo» cuando la cliente lo pide y, sobre todo, cuando el ticket sale «comprobante en proceso» o falla: así se va con su comprobante en cuanto SUNAT lo acepte.
- Si la cliente da su correo, la caja lo escribe y marca que la cliente **acepta** recibir el comprobante ahí (Ley 29733: solo lo necesario, con consentimiento). El correo va en `cliente_email` y `enviar_automaticamente_al_cliente = true` solo en ese caso; sin correo o sin aceptación, siempre `false`.
- Nubefact manda el correo al generar el documento, así que no hace falta cola de correos propia para esto. Un comprobante rechazado no se envía.
- Guardar el correo en la ficha de la cliente es otra decisión (módulo de clientes); en el comprobante queda la copia que se usó.

**2026-11-27 — Rechazados: quién los ve (Andrés pidió opinión; se adopta la recomendada):**
- **La encargada ve los comprobantes rechazados y pendientes de su tienda, sin poder reintentar.** Es quien está en el mostrador cuando una venta falla; sin verlos, la cliente ya se fue y nadie lo sabe hasta el cierre.
- **Reintentar sigue solo con admin y contador** (`comprobantes.reintentar`): reintentar o corregir un rechazo tiene efecto tributario y no debe hacerse a la ligera desde la tienda.
- No requiere permiso nuevo: es el filtro «estado» dentro de `comprobantes.ver`, que la encargada ya tiene para su local. La lista no muestra costos ni márgenes.
- La vendedora ve solo el estado de las ventas de su turno (ya es así).

**2026-11-27 — Error `23` «ya existe» (aprobado por Andrés con la spec):**
- Al recibir `23` se llama a `consultar_comprobante` y se lee `cadena_para_codigo_qr` (RUC | tipo | serie | número | IGV | total | fecha | tipo y número de documento del cliente | hash).
- Si tipo, serie, número, IGV, total, fecha y documento del cliente coinciden con los nuestros, es nuestro documento y se toma su estado.
- Si algo no coincide o la cadena no se puede leer, queda `pendiente` con alerta a admin («el correlativo ya se usó con otro documento») y **nunca** se da por aceptado.
- Es una función pura de `core` con sus pruebas (entrega B).

**2026-11-27 — Ajustes al escribir las pruebas de la entrega B (propuestos; se confirman al aprobar las pruebas):**
- **Descuento por línea (regla 4.2):** Nubefact acepta el descuento con solo 2 decimales, así que `descuento / 1.18` redondeado puede descuadrar la línea por S/ 0.01. Se usa `valor_unitario = precio ÷ 1.18` (10 decimales), `descuento = redondeo(valor_unitario × cantidad) − base_imponible` y `subtotal = base_imponible` (la que ya guardó el POS). Así el subtotal es exactamente lo declarado y la línea siempre cuadra.
- **Boletas `enviado`:** si Nubefact recibe el documento pero SUNAT aún no responde (`aceptada_por_sunat = false` sin código, o un código de excepción 0100–1999), el estado es `enviado` y lo cierra la conciliación. Solo los códigos 2000–3999 son `rechazado`; desde 4000, `observado`.
- **Reintentos:** espera de 30 s que se duplica en cada intento hasta un máximo de 30 min; tope de 20 intentos (unas 8 horas). Después queda `pendiente` con alerta.
- **Exonerado e inafecto:** el POS ya admite las afectaciones `20` y `30`; el documento las transcribe (`tipo_de_igv` 8 y 9, `total_exonerada` y `total_inafecta`) en lugar de rechazarlas.
- **VARIOS:** se envía `cliente_tipo_de_documento = "-"` con el número que guarda el POS (`00000000`) y nombre `VARIOS`. Confirmar en la demo.
- **Por confirmar en la demo (entrega F):** si `total_descuento` debe ir con la suma de descuentos de línea y el formato de la fecha dentro de la cadena del QR.

**2026-11-27 — Entrega C (adaptador y doble de pruebas):**
- El contrato `ProveedorComprobantes` vive en `core` (`facturacion/proveedor.ts`) y `packages/sunat` lo implementa importando solo tipos; así `core` no depende de `sunat`. El doble en memoria es `@aspire/sunat/falso`: recuerda lo emitido (23 y 24), simula aceptado, enviado y rechazado, y permite programar fallos. No se crea con `NODE_ENV=production`, salvo con `ASPIRE_PERMITIR_FALSO=1` (para las e2e, que corren contra el build de producción).
- Los montos viajan como números JSON exactos (`59.90`, `50.7627118644`), sin pasar por `float`. Una respuesta sin tipo, serie y número, de otro documento o de más de 1 MB es `respuesta_invalida`. Los mensajes guardables ocultan el token, la ruta y el identificador de la cuenta.
- **Límite conocido (revisión de seguridad):** `NUBEFACT_MODO` no puede comprobar que la ruta y el token sean de la demo; Nubefact usa el mismo servidor para las dos. La única defensa real es la regla de `seguridad.md`: **las credenciales de producción nunca se ponen en un equipo de desarrollo** (y `next start` en local también corre con `NODE_ENV=production`).
- Pendiente de la entrega F: confirmar con la demo que el header es `Authorization: <token>` tal cual (como dice la documentación) y que Nubefact acepta los montos como números con ceros finales.

**2026-11-27 — Texto de error de Nubefact en `envio_sunat` (Andrés):** se guarda el texto cortado en 500 caracteres, sin token ni ruta, no solo el código. Hace falta el detalle para corregir un documento con defecto de formato (`20`/`21`). Como puede repetir el nombre o el documento de la cliente, `envio_sunat` se lee solo con `comprobantes.ver` (admin, contador y la encargada de su tienda) y nunca se escribe en logs.


**2026-11-27 — Entrega D1 (migración 0020):**
- `envio_sunat` guarda, por intento: operación (`emitir`, `consultar`, `baja`, `consultar_baja`), origen (`caja`, `worker`, `manual`; el manual exige quién lo pidió), número de intento, éxito, código, mensaje (hasta 500 caracteres) y **duración en milisegundos**, para saber si el tope de 5 s del cobro alcanza. Solo se inserta (trigger y sin `UPDATE` para la app).
- `comprobante` suma `qr_cadena` y `ticket_baja`, que se fijan una vez como el hash, y `cliente_email` con `enviar_al_cliente`, que se fijan al emitir.
- **El grafo de estados de la 0019 no cambia** (Andrés, 2026-11-27): una venta anulada con su comprobante aún `pendiente` se emite primero y después se da de baja, porque SUNAT solo da de baja lo que recibió. No hay `pendiente → de_baja`.

**2026-11-27 — Entrega D2 (servicio de envío; pruebas aprobadas por Andrés):**
- **Una sola entrada:** `procesarComprobante(id, { proveedor, origen, timeoutMs?, solicitadoPor? })` en `core/facturacion/servicio-envio.ts`. Según el estado: `pendiente` → emitir; `enviado` → consultar; `aceptado` u `observado` con `por_dar_de_baja` → dar de baja (o consultar la baja si ya hay ticket); los terminales no llaman al proveedor. Devuelve el estado, el hash, el QR y el **siguiente paso** (`nada`, `reintentar` o `consultar` con su espera, `dar_de_baja`, `consultar_baja`, `ocupado` o `detenido` con su motivo).
- **Migración 0021:** `envio_sunat.siguiente` guarda ese paso en cada intento. Los motivos de detención (`corregir`, `fuera_de_plazo`, `pausar_cola`, `intentos_agotados`, `correlativo_usado`, `baja_rechazada`) frenan al worker y a la caja; solo el reintento manual (con quién lo pidió) vuelve a intentar.
- **Candado:** consultivo por comprobante, dentro de una transacción que dura la llamada. El segundo proceso recibe `ocupado` sin esperar. El costo es una conexión ocupada mientras dura la llamada.
- **Reintentos:** 30 s que se duplican hasta 30 min, por operación; al intento 20 se detiene con `intentos_agotados`. La consulta tras `enviado` usa la misma escala.
- **Baja:** el motivo es el de la anulación de la venta, cortado en 100 caracteres. Una baja rechazada deja el comprobante como estaba y detiene el envío.
- **Conciliación:** `listarPorConciliar({ ahora, minutos, creadosDesde? })` da los pendientes, enviados y por dar de baja sin intentos desde hace N minutos, salvo los detenidos, del más viejo al más nuevo.
- Las pruebas usan un proveedor programable propio (`core/pruebas/proveedor.ts`): `core` no puede depender de `@aspire/sunat`, que ya depende de `core`.

**2026-11-27 — Entrega D3 (cola del worker y cobro con tope; decisiones de Andrés):**
- **Cambia el paso 1 de la sección 5:** la venta, la devolución y la anulación **no publican trabajos**. La bandeja de salida es el propio comprobante sin terminar (`pendiente`, `enviado` o `por_dar_de_baja`). Publicar dentro de la transacción obligaba al ERP a arrancar pg-boss, y una cola caída o inexistente habría revertido la venta, cosa que la spec prohíbe.
- **Cobro:** después del commit de la venta, la caja llama a `procesarComprobante` (origen `caja`, tope de 5 s). Pase lo que pase, la venta vale; si no hay respuesta, queda `pendiente` y la toma el worker.
- **Worker:** cola `emitir_comprobante`, política `stately` con el id del comprobante como clave (uno en cola y uno activo; probado contra PostgreSQL), 4 en paralelo. Hace lo que decide `accionDelWorker` (`core/facturacion/cola.ts`): terminar, volver a encolar con la espera de `core`, alertar (detenido) o pausar la cola (`pausar_cola`, hasta reiniciar el worker). La alerta hoy es un registro de error, sin datos de la cliente; el aviso a admin y contador llega con las pantallas.
- **Conciliación:** `conciliar_comprobantes` cada minuto encola lo que lleva 1 minuto sin intento. Las notas de crédito y las bajas salen en hasta ~1 minuto.
- **`FACTURACION_DESDE` (AAAA-MM-DD, día de Lima), obligatoria:** el worker y la caja solo envían comprobantes creados desde ese día. Sin ella el worker no arranca y la caja no llama a Nubefact. Motivo: el 2026-11-27, un worker de desarrollo tomó los ~1,200 comprobantes pendientes que dejan las pruebas en la base local y mandó unos 415 a la cuenta de Nubefact; ninguno se aceptó (código 21). En producción protege de enviar lo anterior a la activación.
- **`NUBEFACT_MODO=falso`** usa el doble en memoria (valor por defecto en `.env.example`). Las e2e lo fuerzan.
- **Pendiente para F:** ese día Nubefact contestó `21` con «Su estado y condición en la SUNAT son 'BAJA DE OFICIO'». Es un problema de la cuenta, no del documento, pero la tabla de la sección 6 manda todo `21` a `corregir`, así que cada comprobante se detuvo por separado en vez de pausarse la cola. Revisar con la cuenta demo qué mensajes del `21` deben pausar. **Resuelto el 2026-12-22** (ver esa revisión).

**2026-11-27 — Entrega E1 (caja; agregado al implementar):**
- `estadoEnCaja` (`core/facturacion/comun.ts`): `pendiente` y `enviado` son «en proceso»; aceptado u observado con la venta anulada, «por dar de baja». Lo usan el ticket y «Ventas del turno» (columna «SUNAT»).
- El ticket imprime QR y hash solo si SUNAT aceptó (aceptado u observado). El correo va enmascarado (`a***@correo.pe`, `enmascararCorreo`), nunca completo. La leyenda de la representación impresa es un borrador hasta la pregunta 12.
- El correo se valida dos veces: en pantalla (formato y casilla) y en `core` con Zod (`correo: { email, acepta: true }`, en minúsculas y sin espacios). Sin aceptación, la venta se rechaza.
- ~~**Pendiente:** la hoja de la nota de crédito sigue con «SIN VALOR TRIBUTARIO».~~ Hecho en la E2b.

**2026-11-27 — Entrega E2a («Comprobantes»; agregado al implementar):** la E2 se partió en E2a (lista, detalle y reintento) y E2b (avisos en el encabezado y cola pausada con migración).
- `/ventas/comprobantes` (menú «Ventas y caja», `comprobantes.ver`): admin y contador ven todas las tiendas; la encargada, la suya. La vendedora no tiene la entrada (le basta «Ventas del turno»). Filtros: tienda, estado («Por revisar» = detenidos y rechazados), tipo, fechas (30 días por defecto) y número o serie. Orden: primero detenidos y rechazados, luego en proceso del más viejo, al final el resto. Hasta 500 filas.
- Detalle (`/ventas/comprobantes/[id]`): datos, respuesta de SUNAT, correo de la cliente completo (pantalla con permiso, no impresa), hash, enlaces de Nubefact solo si son `https`, «Ver ticket» y cada intento (operación, origen, quién lo pidió, código, mensaje y duración).
- «Reintentar» (`comprobantes.reintentar`: admin y contador) pide confirmación, llama a `procesarComprobante` con origen `manual` y no mira `FACTURACION_DESDE` (lo pide alguien a propósito). Se audita como `modificar` sobre la entidad nueva `comprobante`. Un comprobante terminado (aceptado, observado, rechazado o de baja) no se reintenta.

**2026-11-28 — Entrega E2b (avisos y cola pausada; agregado al implementar):**
- **Decisión de Andrés (2026-11-28):** al reanudar la cola, los comprobantes detenidos por la cuenta (`pausar_cola`) cuyo último intento es anterior a la reanudación vuelven solos a la revisión del worker y salen de «Por revisar». Los detenidos por el documento (`corregir`, `fuera_de_plazo`, `intentos_agotados`, `correlativo_usado`, `baja_rechazada`) siguen esperando el reintento manual. Si la cuenta sigue mal y el comprobante vuelve a fallar después de reanudar, queda detenido otra vez. La regla vive en `sigueDetenido` (`core/facturacion/avisos.ts`) y en `ultimoIntentoDetiene` (SQL, `detencion.ts`): la usan la revisión del worker, `procesarComprobante`, la lista y el detalle.
- Migración 0022: `erp.cola_facturacion`, una sola fila (`unica`), con `pausada`, `motivo`, el comprobante que la pausó, `pausada_en`, `reanudada_en` y `reanudada_por`. La crea la primera pausa. La app no la borra (sin `DELETE`, como todas desde la 0015).
- El worker guarda la pausa en la base (`pausarCola`; si ya estaba pausada no pisa el primer motivo ni la hora) y la lee antes de cada trabajo y de cada revisión: un trabajo tomado con la cola pausada termina sin enviar. Ya no se reinicia el worker para reanudar.
- «Reanudar» (`comprobantes.reanudar`, **solo admin**) con confirmación en la franja roja del encabezado. Pausa (sin usuario) y reanudación (con usuario e IP) quedan en la auditoría, entidad `cola_facturacion`.
- Avisos del encabezado (`avisosFacturacion`): los ve quien ve la lista (admin, contador y la encargada, en su tienda; la vendedora no). «N comprobantes por revisar» (detenidos o rechazados creados en los últimos 30 × 24 horas; «Más de 99» desde 100) enlaza a la lista filtrada. La franja roja de la cola pausada la ven los mismos, con la hora y el comprobante que la pausó.
- La hoja de la nota de crédito lleva hash, QR y leyenda cuando SUNAT la acepta; si no, sigue «SIN VALOR TRIBUTARIO».

**2026-12-22 — Entrega F: el `21` por el estado del emisor pausa la cola (casos aprobados por Andrés):** el RUC salió de «baja de oficio» y arranca la pasada contra la demo. Antes, un `21` por la cuenta detenía cada comprobante por separado. Ahora `clasificarErrorNubefact` mira el texto del `21` (el adaptador lo pasa en `fallo.detalle`, ya saneado): si dice «su estado y condición», sin importar tildes ni mayúsculas, **pausa la cola**; cualquier otro `21`, o uno sin texto, sigue en «corregir». Casos:
1. `21` «Su estado y condición en la SUNAT son 'BAJA DE OFICIO'» (el real del 2026-11-27) → pausar la cola.
2. `21` «… 'SUSPENSIÓN TEMPORAL'» → pausar la cola.
3. `21` «su estado y condicion …» (sin tildes, en minúsculas) → pausar la cola.
4. `21` «El RUC del cliente no está activo» → corregir.
5. `21` sin texto → corregir.
6. `20` con el texto del caso 1 → corregir (solo el `21` pausa).

**2026-12-23 — Entrega F: un rechazo de SUNAT por el estado del emisor pausa la cola (casos aprobados por Andrés):** en la pasada contra la demo, SUNAT rechazó F001-1 (22-12) y F001-2 (23-12) con `2010` «El contribuyente no esta activo | Indicador de Estado de Contribuyente … != 00», aunque la Consulta RUC ya mostraba ACTIVO y HABIDO (el entorno de pruebas de SUNAT valida contra un padrón que se actualiza aparte). Nubefact sí aceptó el envío (sin `21`): la cuenta ya no está en «baja de oficio». Regla nueva, `rechazoPorLaCuenta` (`core/facturacion/respuesta.ts`):
1. Rechazado con `2010` → queda `rechazado` y la cola se pausa (`pausar_cola`).
2. Rechazado con `2011` → igual que el 1.
3. Rechazado por un dato del documento (por ejemplo `2017`) → `rechazado`; la cola sigue.
4. Aceptado u observado → sin cambios. Una respuesta contradictoria (aceptada con `2010`) sigue `enviado` y se consulta de nuevo.

**Hallazgos de la pasada (pendientes de decidir):**
- ~~**La pausa solo la guarda el worker.**~~ Resuelto el mismo día (ver abajo).
- **Boletas sin QR.** B001-1 (22-12) se envió bien en 1.7 s, pero quedó `enviado` más de un día: Nubefact no la manda a SUNAT al instante (resumen diario). Como el ticket solo lleva QR con el comprobante aceptado, toda boleta de caja saldría «en proceso».
- Probado: header `Authorization`, montos, cliente VARIOS, tiempo de respuesta (1.7 s boleta, 4.1–4.2 s factura, bajo el tope de 5 s) y la recuperación del worker tras un corte de red.

**2026-12-23 — Entrega F: la caja y el reintento manual también pausan la cola (casos aprobados por Andrés; cambia la D3/E2b, donde solo el worker guardaba la pausa):** antes, un problema de la cuenta en el cobro detenía ese comprobante sin pausar la cola, y la caja seguía llamando a Nubefact con la cola pausada: con el 2010, cada venta habría gastado un correlativo en un rechazo. Ahora la caja entra por `emitirEnCaja` y el reintento manual por `reintentarComprobante`, que pausan con `pausarSiEsDeLaCuenta` (`core/facturacion/servicio-envio.ts`). `procesarComprobante` no lee ni escribe la pausa: el worker la sigue revisando y guardando por su lado.
1. La caja cobra y Nubefact responde `21` «Su estado y condición…» → comprobante detenido y la cola se pausa (motivo, comprobante y hora; franja roja).
2. La caja cobra y SUNAT rechaza con 2010 o 2011 → `rechazado` y la cola se pausa.
3. Con la cola pausada, la caja cobra → la venta vale, **la caja no llama a Nubefact** (`cola_pausada`), el comprobante queda pendiente y el ticket sale «en proceso»; al reanudar, el worker lo envía.
4. Con la cola pausada, «Reintentar» (admin o contador) → sí llama; la cola sigue pausada hasta que el admin la reanude, salga bien o mal.
5. La caja cobra y el problema es del documento (`20`, o un rechazo como el 2017) → detenido o rechazado; la cola sigue.
6. Ya pausada, llega otro problema de la cuenta → se conserva el primer motivo, comprobante y hora.

**2026-12-23 — Entrega F: la pasada contra la demo de Nubefact, segunda parte.** Nubefact respondió el ticket («en producción no debe tener el problema», «puede seguir haciendo pruebas») y desde las 11:07 SUNAT ya acepta el RUC en la demo. Resultados (base desechable del worktree, ERP en el 3008, `NUBEFACT_MODO=demo`):

| Comprobante | Cómo se emitió | Resultado |
|---|---|---|
| Factura **F001-3** (S/ 149.00, RUC 20131312955) | Cobro en Tienda 1 · Caja 1 | `aceptado`, código `0`; ticket con QR, hash y leyenda |
| Nota de crédito **F001-1** (devolución total de la F001-3, motivo 06) | Devolución en la caja; la envía el worker | Primero `21` «No puedes emitir comprobantes con esta serie» (detenido «corregir», la cola **no** se pausó: es del documento); tras registrar la serie en Nubefact, `aceptado` con el reintento manual (3.7 s) |
| Factura **F003-7** (pedido por chat PM-000683, recojo en Tienda 1) | Arma ventas online, confirma el pago el admin; la envía el worker | `aceptado`, código `0` (3.7 s) |
| Nota de crédito **F003-4** (cancelar el pedido pagado, motivo 01) | Cancelación con reembolso por Yape; la envía el worker | `aceptado`, código `0` (4.4 s) |

Hallazgos:
- **En Nubefact cada serie se registra una vez por tipo de documento.** El ERP usa la misma serie para el comprobante y su nota (`F001` factura y `F001` nota de crédito, con correlativos propios), así que en Nubefact hay que crear, además de la factura y la boleta, la fila «NOTA DE CRÉDITO ELECTRÓNICA» de cada serie. En la demo se agregaron las de F001, B001, F003 y B003. **Para producción:** crear todas las filas (factura, boleta y sus notas, por local y canal) antes de emitir; la falta de una sale como `21` «Serie…» y detiene solo ese comprobante.
- Para enviar un solo comprobante sin encender el worker (la base tenía 1706 `pendiente` de las pruebas de integración, todos posteriores a `FACTURACION_DESDE`) se usó un script desechable que llama a `procesarComprobante`, como el worker o «Reintentar». **No encender el worker de esa base** sin limpiar antes esos pendientes.
- Los datos del emisor del ticket son los del seed («EMPRESA DEMO S.A.C.», RUC 20999999990); Nubefact emite con el RUC de la cuenta. Antes de producción, Empresa con razón social, RUC y dirección reales.

**Sin probar todavía:** boleta aceptada (B001-1 sigue `enviado` desde el 22-12: depende del resumen diario, y con ella la decisión del QR de las boletas), nota de crédito de boleta y baja de boleta. Las hace el worker.

**2026-12-23 — Entrega F: baja de factura y un error del adaptador (casos 1 a 5 aprobados por Andrés).** Con el worker en modo demo (los comprobantes de las pruebas de integración apartados con un intento «PRUEBA-8F» que los detiene):
- **F001-4** (S/ 149.00): en el cobro Nubefact tardó más de 5 s; la caja la dejó para el worker, que recibió `23` «ya existe», la consultó y quedó `aceptado` sin duplicarse.
- La venta se anuló (vendedora, aprueba el admin con PIN: quien cobró no aprueba su propia anulación) y el worker mandó la baja. **SUNAT la aceptó** («La Comunicación de Baja RA-20261223-2000 ha sido ACEPTADA»), pero el ERP descartó la respuesta: en la respuesta de una baja, `numero` es el de la **comunicación de baja**, no el del comprobante, y el adaptador lo comparaba con el número de la factura. El reintento recibió `21` «Este documento ya fue anulado» y quedó detenido.

Casos aprobados (TDD: los casos 1 a 4 se vieron fallar; el 5 describe lo que ya pasaba):
1. `generar_anulacion` responde con el número de la comunicación y aceptada → se lee la respuesta (de baja, con ticket).
2. Igual, sin respuesta de SUNAT todavía → se lee el ticket y se consulta la baja.
3. `consultar_anulacion` responde con el número de la comunicación y aceptada → de baja. Reemplaza la prueba «una baja de otro número es respuesta_invalida», que suponía lo contrario.
4. Al dar de baja, `21` «Este documento ya fue anulado» → no se detiene: se anota el intento (`consultar_baja`) y se consulta la baja en la misma pasada (`bajaYaRegistrada`, `core/facturacion/respuesta.ts`).
5. Otro `21` al dar de baja (por ejemplo, de la serie) → sigue detenido «corregir».

Con el arreglo, el reintento manual cerró la F001-4 como `de_baja` con su ticket. **B001-1:** sigue PENDIENTE en Nubefact desde el 22-12 (su menú no tiene cómo enviar el resumen) y la consulta pública de SUNAT dice «NO EXISTE», como todo lo de la demo. Andrés la anuló a mano en el panel de Nubefact: Nubefact creó la comunicación 2001 sin ticket ni respuesta (`consultar_anulacion`, 2026-12-23), y en el ERP quedó apartada con un intento «PRUEBA-8F». En producción una baja nunca se da en el panel: la venta y SUNAT quedarían desfasados. **Pregunta para Nubefact:** si el resumen diario de boletas corre en la demo y a qué hora sale en producción. **Boleta y su nota, hasta donde llega sin el resumen (2026-12-23):** **B001-2** (S/ 59.90, caja) llegó a Nubefact en 2.1 s y quedó `enviado`; el ticket sale «Comprobante en proceso», sin QR. Su devolución con **nota de crédito B001-4** (aprueba la encargada con PIN) la mandó el worker en 1.8 s: Nubefact aceptó la serie B001 de nota de crédito y la referencia a una boleta aún no aceptada, y quedó `enviado`. La hoja de la nota sale «SIN VALOR TRIBUTARIO», sin QR, como corresponde a una nota no aceptada. **Baja de boleta:** se cobró la **B001-3** (Nubefact la recibió en 4.3 s) y se anuló la venta el mismo día (aprueba la encargada con PIN). La venta quedó `anulada` y el comprobante `enviado` con `por_dar_de_baja`; en «Ventas del turno» sale «Boleta · Anulada · En proceso». Como debe ser, **el ERP no manda la baja mientras SUNAT no acepte la boleta**: el worker sigue consultando y la baja saldrá sola cuando llegue la aceptación. **Falta:** que SUNAT acepte las boletas y la nota (resumen diario) y ver salir esa baja.

**Hallazgo para decidir (2026-12-23):** un comprobante `enviado` se consulta con espera creciente hasta 20 veces (30 s que se duplican hasta 30 min: unas 7 h y media) y después queda detenido «intentos_agotados» con alerta. Una boleta que espere el resumen diario hasta el día siguiente agotaría las consultas antes de ser aceptada y necesitaría un reintento manual, y con ella su baja. Depende de a qué hora sale el resumen en producción (pregunta a Nubefact); si tarda más de unas horas, hay que aprobar una regla distinta para las boletas `enviado`. **Probadas en la demo:** factura aceptada con QR, nota de crédito de factura (06 y 01), venta por chat, timeout con `23` y consulta, baja de factura y su consulta.
