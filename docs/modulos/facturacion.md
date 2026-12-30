# Módulo: Facturación electrónica (SUNAT vía Nubefact)

**Estado:** APROBADA (Andrés, 2026-11-27). Las preguntas del contador (sección 11) bloquean la salida a producción, no la construcción. **La sección 13 (guía de remisión) se aprobó el 2026-12-25.**
**Roadmap:** V1, paso 8. **Proveedor:** Nubefact como PSE (decisión de Andrés, 2026-11-27), primero en su cuenta demo.
**Documentación del proveedor:** `docs/Proveedor PSE/` (API JSON V1 y guía de remisión; retención y percepción no se usan en la V1).
**Tablas:** `docs/modelo-datos.md`, sección 10 (`comprobante`, `comprobante_linea`, `envio_sunat`).

## 1. Qué registra y qué decisión ayuda a tomar

- **Registra:** que cada boleta, factura y nota de crédito del POS llegó a SUNAT (o por qué no), con su hash, QR y enlaces al XML, CDR y PDF; cada intento de envío; cada baja.
- **Ayuda a decidir:** cuántos comprobantes quedan pendientes o rechazados y desde cuándo (riesgo de multa por plazo), y qué tienda o caja los genera. Es la base para el Análisis de ventas formales y para el asiento contable de Fase 2.

## 2. Alcance de este módulo

**Entra:** emitir boleta (`03`), factura (`01`) y nota de crédito (`07`) de lo que ya crea el POS; consultar su estado; dar de baja; cola de reintento; pantallas de estado y pendientes; el ticket con QR y hash cuando el comprobante se acepta.
**No entra (entregas aparte):** guía de remisión de las transferencias (motivo 04), en la [sección 13](#13-guía-de-remisión-electrónica-de-las-transferencias-motivo-04) (aprobada el 2026-12-25); notas de débito; ventas a crédito, detracción, percepción, retención, anticipos, exportación y dólares (la V1 vende en soles, al contado, operación gravada).

## 3. Lo que dice la documentación de Nubefact y cómo lo usamos

| Tema              | Nubefact                                                                                                                                                                                                      | Nuestra decisión                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Autenticación     | `POST` a una **ruta** única por cuenta, con el **token** en el header `Authorization` y `Content-Type: application/json`                                                                                      | `NUBEFACT_RUTA` y `NUBEFACT_TOKEN` solo en variables de entorno. Nunca en logs, en `envio_sunat` ni en el navegador: solo el worker y `core` llaman |
| Operaciones       | `generar_comprobante`, `consultar_comprobante`, `generar_anulacion`, `consultar_anulacion`                                                                                                                    | Se mapean a `emitir`, `consultar` y `anular` de la interfaz `ProveedorComprobantes` (`packages/sunat`)                                              |
| Correlativo       | **Lo enviamos nosotros** (`serie` de 4 caracteres y `numero` entero sin ceros), consecutivo desde 1 por tipo. Las notas de crédito de facturas (serie F) y de boletas (serie B) llevan correlativo propio     | Ya lo asigna el POS en la transacción de la venta. El adaptador solo lo transmite                                                                   |
| Duplicados        | Error `23` «ya existe»                                                                                                                                                                                        | Es **éxito idempotente**: se consulta el documento y se toma su estado                                                                              |
| Tipo de documento | `1` factura, `2` boleta, `3` nota de crédito                                                                                                                                                                  | Mapeo en el adaptador desde `01`, `03`, `07`                                                                                                        |
| Cliente           | `6` RUC, `1` DNI, `4` carné de extranjería, `7` pasaporte, `-` VARIOS (ventas menores a S/ 700)                                                                                                               | `clientes` ya guarda el tipo; VARIOS se manda con documento `-` y nombre `VARIOS`                                                                   |
| Líneas            | `valor_unitario` (sin IGV) y `precio_unitario` (con IGV) hasta con 10 decimales; `descuento` **antes de impuestos**; `subtotal`, `igv` y `total` por línea; `tipo_de_igv` `1` = gravado oneroso; unidad `NIU` | `comprobante_linea` ya guarda esos valores. El descuento por línea se convierte a base sin IGV (ver 4)                                              |
| Totales           | `total_gravada`, `total_igv`, `total`; **la suma de las líneas debe coincidir con los totales**                                                                                                               | Una función pura de `core` arma el documento y comprueba el cuadre antes de enviar                                                                  |
| Nota de crédito   | `documento_que_se_modifica_tipo`, `_serie`, `_numero` y `tipo_de_nota_de_credito` (`6` devolución total, `7` devolución por ítem)                                                                             | Coincide con los motivos `06` y `07` del POS                                                                                                        |
| Respuesta         | `aceptada_por_sunat`, `sunat_description`, `sunat_note`, `sunat_responsecode`, `sunat_soap_error`, `enlace`, `enlace_del_pdf`, `_xml`, `_cdr`, `cadena_para_codigo_qr`, `codigo_hash`                         | Se guardan en las columnas de estado de `comprobante` (las únicas mutables)                                                                         |
| Baja              | `generar_anulacion` con `motivo` (hasta 100 caracteres) devuelve un ticket de SUNAT; `consultar_anulacion` da el resultado                                                                                    | La baja es asíncrona: se registra el ticket y la cola consulta hasta que SUNAT responda                                                             |
| Errores           | `10` token, `11` ruta, `12` content-type, `20` formato, `21` operación con mensaje, `22` fuera de plazo, `23` ya existe, `24` no existe, `40` interno, `50` y `51` cuenta suspendida                          | Ver sección 6                                                                                                                                       |
| Producción        | Antes de activar piden documentos de prueba: factura y boleta en soles y dólares, exoneradas, combinadas, notas de crédito y débito, bajas y consultas                                                        | Lista de aceptación en la sección 9                                                                                                                 |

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

| Caso                                                                       | Qué hace el worker                                                                                             |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Red, timeout, `40`, HTTP 500                                               | Reintenta con espera creciente                                                                                 |
| `23` ya existe                                                             | Consulta y toma el estado real; no cuenta como error                                                           |
| `20` formato o `21` con mensaje                                            | **No reintenta solo**: es un defecto del documento; queda visible con el mensaje para corregir el código       |
| `22` fuera de plazo                                                        | No reintenta; alerta a admin y contador (decisión de ellos)                                                    |
| `10`, `11`, `12`, `50`, `51`                                               | Pausa la cola y alerta a admin: es configuración o cuenta, reintentar no sirve                                 |
| `21` cuyo texto dice «Su estado y condición…» (estado del emisor en SUNAT) | Pausa la cola como los anteriores: es la cuenta, no el documento (revisión 2026-12-22)                         |
| Rechazo de SUNAT                                                           | `rechazado`, sin reintento; alerta                                                                             |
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
   - _Por qué antes:_ el correo viaja con el documento y no se puede agregar después de emitir.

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
5. **Cola pausada.** El worker guarda la pausa en una tabla de estado (un registro con motivo y hora) en vez de solo en memoria. El aviso del encabezado lo muestra en rojo («Envío a SUNAT pausado: revisar la cuenta de Nubefact»). Admin tiene «Reanudar» y el worker lo lee en cada revisión. _Necesita una migración pequeña: va en E2, sin otra migración en paralelo._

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
- Guía de remisión: su propia secuencia después (G0 a G5, [sección 13](#13-guía-de-remisión-electrónica-de-las-transferencias-motivo-04)).

## 11. Preguntas abiertas

**Para Andrés**

1. ~~**El ticket del cobro**~~ **Resuelta (2026-11-27):** la caja espera la respuesta de Nubefact hasta 5 s y imprime con QR y hash; pasado el tope o sin red, imprime «comprobante en proceso» y el worker sigue. Ver sección 12.
2. ~~**Series de la cuenta demo**~~ **Resuelta (2026-11-27):** la demo deja crear series; se crean las del seed y no hace falta un seed aparte. Ver sección 12.
3. ~~**Correos**~~ **Resuelta (2026-11-27):** envío al correo solo si la cliente lo pide, en especial cuando el ticket sale «en proceso». Ver sección 12.
4. ~~**¿Quién ve los rechazados?**~~ **Resuelta (2026-11-27):** la encargada los ve, solo los de su tienda y sin reintentar. Ver sección 12.

**Para el contador** 5. Régimen tributario y fecha de activación del RUC. 6. **Plazos de envío** de boletas y facturas y qué hacer con un comprobante fuera de plazo. 7. **DNI desde S/ 700 en boleta** (lo aplicamos así; confirmar el umbral y qué documentos valen). 8. **Notas de crédito:** motivos que usará (hoy `06` y `07`), el saldo que vence sin usarse y el cambio de talla con nota más venta nueva (pregunta 13 de `pos.md`). 9. **Código de producto SUNAT** (opcional en Nubefact): ¿uno genérico para todo o por categoría? 10. ¿Venden bolsas plásticas? (impuesto ICBPER). **Respondida (Andrés, 2026-12-26):** sí, de plástico y de papel; la propuesta está en `bolsas.md`. 11. **Resumen diario de boletas** (Nubefact tiene el módulo «Resúmenes de Boletas»): cómo se envían las boletas a SUNAT, qué plazo corre desde la emisión y cómo se da de baja una boleta ya emitida. 12. **Pendientes de `pos.md`** que también son suyos: texto de la política del ticket (hoy un borrador), plazo de la devolución por falla, si la lista de facturas de proveedor le sirve para el registro de compras y el costo de las compras sin factura.

_Estas preguntas no bloquean construir ni probar en la demo; sí bloquean la salida a producción (RUC, plazos, motivos de nota y umbral de DNI)._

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

| Comprobante                                                           | Cómo se emitió                                                    | Resultado                                                                                                                                                                                                     |
| --------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Factura **F001-3** (S/ 149.00, RUC 20131312955)                       | Cobro en Tienda 1 · Caja 1                                        | `aceptado`, código `0`; ticket con QR, hash y leyenda                                                                                                                                                         |
| Nota de crédito **F001-1** (devolución total de la F001-3, motivo 06) | Devolución en la caja; la envía el worker                         | Primero `21` «No puedes emitir comprobantes con esta serie» (detenido «corregir», la cola **no** se pausó: es del documento); tras registrar la serie en Nubefact, `aceptado` con el reintento manual (3.7 s) |
| Factura **F003-7** (pedido por chat PM-000683, recojo en Tienda 1)    | Arma ventas online, confirma el pago el admin; la envía el worker | `aceptado`, código `0` (3.7 s)                                                                                                                                                                                |
| Nota de crédito **F003-4** (cancelar el pedido pagado, motivo 01)     | Cancelación con reembolso por Yape; la envía el worker            | `aceptado`, código `0` (4.4 s)                                                                                                                                                                                |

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

**Guía de remisión (sección 13), 2026-12-25:** Andrés aprueba la spec («apruebo la spec de la guía de remisión»): casos GR-01 a GR-52 y propuestas GR-P1 a GR-P12 tal como están. Quedan por responder, antes de activarla, los datos de GR-P2 (vehículo) y GR-P7 (clave SOL).

**2026-12-30 — Reunión con el contador (contada por Andrés; `reunion-contador.md`).** Anotado; **no cambia todavía ninguna regla ni código**. Cada cambio necesita sus casos aprobados.

- La empresa está en el **RER**. Nubefact lo activa la empresa y avisa al contador si hay algo que configurar.
- **Cambio de producto:** según el contador, mismo precio sin documento, más caro con nota de débito, más barato con nota de crédito. Choca con lo programado (nota de crédito y venta nueva; no hay notas de débito). Por confirmar (CONT-1). **El contador aceptó la propuesta** (contado por Andrés el 2026-12-30): se queda como está, sin notas de débito.
- **Envío gratis:** el contador quiere el flete en el comprobante con costo 0. Reemplazaría la decisión del 2026-12-11 de no llevar línea de envío (`cupones.md` sección 7). Por confirmar cómo se declara (CONT-2) y probar en la demo. **El contador aceptó la propuesta** (contado por Andrés el 2026-12-30): servicio gratuito con su valor referencial, sin sumar al total. Spec en la sección 14, aprobada el mismo día.
- **Envíos a clientes:** piden comprobante del transportista y guía de remisión remitente. Hoy solo hay guías de transferencias (motivo 04); las de venta serían una entrega nueva (CONT-3). **El contador aceptó la propuesta** (contado por Andrés el 2026-12-30): con boleta no hace falta guía (la boleta impresa sustenta el traslado); con factura sí, a mano en SUNAT mientras sean pocas. Detalle y normas en `reunion-contador.md`.

**2026-12-30 — Boletas que esperan el resumen diario: consultas y QR (casos RB-01 a RB-09 aprobados por Andrés: «Apruebo los casos»).** Consulta a la demo de ese día: B001-1, B001-2, B001-3 y la nota B001-4 siguen sin respuesta de SUNAT 7 y 8 días después (sin código, sin CDR), aunque Nubefact ya devolvió su QR y su hash; la F001-3, de control, figura aceptada. En el ERP, las tres que seguían activas agotaron las 20 consultas (unas 7 h y media) y la baja de la B001-3 quedó trabada. «Boleta» es aquí la boleta y su nota de crédito (serie que empieza con `B`): las dos van en el resumen diario.

| Caso | Situación | Resultado |
|---|---|---|
| RB-01 | Boleta `enviado`, consultas 1 a 20 | Igual que hoy: 30 s que se duplican hasta 30 min |
| RB-02 | Boleta `enviado`, desde la consulta 21 | Cada 2 h mientras no pasen 72 h desde la emisión; la última cae justo a las 72 h |
| RB-03 | Boleta `enviado` con 20 consultas y 72 h cumplidas | Se detiene, «intentos_agotados», con alerta. Quedan unos 4 días del plazo de baja (7 días desde el 2027-01-01) |
| RB-04 | Baja de una boleta que SUNAT aún no responde | La misma regla, con 72 h desde que se mandó la baja |
| RB-05 | Factura o su nota | Sin cambio: se detiene tras 20 consultas |
| RB-06 | Boleta `enviado`, con QR y hash y sin código ni mensaje de error de SUNAT | El ticket sale con QR, hash y leyenda, sin «Comprobante en proceso» |
| RB-07 | Boleta `pendiente`, o `enviado` con código o mensaje de error de SUNAT | «Comprobante en proceso», sin QR, como hoy |
| RB-08 | Boleta `enviado` con la venta anulada (`por_dar_de_baja`) | Sin QR |
| RB-09 | Nota de crédito de una boleta | RB-06 a RB-08; con QR deja de decir «SIN VALOR TRIBUTARIO» |

- Las listas («Ventas del turno», «Comprobantes») siguen diciendo «En proceso»: ante SUNAT todavía lo está. Solo cambia lo impreso.
- El correo aún no salió (Nubefact lo manda al aceptar): ese ticket dice «Te llegará a…», no «Enviado a…».
- **Respuesta de Nubefact (2026-12-30):** en producción las boletas se aceptan al día siguiente; en la demo no se generan los resúmenes, así que ahí ninguna boleta, nota o baja de boleta se aceptará nunca. Las 72 h de RB-02 y RB-04 alcanzan.
- **Sin responder, bloquea el primer comprobante real:** si se puede entregar la boleta con el QR y el hash antes de que SUNAT la acepte (RB-06 y RB-09). Si dicen que no, se retira solo esa parte.

**2026-12-30 — Entrega F cerrada (Andrés: «Cerrar L1»).** La pasada contra la demo termina con lo que la demo permite: factura aceptada con QR, nota de crédito de factura (06 y 01), venta por chat y baja de factura. Lo que falta de boletas solo se puede comprobar con comprobantes reales y pasa al piloto (L8, `roadmap-maestro.md` §5):
- [ ] Nubefact confirma la entrega de la boleta con QR antes de la aceptación.
- [ ] El ticket impreso de una boleta aún no aceptada, revisado a ojo en la ticketera.
- [ ] Una boleta real aceptada por SUNAT al día siguiente.
- [ ] Una nota de crédito de boleta real aceptada.
- [ ] Una baja de boleta real aceptada, dentro de los 7 días.

## 13. Guía de remisión electrónica de las transferencias (motivo 04)

**Estado:** **APROBADA** (Andrés, 2026-12-25: «apruebo la spec de la guía de remisión»), con los casos GR-01 a GR-52 (13.14) y las propuestas GR-P1 a GR-P12 (13.15) tal como están escritas. **Faltan dos datos de Andrés, que no bloquean programar pero sí activarla:** en qué se traslada hoy la mercadería y a nombre de quién está el vehículo (GR-P2), y quién tendrá la clave SOL, incluidos los domingos (GR-P7). Las preguntas al contador (13.16) no bloquean programar ni probar en la demo; sí bloquean usarla en producción.
**Roadmap:** `roadmap-maestro.md` §5, L9. La prueba real va después de cerrar la L1 (sección 12, entrega F).
**Relacionadas:** `inventario.md` sección 8 (transferencias), `modelo-datos.md` sección 10 (borrador de tablas) y `docs/Proveedor PSE/API NUBEFACT - GUIA DE REMISIÓN.md`.

### 13.1 Qué registra y qué decisión ayuda a tomar (ADR 0018)

- **Registra:** qué guía amparó cada traslado entre locales, con qué vehículo y conductor, cuántos bultos y kilos, a qué hora la aceptó SUNAT, y cada rechazo o baja.
- **Ayuda a decidir:** si conviene seguir trasladando con vehículo propio o con terceros, y cada cuánto (viajes, bultos y kilos por ruta), y si la guía está demorando las salidas (minutos entre emitir y aceptar, rechazos por local). La lectura en Análisis se propone cuando haya datos del piloto.

### 13.2 Alcance

**Entra:** la guía de remisión **remitente** (GRE-R, tipo `09`) de una transferencia entre dos locales de la empresa, emitida por Nubefact, en transporte privado o público; su consulta, la constancia con QR para el conductor, el registro de la baja y el de una guía hecha en SUNAT.

**No entra:** guía de transportista (la emite el transportista); guías por venta, compra, importación o devolución a proveedor; envíos a clientes; prendas al taller de personalización y productos en garantía al proveedor (son otros motivos y otro destinatario; se especifican aparte si se piden); transbordo programado; vehículos y conductores secundarios; emitir desde el ERP la «guía por evento» o la baja (SUNAT solo las admite en su portal, 13.3).

### 13.3 Lo que dice la norma

Consultado el 2026-12-23. **RCP** = Reglamento de Comprobantes de Pago (RS 007-99/SUNAT).

| Regla                                                                                                                                                                                                                        | Fuente                                                                                              | Qué implica                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| La guía sustenta el traslado entre **distintas direcciones** y se emite **antes** del traslado. La empresa que remite entre sus propios establecimientos es la obligada                                                      | RCP art. 17 (nums. 1 y 5) y 18 (num. 1.1) [F1]                                                      | Toda transferencia entre locales la necesita. En las excepciones del art. 21 no encontramos ninguna para traslados internos, por cantidad ni por distancia |
| Entre establecimientos de la misma empresa, las **dos direcciones deben estar declaradas en el RUC**                                                                                                                         | RCP art. 20, num. 3.2 [F1]                                                                          | Registrar los anexos es requisito previo a producción                                                                                                      |
| La guía se envía a SUNAT antes del traslado y hay que contar con la constancia (**CDR**) **aceptada** antes de iniciarlo                                                                                                     | RS 097-2012 art. 34, según RS 123-2022 [F2]                                                         | «Enviar» se bloquea hasta la aceptación. Emitida no es suficiente                                                                                          |
| Durante el viaje basta mostrar el **QR** (impreso o en pantalla) o decir el RUC, la serie y el número                                                                                                                        | RS 255-2015 art. 6, según RS 123-2022 [F2]                                                          | La constancia del conductor puede ir **sin cantidades** y la recepción sigue ciega                                                                         |
| Con motivo 04: destinatario = la propia empresa, y código de establecimiento de partida y de llegada                                                                                                                         | RS 123-2022, Anexo 12, campos 8, 9, 35 y 38 [F3]                                                    | Salen de `empresa` y `local`                                                                                                                               |
| Obligatorios: peso bruto total (con embalaje), modalidad, motivo, direcciones, ubigeos y descripción con marca (y número de serie si el bien es identificable)                                                               | Anexo 12, campos 16 a 18, 23, 24, 29, 30 y 33 a 38 [F3]                                             | 13.6                                                                                                                                                       |
| **Transporte privado:** el propietario de los bienes traslada con **unidades propias o en arrendamiento financiero**. Si el servicio lo presta un tercero, es **público**                                                    | RCP art. 17, num. 2 [F1]                                                                            | La modalidad depende de quién es el vehículo, no de quién maneja (GR-P2)                                                                                   |
| Privado: fecha de **inicio del traslado**, placa, y documento, nombre y licencia del conductor                                                                                                                               | RS 188-2010 art. 19, nums. 6 y 8 [F2]                                                               | Se piden siempre                                                                                                                                           |
| Público: RUC y nombre del transportista y fecha de **entrega de los bienes al transportista**                                                                                                                                | RS 188-2010 art. 19 [F2]; Anexo 12, campo 39-A, según RS 108-2026, vigente desde el 2026-06-01 [F4] | Nubefact agregó el campo en su versión 1.7                                                                                                                 |
| Las fechas del traslado deben ser iguales o posteriores a la de emisión                                                                                                                                                      | Anexo 12, campos 39 y 39-A [F4]                                                                     | Validación en `core`                                                                                                                                       |
| En vehículos de categoría **M1** (hasta 8 asientos más el conductor) o **L** (motos y similares) se marca un indicador. Con él, **no son obligatorios los datos del transportista** y este no emite su guía                  | Anexo 12, campos 41 a 43 y 53 [F3]; RCP art. 21, num. 2.2 [F1]                                      | Sirve para un taxi o una moto de tercero. **No encontramos** que exima de placa y conductor en transporte privado                                          |
| La **baja** se hace en SUNAT Operaciones en Línea con **clave SOL**, si aún no se inicia el traslado, o si ya iniciado cambia el **destinatario**                                                                            | RS 255-2015 art. 8, según RS 123-2022 [F2]                                                          | Nubefact lo confirma: no hay baja por la API                                                                                                               |
| Si ya iniciado no se puede llegar o entregar, hay transbordo por causa ajena o **cambia el conductor** por causa ajena, se emite una **guía por evento** en SUNAT antes de reanudar. Una guía con evento ya no se da de baja | RS 255-2015 arts. 4.3, 7 y 8.2, según RS 123-2022 y RS 108-2026 [F2, F5]                            | Trámite manual en el portal                                                                                                                                |
| Si por causa ajena no se puede emitir la electrónica, se permite una guía **impresa por imprenta autorizada**, con leyenda de contingencia                                                                                   | RS 300-2014 art. 4-A, según RS 123-2022 [F2]                                                        | Plan de último recurso (GR-P5)                                                                                                                             |
| Quien deba emitir guía remitente desde el 2024-01-01 debe hacerlo de forma electrónica                                                                                                                                       | RS 123-2022, Anexo X [F3]                                                                           | No hay opción de talonario salvo contingencia                                                                                                              |
| Remitir bienes **sin guía** o con una que **no reúne los requisitos** es infracción (Código Tributario art. 174, nums. 8 y 9)                                                                                                | [F6]                                                                                                | El período sin sanción para el remitente, que cubría solo el num. 9, terminó el **2026-08-31** [F7]. No encontramos otra prórroga                          |
| Los documentos se conservan mientras el tributo no prescriba                                                                                                                                                                 | Código Tributario art. 87, num. 7 [F8]                                                              | Los datos del conductor no se borran antes (13.12)                                                                                                         |

**Fuentes oficiales**

- [F1] [RCP, capítulo V, texto actualizado de SUNAT](https://www.sunat.gob.pe/legislacion/comprob/regla/capituloV.pdf) (llega hasta la RS 240-2024; lo de 2026 se leyó en F5).
- [F2] [RS 000123-2022/SUNAT](https://www.sunat.gob.pe/legislacion/superin/2022/123-2022.pdf), que modifica las RS 188-2010, 097-2012, 255-2015 y 300-2014.
- [F3] [Anexos de la RS 000123-2022/SUNAT](https://www.sunat.gob.pe/legislacion/superin/2022/anexo-123-2022.pdf).
- [F4] [Anexos de la RS 000108-2026/SUNAT](https://www.sunat.gob.pe/legislacion/superin/2026/anexo-000108-2026.pdf).
- [F5] [RS 000108-2026/SUNAT](https://www.sunat.gob.pe/legislacion/superin/2026/000108-2026.pdf) y su [fe de erratas](https://www.sunat.gob.pe/legislacion/superin/2026/feErratas-000108-2026.pdf).
- [F6] [Código Tributario, libro IV](https://www.sunat.gob.pe/legislacion/codigo/libro4/titulo1.htm).
- [F7] [RSNATI 000031-2026-SUNAT/700000](https://www.sunat.gob.pe/legislacion/superAdjunta/rsnati/2026/rsnati-000031-2026.pdf) y [los supuestos que cubre](https://www.sunat.gob.pe/legislacion/superAdjunta/rsnati/2022/anexo-rsnati-052-2022.pdf).
- [F8] [Código Tributario, libro II](https://www.sunat.gob.pe/legislacion/codigo/libro2/titulo4.htm).

**Sin confirmar**

| #   | Qué no se pudo confirmar                                                                                       | Mientras tanto                                                                        | Quién lo cierra                               |
| --- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------- |
| N1  | Plazo exacto para enviar la guía (RS 097-2012 art. 12, num. 12.1 b): no hallamos el texto vigente              | Nubefact acepta la emisión hasta 1 día después; emitimos y enviamos en el momento     | Contador                                      |
| N2  | Si SUNAT rechaza una guía privada con el indicador M1/L **y además** placa y conductor                         | Nubefact no admite el conductor con el indicador (13.20): van el indicador y la placa | Contador y primera guía real                  |
| N3  | Qué exige Nubefact en transporte público: su documento marca la placa como obligatoria siempre, y SUNAT no     | Se pide la placa en M1/L; con empresa de transporte es opcional                       | Cerrada en la demo (13.20)                    |
| N4  | Si `consultar_guia` refleja una baja hecha en el portal de SUNAT                                               | Se registra a mano (13.9)                                                             | Primera baja real                             |
| N5  | Máximo de líneas por guía en Nubefact o SUNAT                                                                  | El límite de la transferencia (500)                                                   | Demo: pasan 489 (13.20). SUNAT, sin confirmar |
| N6  | Cuánto tiempo sirve una guía cuya fecha de inicio ya pasó. La norma habla de un «plazo prudencial», sin número | Se sale el día declarado (GR-P6)                                                      | Contador                                      |
| N7  | Sanción concreta (comiso o multa) y su monto en 2026                                                           | —                                                                                     | Contador                                      |
| N8  | Si hubo normas posteriores que no figuren en el índice de SUNAT consultado                                     | Repetir la revisión antes de activar                                                  | Coordinadora                                  |

### 13.4 Cuándo se emite: antes de «Enviar»

Hoy «Enviar» saca el stock del origen y lo pasa a tránsito. Con la guía se agrega un paso previo; los estados de la transferencia no cambian.

1. **Borrador:** se arma la transferencia como hoy.
2. **«Emitir guía»:** pide los datos del traslado (13.6). `core` valida todo, comprueba el stock y, en una transacción, toma el correlativo y guarda la guía `pendiente` con su copia de líneas. Después llama a Nubefact.
3. **Espera:** Nubefact recibe y SUNAT responde en segundos o minutos. La pantalla se actualiza sola. Mientras tanto la transferencia sigue en borrador, **sus líneas no se editan** y sus unidades quedan **apartadas** (13.5).
4. **Aceptada:** se imprime la constancia con QR y se habilita «Enviar».
5. **«Enviar»:** verifica otra vez que la guía esté aceptada, que sus líneas sean las mismas y que hoy sea la fecha del traslado. En esa transacción mueve el stock a tránsito y anota con qué guía salió.

**Cuándo no hace falta:** si el origen y el destino están en el **mismo local** (misma dirección). La pantalla lo dice y permite enviar.

**Activación:** variable `GUIA_REMISION_DESDE` (AAAA-MM-DD, día de Lima). Sin ella, o antes de ese día, las transferencias siguen como hoy. Desde ese día, todo envío entre locales exige guía aceptada, también los borradores creados antes. No hay botón para saltarse la regla. Permite fusionar el código sin parar las transferencias y evita que un worker de desarrollo envíe guías de prueba. Una fecha mal escrita detiene el arranque del worker y bloquea «Emitir guía» y «Enviar» con un mensaje de configuración.

### 13.5 Stock apartado mientras se espera

Entre «Emitir guía» y «Enviar» pueden venderse las mismas unidades. Si pasa, la guía declara algo que ya no está. **Propuesta (GR-P4):**

- Las líneas de una transferencia **en borrador con guía viva** cuentan como apartadas en el origen, igual que una reserva de pedido: restan del disponible en caja, chat, web y otras transferencias. No es un movimiento de kardex ni un saldo nuevo: se calcula de la guía.
- Se liberan al enviar (el stock ya salió) o cuando la guía queda rechazada, descartada, sustituida o de baja.
- No vencen solas: la guía sigue vigente ante SUNAT. Si pasa la fecha del traslado sin enviar, sale un aviso para darla de baja.

«Viva» = `pendiente`, `enviado`, `aceptado` u `observado`. Una transferencia tiene **a lo más una guía viva** y puede tener varias muertas.

### 13.6 Datos de la guía

**Los pone el ERP**

| Dato              | De dónde sale                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Destinatario      | `empresa`: RUC, razón social y dirección fiscal (la misma empresa)                                                                                         |
| Partida y llegada | `local`: dirección (hasta 150 caracteres), ubigeo (6 dígitos) y código de establecimiento (4 dígitos)                                                      |
| Motivo            | `04`, fijo                                                                                                                                                 |
| Fecha de emisión  | Hoy, en America/Lima                                                                                                                                       |
| Líneas            | De la transferencia: código de SKU, unidad `NIU`, cantidad y descripción «producto, marca, talla, color» (hasta 250 caracteres). **Sin costos ni precios** |
| Observaciones     | El número de la transferencia (`TR-000123`)                                                                                                                |

**Los pone quien emite**

| Dato                                                                                    | Privado             | Público: empresa de transporte | Público: taxi o moto de tercero (M1/L) |
| --------------------------------------------------------------------------------------- | ------------------- | ------------------------------ | -------------------------------------- |
| Peso bruto total en kg (mayor que 0, hasta 3 decimales)                                 | Sí                  | Sí                             | Sí                                     |
| Bultos (entero, 1 a 999 999)                                                            | Sí                  | Sí                             | Sí                                     |
| Fecha                                                                                   | Inicio del traslado | Entrega al transportista       | Entrega al transportista               |
| ¿Auto (hasta 8 pasajeros) o moto?                                                       | Sí o no             | No                             | Sí, fijo                               |
| Placa (6 a 8 letras o números, sin guion, no todo ceros)                                | Sí                  | Opcional (N3)                  | Sí                                     |
| Conductor: tipo y número de documento, nombres, apellidos, licencia (9 o 10 caracteres) | Sí                  | No se pide                     | No se pide                             |
| Transportista: RUC y razón social                                                       | No                  | Sí                             | Opcional                               |

- SUNAT exige el número de bultos solo en comercio exterior, pero Nubefact lo exige siempre.
- El catálogo no guarda pesos, así que el peso se escribe a mano. No se inventa uno por defecto.
- El RUC del transportista se valida con su dígito verificador y no puede ser el nuestro.
- En transporte público Nubefact pide también `fecha_de_inicio_de_traslado`: se manda la misma fecha de entrega.
- **Productos con número de serie:** SUNAT pide la serie en la descripción. Hoy ningún producto la usa (`garantias.md`, 10.5e). Cuando se active, las series se capturan al emitir la guía y no al enviar; mientras tanto, una transferencia con un SKU con serie no puede emitir guía (`GUIA_CON_SERIE`).

### 13.7 Series y correlativos

- Una serie `T` + 3 caracteres por **local de partida**, sin caja. Ya están en el seed: `T001` central, `T002` tienda 1, `T003` tienda 2.
- El correlativo se toma al emitir, dentro de la transacción y con bloqueo de la fila de `serie`, igual que en una venta. **Nunca se reutiliza**, tampoco si la guía se rechaza o se descarta.
- Sin serie `09` activa en el local, o con más de una, no se emite y el mensaje dice qué corregir en Maestros.
- Cada serie debe existir también en Nubefact, como «Guía de remisión remitente».
- Las guías hechas en el portal de SUNAT llevan la serie que pone SUNAT (por ejemplo `EG07`) y no usan la tabla `serie`.

### 13.8 Estados, consulta y fallos

| Estado       | Significa                                                   | ¿Permite enviar?                 | Sigue a                                                                     |
| ------------ | ----------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------- |
| `pendiente`  | Guardada; Nubefact aún no confirma que la recibió           | No                               | `enviado`, `aceptado`, `observado`, `rechazado`, `descartada`, `sustituida` |
| `enviado`    | Nubefact la tiene; SUNAT no responde                        | No                               | `aceptado`, `observado`, `rechazado`, `sustituida`                          |
| `aceptado`   | CDR aceptada                                                | **Sí**                           | `de_baja`                                                                   |
| `observado`  | CDR aceptada con observaciones                              | **Sí**, mostrando la observación | `de_baja`                                                                   |
| `rechazado`  | SUNAT la rechazó: no ampara nada                            | No                               | —                                                                           |
| `descartada` | Nunca llegó a existir en Nubefact                           | No                               | —                                                                           |
| `sustituida` | Se reemplazó por una hecha en SUNAT sin saber si esta llegó | No                               | —                                                                           |
| `de_baja`    | Dada de baja en SUNAT y registrada aquí                     | No                               | —                                                                           |

**Son dos pasos.** `generar_guia` casi siempre responde `aceptada_por_sunat: false` sin código: no es un rechazo, es `enviado`. El resultado, el QR y los enlaces llegan con `consultar_guia`. La interpretación de códigos es la de los comprobantes (sección 12): 2000 a 3999 rechaza, desde 4000 observa.

**Ritmo de consulta.** Hay alguien esperando con la mercadería lista, así que es más rápido que el de los comprobantes: a los 5, 10, 20 y 40 s, y luego cada 60 s, hasta 60 consultas (casi 1 hora). Después se detiene con aviso y «Consultar ahora».

| Qué pasa                                                                                   | Qué hace el ERP                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Red, timeout, HTTP 5xx o `40` al emitir                                                    | Queda `pendiente` y el worker reintenta con el ritmo de los comprobantes (30 s que se duplican)                                                                                                                                                                                             |
| `23` ya existe                                                                             | Si **esta** guía tuvo antes un intento sin respuesta clara, es la nuestra: se consulta. Si el `23` llega en su primer intento, el número ya se usó con otra guía: se detiene (`correlativo_usado`). La respuesta de una guía no trae datos para comparar, a diferencia de la de una factura |
| `24` no existe, al consultar                                                               | Nunca llegó: se vuelve a emitir                                                                                                                                                                                                                                                             |
| `20` o `21` (formato o dato)                                                               | Se detiene (`corregir`). Nubefact no la registró: se descarta y se emite otra corregida                                                                                                                                                                                                     |
| `22`, o pasó más de 1 día desde la emisión                                                 | Se detiene (`fuera_de_plazo`): se descarta y se emite otra                                                                                                                                                                                                                                  |
| Rechazo de SUNAT                                                                           | `rechazado`. Se corrige el dato y se emite **otra guía con número nuevo**, con los datos ya llenos                                                                                                                                                                                          |
| SUNAT `1033` (registrada antes con otros datos)                                            | Se detiene (`correlativo_usado`): se revisa en el portal de SUNAT                                                                                                                                                                                                                           |
| Problema de la cuenta (`10`, `11`, `12`, `50`, `51`, `21` del emisor, rechazo 2010 o 2011) | Pausa **la misma cola** de los comprobantes: la cuenta es una sola. Con la cola pausada, «Emitir guía» no gasta correlativo                                                                                                                                                                 |

**«Descartar»** solo se permite si se confirma que no existe: Nubefact la rechazó con `20`, `21` o `22`, o una consulta hecha en ese momento responde `24`. Con timeout no se descarta: puede haber llegado. También se permite si se detuvo por un `23` en su primer intento (`correlativo_usado`): el número es de otra guía y la nuestra nunca entró (GR-53; aprobado por Andrés el 2026-12-25).

**Si Nubefact no responde y hay que salir:** la mercadería **no sale sin guía aceptada**. La salida es:

1. Alguien con clave SOL emite la guía en el portal de SUNAT.
2. En la transferencia, «Registrar guía hecha en SUNAT»: serie, número, fecha del traslado, los datos de 13.6 y una casilla que confirma que SUNAT la muestra aceptada.
3. Si había una guía del ERP sin respuesta, pasa a `sustituida`: no se emite más, pero el worker la sigue consultando. Si al final fue aceptada, avisa «hay dos guías para la misma transferencia» para revisar su baja con el contador.
4. Desde ahí la transferencia se envía normal.

### 13.9 Baja y cambios

- **Antes de salir** (no se viaja, cambia el conductor, el vehículo, la fecha o las cantidades): se da de baja en SUNAT con clave SOL y después se registra en el ERP con «Registrar baja», fecha y motivo. El ERP **no** da de baja en SUNAT y la pantalla lo dice. Recién ahí se liberan las líneas y se puede corregir, emitir otra o anular la transferencia.
- **Una transferencia con guía viva no se anula ni se edita.**
- **Después de salir:** el ERP no permite registrar la baja. La norma solo la admite si cambia el destinatario, y aquí siempre es la misma empresa.
- **En el camino** (el vehículo se malogra, cambia el conductor, el local está cerrado): se emite la **guía por evento** en el portal antes de seguir. El ERP guarda una nota en la guía (número de la guía por evento, qué pasó, quién y cuándo). Si la mercadería vuelve al origen, se recibe en el destino del sistema y regresa con otra transferencia (GR-P11).

### 13.10 Recepción, faltantes y sobrantes

- La recepción **no cambia**: ciega, por otra persona, con faltante a un ajuste `diferencia_transferencia` y sobrante a un ajuste aparte (`inventario.md`, sección 8).
- **La guía no se toca por un faltante.** Declara lo que salió; lo que no llegó queda en el ajuste, que enlaza la transferencia y su guía. Si el faltante aparece después en el origen y se vuelve a mandar, es otra transferencia con otra guía.
- **Sobrante:** viajó algo que la guía no declaraba. Además del ajuste, la guía se marca «viajó con sobrante» para que operaciones lo revise.
- **La recepción sigue ciega:** quien recibe ve de la guía solo el número, el estado, la placa, los bultos y el QR. No ve las líneas ni el PDF hasta confirmar la recepción. El QR abre la guía completa en SUNAT; por eso la constancia pide contar antes de abrirlo (GR-P9).

### 13.11 Permisos

Cuatro acciones nuevas, verificadas en el servidor. **Revisión manual.**

| Acción                                                                           | admin | operaciones | encargada                                          | contador | Los demás |
| -------------------------------------------------------------------------------- | ----- | ----------- | -------------------------------------------------- | -------- | --------- |
| `guias.ver`: lista, detalle sin documento ni licencia, constancia                | Todas | Todas       | Las que salen de su tienda o llegan a ella (13.10) | Todas    | No        |
| `guias.emitir`: emitir, descartar, consultar, reintentar                         | Sí    | Sí          | Las que salen de su tienda                         | No       | No        |
| `guias.registrar_sunat`: registrar una guía hecha en SUNAT, una baja o un evento | Sí    | Sí          | No                                                 | Sí       | No        |
| `guias.ver_conductor`: documento y licencia completos y PDF                      | Sí    | Sí          | Las que salen de su tienda                         | Sí       | No        |

- «Enviar» sigue siendo `transferencias.gestionar`, y recibir, `transferencias.recibir` (nunca quien envió).
- Reanudar la cola pausada sigue siendo solo de `admin`.
- Vehículos y conductores frecuentes: los administran admin y operaciones; la encargada los elige.

### 13.12 Datos personales del conductor (Ley 29733)

- **Qué se guarda:** tipo y número de documento, nombres, apellidos y licencia. Nada más: ni teléfono, ni dirección, ni foto. En un taxi o moto de tercero no se pide ningún dato del conductor.
- **Para qué:** cumplir la obligación tributaria de emitir la guía. No se usa para asistencia, evaluación ni marketing.
- **Dónde:** en la guía (copia que no cambia) y en la lista de conductores frecuentes. Al desactivar a alguien de la lista se borran ahí su documento y su licencia; la guía emitida los conserva mientras deba conservarse como documento tributario.
- **Quién los ve:** solo `guias.ver_conductor`. Los demás ven el nombre y el documento enmascarado (`*****678`).
- **Nunca** en logs, en la auditoría (solo «cambió el conductor») ni en la URL. En `envio_sunat`, el mensaje de Nubefact se guarda con el documento, la licencia y el nombre del conductor tapados.
- **El PDF de Nubefact los contiene** y su enlace abre sin clave: solo se entrega a quien tiene `guias.ver_conductor`.
- El aviso al conductor y el plazo de conservación los confirma un abogado, junto con lo pendiente de `clientes.md` (CA-P2).

### 13.13 Tablas, pantallas y entregas

**Tablas previstas** (borrador; actualiza la sección 10 de `modelo-datos.md`). La migración es la **siguiente libre**: le toca la **0059** (2026-12-25; contabilidad, que no ha empezado, pasa a la 0060). La coordinadora lo confirma al abrir la G3, y no va en paralelo con otra.

- **`guia_remision`:** `transferencia_id`, `origen` (`erp` | `sol`), `serie_id` (nulo si es `sol`), `serie`, `correlativo`, `fecha_emision`, `fecha_traslado`, `motivo_traslado` (`04`), `modalidad` (`privado` | `publico`), `vehiculo_m1_l`, `peso_bruto_kg` `numeric(12,3)`, `bultos`, copia de partida y llegada (local, dirección, ubigeo, establecimiento), copia del destinatario, `placa`, datos del conductor, datos del transportista, `estado_sunat` (13.8), respuesta, `qr_cadena`, enlaces, `aceptada_en`, datos de la baja (fecha, motivo, quién), nota de evento, `viajo_con_sobrante`, `created_at`, `updated_at`, `created_by`.
  - Único (`serie`, `correlativo`). Índice único parcial: **una guía viva por transferencia**.
  - `CHECK` por modalidad: privado exige placa y conductor; público no admite conductor.
  - Inmutable salvo estado, respuesta, baja, nota de evento y marca de sobrante (trigger y permisos por columna, como `comprobante`).
- **`guia_remision_linea`** (solo se inserta): `sku_id`, `codigo`, `descripcion`, `unidad_medida`, `cantidad`.
- **`vehiculo_traslado`** (placa, M1/L, activo) y **`conductor_traslado`** (documento, nombres, apellidos, licencia, activo): listas para no reescribir (GR-P8).
- **`transferencia.guia_remision_id`:** ya existe sin llave foránea; se le agrega. Es la guía con la que salió y se fija al enviar.
- **`envio_sunat`:** `comprobante_id` pasa a opcional y se agrega `guia_remision_id`, con `CHECK` de exactamente uno. **`cola_facturacion`:** `guia_remision_id`, para saber qué la pausó.

**Código previsto:** reglas puras en `core/facturacion` (armar la guía, interpretar la respuesta, ritmo de consulta); una interfaz `ProveedorGuias` con `emitirGuia` y `consultarGuia`, sin baja, aparte de `ProveedorComprobantes`; en `packages/sunat`, el adaptador y su doble en memoria; en el worker, una cola propia `emitir_guia` que respeta la pausa común.

**Pantallas**

1. **Detalle de la transferencia:** bloque «Guía de remisión» con el estado en palabras («Esperando a SUNAT…», «Aceptada: ya puede salir», «Rechazada: …»), «Emitir guía», «Imprimir constancia», «Registrar guía hecha en SUNAT», «Registrar baja» y las guías anteriores. «Enviar» dice por qué está bloqueado.
2. **Emitir guía:** primero «¿Quién lleva la mercadería?» (vehículo de la empresa, empresa de transporte, taxi o moto), y según eso los campos de 13.6. Muestra direcciones y ubigeos para revisarlos. Usable en celular.
3. **Constancia de traslado** (`/hojas/guia/[id]`, A4 o media hoja): QR, serie y número, RUC, partida, llegada, fecha, placa y bultos. **Sin líneas, cantidades ni documento del conductor.** Solo se imprime con la guía aceptada.
4. **Inventario → Guías de remisión:** lista con filtros por local, estado y fechas; detalle con intentos.
5. **Vehículos y conductores**, dentro de Maestros.
6. **Avisos del encabezado:** «N guías por revisar» (detenidas, rechazadas sin reemplazo, vencidas sin enviar o duplicadas) para quien puede actuar.

**Entregas** (cada una con su rama y su PR)

| #       | Qué                                                                                                                | Modelo               | Depende de              |
| ------- | ------------------------------------------------------------------------------------------------------------------ | -------------------- | ----------------------- |
| **G0**  | Esta spec aprobada, con las respuestas en la sección 12                                                            | —                    | Andrés                  |
| **G1**  | Reglas puras con TDD: datos por modalidad, armado, estados, ritmo de consulta, cuándo se puede enviar, enmascarado | Opus                 | G0                      |
| **G2**  | `ProveedorGuias`, adaptador de Nubefact y doble de pruebas                                                         | Opus                 | G1                      |
| **G3**  | Migración, servicios, stock apartado, bloqueo de «Enviar», permisos y cola del worker                              | Opus                 | G2 y turno de migración |
| **G4a** | Pantallas de la transferencia: emitir, estado, constancia, registrar guía y baja                                   | Sonnet (revisa Opus) | G3                      |
| **G4b** | Lista de guías, vehículos y conductores, avisos                                                                    | Sonnet (revisa Opus) | G3                      |
| **G5**  | Prueba local contra la demo (L9), cerrar N2, N3 y N5, y lista de activación                                        | Local, con Andrés    | L1, G4a, G4b            |

**Antes de activar en producción:** los tres locales declarados en el RUC con su código de establecimiento; direcciones y ubigeos reales en Maestros; series `T` creadas en Nubefact; una persona con clave SOL (usuario secundario) que sepa emitir y dar de baja; respuestas del contador; y revisar de nuevo las normas (N8).

La demo de Nubefact valida solo una parte (su documento lo advierte): una guía aceptada ahí **no garantiza** que SUNAT la acepte en producción. La primera guía real se hace con una transferencia chica.

### 13.14 Casos de prueba

**Datos comunes** (ficticios): empresa RUC 20999999990. Central (`CEN`, `T001`, establecimiento 0000), Tienda 1 (`TDA1`, `T002`, 0001), Tienda 2 (`TDA2`, `T003`, 0002). Hoy es 2027-01-15. `GUIA_REMISION_DESDE=2027-01-01`. Transferencia base **TR-A:** CEN → TDA1, 10 × SKU-1 y 5 × SKU-2, con 12 y 5 en stock. Traslado base **privado:** 8.5 kg, 2 bultos, placa `ABC123`, conductor con DNI `12345678` y licencia `Q12345678`, fecha 2027-01-15.

**Datos y armado**

| #     | Entrada                                                        | Resultado esperado                                                                                                                                                                                     |
| ----- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GR-01 | TR-A con el traslado base                                      | Guía `T001-1`: tipo 7, motivo `04`, transporte `02`, destinatario = nuestro RUC, establecimientos `0000` y `0001`, ubigeos de ambos locales, 2 líneas (10 y 5), 8.5 `KGM`, 2 bultos, placa y conductor |
| GR-02 | GR-01 en auto (M1)                                             | Igual, con el indicador `06` y la placa, **sin datos del conductor**; el ERP los exige y los guarda (cambiado el 2026-12-25, 13.20)                                                                    |
| GR-03 | Público, empresa con RUC válido, entrega 2027-01-15            | Transporte `01`, RUC y razón social, `fecha_de_entrega_al_transportista` = 15-01-2027, sin conductor                                                                                                   |
| GR-04 | Público en moto de tercero, placa `1234AB`, sin RUC            | Transporte `01`, indicador `06`, placa, sin datos de conductor ni de transportista                                                                                                                     |
| GR-05 | Privado sin licencia                                           | Rechazo `GUIA_CONDUCTOR_INCOMPLETO`; no se gasta correlativo                                                                                                                                           |
| GR-06 | Público con empresa de transporte sin RUC                      | Rechazo `GUIA_TRANSPORTISTA_INCOMPLETO`                                                                                                                                                                |
| GR-07 | Transportista con nuestro propio RUC                           | Rechazo `GUIA_TRANSPORTISTA_PROPIO`                                                                                                                                                                    |
| GR-08 | Peso `0`; peso `0.001`; peso `8.5555`                          | Rechazo; se acepta; rechazo (más de 3 decimales)                                                                                                                                                       |
| GR-09 | Bultos `0`; `1`; `1.5`                                         | Rechazo; se acepta; rechazo                                                                                                                                                                            |
| GR-10 | Placa `abc-123`; `AB12`; `000000`                              | Se guarda `ABC123`; rechazo; rechazo                                                                                                                                                                   |
| GR-11 | DNI de 7 dígitos; licencia de 8 caracteres                     | Rechazo en ambos                                                                                                                                                                                       |
| GR-12 | Traslado 2027-01-14 (ayer); 2027-01-15; 2027-01-18; 2027-01-19 | Rechazo; se acepta; se acepta; rechazo (máximo 3 días, GR-P6)                                                                                                                                          |
| GR-13 | Emitir a las 23:30 de Lima del 15 de enero (ya es 16 en UTC)   | `fecha_emision` = 2027-01-15                                                                                                                                                                           |
| GR-14 | Descripción de 300 caracteres con comillas y tildes            | Cortada a 250, válida en JSON, con tildes                                                                                                                                                              |
| GR-15 | Cualquier guía armada                                          | No contiene costos, precios ni valores                                                                                                                                                                 |

**Emisión y correlativo**

| #     | Entrada                                          | Resultado esperado                                                          |
| ----- | ------------------------------------------------ | --------------------------------------------------------------------------- |
| GR-16 | Emitir TR-A con `T001` en 0                      | Guía `T001-1` `pendiente`; `ultimo_correlativo` = 1; TR-A sigue en borrador |
| GR-17 | Dos transferencias del central emiten a la vez   | `T001-1` y `T001-2`, sin repetir                                            |
| GR-18 | Dos personas emiten la guía de TR-A a la vez     | Una guía; la segunda recibe `GUIA_YA_EXISTE`; un solo correlativo           |
| GR-19 | El local no tiene serie `09` activa, o tiene dos | Rechazo `GUIA_SIN_SERIE` o `GUIA_SERIE_AMBIGUA`; nada guardado              |
| GR-20 | SKU-1 con 9 disponibles (se piden 10)            | Rechazo «stock insuficiente»; no se gasta correlativo                       |
| GR-21 | Cola pausada                                     | Rechazo `COLA_PAUSADA`; no se gasta correlativo ni se llama a Nubefact      |
| GR-22 | Transferencia con un SKU que controla serie      | Rechazo `GUIA_CON_SERIE`                                                    |

**Respuestas del proveedor**

| #     | Entrada                                                        | Resultado esperado                                                   |
| ----- | -------------------------------------------------------------- | -------------------------------------------------------------------- |
| GR-23 | `generar_guia` responde no aceptada, sin código                | `enviado`; siguiente consulta en 5 s                                 |
| GR-24 | `consultar_guia` responde aceptada, con QR y enlaces           | `aceptado`; QR y enlaces guardados; «Enviar» habilitado              |
| GR-25 | Aceptada con nota, o con código 4000 o mayor                   | `observado`; se puede enviar y se ve la observación                  |
| GR-26 | No aceptada con código 2000 a 3999                             | `rechazado`; stock liberado; «Emitir otra guía» con los datos llenos |
| GR-27 | Se emite otra después de GR-26                                 | `T001-2`; la `T001-1` se conserva rechazada                          |
| GR-28 | Timeout al emitir; el reintento da `23`; la consulta, aceptada | `aceptado`, una sola guía                                            |
| GR-29 | `23` en el **primer** intento de la guía                       | Detenida `correlativo_usado`; nunca aceptada                         |
| GR-30 | Al consultar, `24`                                             | Se emite de nuevo con el mismo número                                |
| GR-31 | `21` por un dato (por ejemplo, serie no registrada)            | Detenida `corregir`; la cola sigue                                   |
| GR-32 | `21` «Su estado y condición…», o rechazo 2010                  | La cola común se pausa: tampoco salen comprobantes                   |
| GR-33 | 60 consultas sin respuesta                                     | Detenida `intentos_agotados` con aviso; «Consultar ahora» funciona   |
| GR-34 | La respuesta es de otra serie o número                         | `respuesta_invalida`; el estado no cambia                            |
| GR-35 | Descartar con `24` confirmado; descartar con timeout           | `descartada` y stock liberado; rechazo `GUIA_SIN_CONFIRMAR`          |

**Envío, stock y activación**

| #     | Entrada                                                                         | Resultado esperado                                                                 |
| ----- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| GR-36 | Enviar TR-A con la guía `pendiente`, `enviado` o `rechazado`, o sin guía        | Rechazo `GUIA_NO_ACEPTADA`; el kardex no cambia                                    |
| GR-37 | Enviar TR-A con la guía `aceptado`, el 2027-01-15                               | `enviada`; salen 10 y 5 del central y entran a tránsito; `guia_remision_id` fijado |
| GR-38 | Guía aceptada para el 15; se intenta enviar el 14 o el 16                       | Rechazo `GUIA_FUERA_DE_FECHA` en ambos                                             |
| GR-39 | Guía viva de TR-A (10 de los 12 de SKU-1); un pedido por chat pide 3 al central | «Stock insuficiente»: hay 2 disponibles                                            |
| GR-40 | Igual que GR-39, después de registrar la baja                                   | Hay 12 disponibles; el pedido pasa                                                 |
| GR-41 | Editar las líneas o anular TR-A con guía viva                                   | Rechazo `TRANSFERENCIA_CON_GUIA`                                                   |
| GR-42 | Sin `GUIA_REMISION_DESDE`, o antes de esa fecha                                 | Se envía sin guía, como hoy                                                        |
| GR-43 | Transferencia entre dos almacenes del mismo local                               | Se envía sin guía                                                                  |

**Baja, guía hecha en SUNAT y recepción**

| #     | Entrada                                                               | Resultado esperado                                                             |
| ----- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| GR-44 | Registrar la baja de una guía aceptada, sin enviar, con motivo        | `de_baja`; TR-A editable; queda quién y cuándo                                 |
| GR-45 | Registrar la baja con TR-A ya enviada                                 | Rechazo `GUIA_YA_VIAJO`                                                        |
| GR-46 | Guía `pendiente` por timeout; se registra la `EG07-25` hecha en SUNAT | La del ERP pasa a `sustituida`; la `EG07-25` queda `aceptado`; se puede enviar |
| GR-47 | Después de GR-46, la consulta dice que la del ERP fue aceptada        | Sigue `sustituida`; aviso «dos guías para TR-A»; no cambia el stock            |
| GR-48 | TDA1 recibe 8 de los 10 de SKU-1 y los 5 de SKU-2                     | Ajuste por 2; la guía sigue declarando 10 y 5                                  |
| GR-49 | TDA1 recibe 11 de SKU-1                                               | Entran 10; ajuste por 1; guía marcada «viajó con sobrante»                     |

**Permisos y datos personales**

| #     | Entrada                                                                                                                | Resultado esperado                                                                                                                                                                                               |
| ----- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GR-50 | La encargada de TDA1 emite una guía que sale de TDA2, o registra una baja; una vendedora abre una guía por URL         | Rechazo en el servidor en los tres casos                                                                                                                                                                         |
| GR-51 | La encargada de TDA1 abre la guía de TR-A antes de recibir                                                             | Ve número, estado, placa, bultos y QR; no ve líneas, cantidades, PDF ni documento                                                                                                                                |
| GR-52 | Nubefact devuelve un error que repite `12345678`, la licencia y el nombre del conductor                                | `envio_sunat`, logs y auditoría no los contienen                                                                                                                                                                 |
| GR-53 | Descartar la guía detenida por GR-29 (`23` en su primer intento); lo mismo si antes hubo un timeout                    | `descartada`, stock liberado y se puede emitir otra con número nuevo; con timeout previo, rechazo `GUIA_SIN_CONFIRMAR` (aprobado el 2026-12-25)                                                                  |
| GR-54 | 12 en el origen, 3 reservadas por un pedido por chat; sin guía del ERP, se registra la `EG07-25` por 10 hecha en SUNAT | Se registra `aceptado` y avisa que faltan unidades; disponible 0, nunca negativo; el pedido se cobra igual; «Enviar» se rechaza por stock hasta que haya unidades o se registre la baja (aprobado el 2026-12-25) |

**Además:** adaptador contra un servidor HTTP falso con las respuestas de la documentación; integración con PostgreSQL (inmutabilidad, una guía viva, `envio_sunat` con exactamente un documento); y una e2e con el proveedor falso: emitir, aceptar, imprimir, enviar y recibir con faltante. Ninguna prueba automática llama a Nubefact.

### 13.15 Preguntas para Andrés

**Aprobadas las propuestas el 2026-12-25.** Quedan abiertos los datos de GR-P2 y GR-P7 (ver el estado de la sección).

**GR-P1. ¿La mercadería espera a que SUNAT acepte?** Ejemplo: son las 9:00, la camioneta está cargada y SUNAT tarda 4 minutos. **Propuesta:** sí, espera; «Enviar» se habilita al aceptarse. Es lo que manda la norma: salir con la guía «en proceso» equivale a salir sin guía. Para no perder tiempo, la guía se puede emitir desde el día anterior.

**GR-P2. ¿En qué se traslada hoy y a nombre de quién está el vehículo?** Ejemplo: la camioneta la maneja alguien de la familia, pero está a su nombre y no al de la empresa. **Propuesta:** el sistema admite las tres formas (vehículo de la empresa, empresa de transporte, taxi o moto), y tú nos dices cuál usan. Si el vehículo es de una persona de la familia, el contador decide cómo declararlo: para SUNAT, «privado» es con unidades propias o en arrendamiento financiero.

**GR-P3. ¿También las transferencias chicas?** Ejemplo: Tienda 2 necesita un par de zapatillas que está en Tienda 1 y una vendedora lo lleva en taxi. **Propuesta:** sí, toda transferencia entre locales, sin mínimo. No encontramos una excepción por cantidad. En taxi el formulario es corto: peso, bultos y placa.

**GR-P4. ¿Se apartan las unidades desde que se emite la guía?** Ejemplo: la guía dice 10 pelotas, el central tiene 12 y, mientras SUNAT responde, un pedido por chat pide 3. **Propuesta:** sí, el pedido ve 2 disponibles. Si no, habría que dar de baja la guía en SUNAT y hacer otra. _Es una regla de stock: se aprueba con GR-39 y GR-40._

**GR-P5. Si Nubefact se cae, ¿qué hacemos?** Ejemplo: sábado, 3 horas sin servicio y Tienda 1 sin tallas. **Propuesta:** operaciones hace la guía en el portal de SUNAT y la registra en el ERP; si el portal tampoco funciona, la mercadería espera. El talonario de contingencia queda para decidir con el contador.

**GR-P6. ¿Con cuánta anticipación, y qué pasa si no se sale ese día?** Ejemplo: guía para el viernes 15, pero la camioneta sale el sábado 16. **Propuesta:** se puede declarar una fecha de hoy hasta 3 días después, y solo se envía ese día. Si se pasó, se da de baja y se emite otra. Es más trabajo, pero la fecha declarada siempre es la verdadera.

**GR-P7. ¿Quién emite y quién registra bajas?** Ejemplo: Tienda 1 manda 6 polos a Tienda 2 un domingo sin operaciones. **Propuesta:** la encargada emite las que salen de su tienda. Las bajas y las guías hechas en SUNAT las registran admin, operaciones o contador, porque requieren clave SOL. Falta que digas **quién tendrá esa clave**, incluidos los domingos.

**GR-P8. ¿Guardamos una lista de vehículos y conductores?** Ejemplo: la misma persona lleva la mercadería tres veces por semana. **Propuesta:** sí, se elige de una lista y no se escribe el DNI cada vez. Al desactivar a alguien se borran su documento y su licencia de la lista.

**GR-P9. ¿Qué papel lleva el conductor?** Ejemplo: hoy viaja la hoja de transferencia con las cantidades, así que quien recibe puede copiarlas en vez de contar. **Propuesta:** lleva una constancia con el QR, sin cantidades, y la hoja interna se queda en el origen. El QR abre la guía completa en SUNAT, así que no lo impide del todo, pero ya no está a la vista.

**GR-P10. ¿Quién pesa los paquetes?** Ejemplo: 2 cajas con 10 pelotas y 5 polos. **Propuesta:** quien emite pesa y escribe el total. Hace falta una balanza en el central y en cada tienda. Un peso por producto en el catálogo se puede agregar después.

**GR-P11. Si no se puede entregar y la mercadería vuelve, ¿cómo se registra?** Ejemplo: la camioneta llega a Tienda 1, está cerrada y regresa al central. **Propuesta:** se hace la guía por evento en SUNAT; en el ERP, Tienda 1 la recibe y crea la transferencia de regreso. Ocurriría poco y evita un flujo nuevo, aunque el stock figure un momento en Tienda 1. La alternativa es una acción «Regresó al origen», que sería otra entrega.

**GR-P12. ¿Desde cuándo es obligatoria?** Ejemplo: el código queda listo en febrero, pero el ERP llega al VPS en marzo. **Propuesta:** se fusiona apagada y se enciende el primer día del piloto (L8), después de una guía real de prueba. Hasta entonces, las transferencias reales necesitan su guía hecha en el portal de SUNAT.

### 13.16 Preguntas para el contador

1. ¿Los tres locales están declarados en el RUC como establecimientos anexos, y con qué código?
2. Si el vehículo es de una persona de la familia y no de la empresa, ¿se declara como transporte privado o público? ¿Hace falta un contrato?
3. En un auto propio (M1), Nubefact no admite los datos del conductor: la guía lleva solo la placa y el indicador. ¿Lo confirma (N2)?
4. ¿Qué plazo de envío rige (N1) y cuánto margen hay si se sale después de la fecha declarada (N6)?
5. ¿Hay problema si un número de guía queda sin usar porque Nubefact nunca la registró?
6. Si quedan dos guías aceptadas para un mismo traslado (13.8), ¿se da de baja la que no viajó aunque la mercadería ya haya salido?
7. ¿Conviene tener un talonario de contingencia?
8. ¿Cuántos años se conservan las guías y qué sanción se aplica hoy por un traslado sin guía (N7)?

### 13.17 Notas de la entrega G3 (2026-12-25)

- **Apagada:** sin `GUIA_REMISION_DESDE`, o antes de esa fecha, no se emiten ni se registran guías, y las transferencias se envían como siempre. Una fecha mal escrita detiene el worker al arrancar.
- **Quién envía:** la llamada a Nubefact no retiene la transacción ni una conexión. Quien envía toma la guía por 2 minutos (`tomada_hasta`); si se cae, otro la retoma. Cada emisión se cuenta **antes** de llamar.
- **Cuándo le toca** lo dice `proximo_intento_en`. El worker revisa cada 5 s y encola `emitir_guia`, un trabajo por guía. Con la cola común pausada no encola ni envía.
- **Datos del conductor:** ni los registros ni la auditoría los llevan; la auditoría guarda solo números, estados y fechas.
- **La API de la tienda** resta lo apartado leyendo solo la transferencia, el estado, el SKU y la cantidad de la guía.

**Decidido (Andrés, 2026-12-25: «Registrarla igual»), GR-54.** Una guía hecha en SUNAT se registra aunque el stock libre no alcance, porque ya existe. Aparta lo que declara y el disponible queda en 0. El registro devuelve qué falta, para que la pantalla (G4b) lo avise. «Enviar» sigue exigiendo las unidades: lo reservado por un pedido no sale en la transferencia.

### 13.18 Notas de la entrega G4a (2026-12-25)

- **Dónde:** el bloque «Guía de remisión» en el detalle de la transferencia, `/inventario/transferencias/[id]/guia/nueva` (emitir), `/inventario/transferencias/[id]/guia/sunat` (registrar) y `/hojas/guia/[id]` (constancia). Con la guía apagada el bloque no aparece, salvo que la transferencia ya tenga guías.
- **Por qué no se puede enviar** lo calcula la misma regla que usa «Enviar». Una fecha de activación mal escrita se muestra ahí y no rompe la pantalla.
- **La pantalla se refresca cada 5 s** mientras se espera a SUNAT; quien pregunta a Nubefact es el worker. «Consultar ahora» sirve sin él.
- **GR-54:** al registrar una guía de SUNAT sin stock libre suficiente, la transferencia avisa que no se podrá enviar hasta que haya unidades.
- **El contador** registra guías pero no las emite, y no abre transferencias: llega a su formulario desde la lista de guías (G4b).
- **Guía de SUNAT sin QR:** la constancia pide llevar también la impresión del portal.
- **E2e:** el servidor de pruebas corre con la guía encendida y el doble en memoria; las transferencias con la guía apagada las cubre la integración.

### 13.19 Notas de la entrega G4b (2026-12-25)

- **Dónde:** `/inventario/guias` (lista), `/inventario/guias/[id]` (detalle con lo que declara y sus intentos) y `/maestros/traslados` (vehículos y conductores, para admin y operaciones).
- **Qué cuenta en «N guías por revisar»** (una sola definición, en `core/facturacion/detencion-guia.ts`, para la lista, el bloque de la transferencia y el aviso):
  - _Detenida:_ el worker ya no la mueve. Las que esperan a que se reanude la cola no cuentan: para eso está el aviso rojo.
  - _Rechazada:_ la transferencia sigue en borrador y no se emitió ni registró otra después. Una descartada no la reemplaza.
  - _Vencida:_ aceptada, la transferencia sigue en borrador y ya pasó el día del traslado. Avisa hasta que se registre la baja, porque sigue apartando stock.
  - _Duplicada:_ SUNAT aceptó una guía ya sustituida (GR-47).
- **Una sustituida avisa solo 30 días** (duplicada o detenida), como los comprobantes: no tiene cómo pasar a otro estado y si no avisaría para siempre. Se sigue viendo en la lista.
- **A quién se le avisa:** a quien puede emitir o registrar en el local de partida. La encargada del destino ve la guía en su lista, pero no el motivo ni el aviso.
- **El contador** entra por la lista: desde el detalle registra bajas y guías de SUNAT. Si la transferencia nunca tuvo una guía en el ERP no aparece ahí: la registra operaciones o el admin.
- **Corregido:** una guía sustituida que nunca llegó a Nubefact se mostraba detenida, aunque ya había terminado.

### 13.20 Notas de la entrega G5: prueba contra la demo (2026-12-25)

Veinte guías desde la base desechable `aspire_wt8`, con los servicios reales de `core`: 7 aceptadas y 13 descartadas (las primeras, antes de crear las series `T` en la cuenta demo).

**La demo no es SUNAT.** «ACEPTADA» lo responde Nubefact con validaciones parciales, y el QR es una dirección de prueba. Lo que sigue prueba el ERP y lo que exige Nubefact, no que SUNAT acepte.

| Caso                                                                  | Resultado en la demo                                                                                     |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Vehículo propio que no es M1 (`T001-12`)                              | Aceptada en 9.4 s, con QR, PDF, XML y CDR                                                                |
| Auto propio (M1) **con** conductor                                    | Rechazada con `21`: «Si el indicador es IndicadorTrasladoVehiculoM1L No debe enviar datos del conductor» |
| Auto propio (M1) sin conductor (`T001-13`)                            | Aceptada                                                                                                 |
| Taxi o moto (`T001-14`) y empresa de transporte sin placa (`T001-15`) | Aceptadas                                                                                                |
| 489 líneas (`T003-3`)                                                 | Aceptada: 5 s al emitir y 7 s al consultar, 19 s en total                                                |
| Cola de guías del worker (`T001-16`)                                  | Consultada y aceptada sola                                                                               |
| La respuesta se pierde al emitir (`T001-17`, GR-28)                   | El worker reintenta, recibe `23`, consulta y queda aceptada, sin duplicarse                              |

- **N2:** Nubefact no admite conductor junto con el indicador M1/L. **Decidido (Andrés, 2026-12-25: «Sí, sin conductor»):** en auto propio la guía lleva el indicador y la placa, sin conductor. El ERP lo sigue pidiendo y guardando, para saber quién llevó la mercadería. Cambia GR-02; lo confirma el contador antes de producción.
- **N3, cerrada en la demo:** la placa es opcional con empresa de transporte.
- **N5, cerrada en la demo:** 489 líneas pasan; no se probó el máximo de 500. Falta ver si SUNAT acepta tantas.
- **Destinatario:** Nubefact exige que sea el RUC de la cuenta. Con otro RUC en Empresa, toda guía se detiene en «corregir».
- **También comprobado:** un `21` por la serie detiene solo esa guía (GR-31) y se puede descartar (GR-35); no se envía otro día (GR-38) ni se da de baja después de salir (GR-45); recepción con faltante y con sobrante, que marca la guía (GR-48 y GR-49); constancia, lista y detalle en pantalla.
- **Sin probar:** el worker completo contra la demo (se encendió solo su cola de guías, porque esa base guarda comprobantes viejos por enviar), la constancia en papel, el QR real y «Emitir guía» desde la pantalla contra la demo.

**Lista de activación en producción** (en este orden)

- [ ] El contador confirma el auto propio sin conductor en la guía (N2).
- [ ] Los tres locales declarados en el RUC, con su código de establecimiento (contador, 13.16).
- [ ] Empresa con RUC, razón social y dirección fiscal reales; cada local con su dirección, ubigeo y código.
- [ ] En qué se traslada y a nombre de quién está el vehículo (GR-P2).
- [ ] Quién tiene la clave SOL para guías de emergencia y bajas, incluidos los domingos (GR-P7).
- [ ] Respuestas del contador (13.16) y normas revisadas de nuevo (N8).
- [ ] Series `T001`, `T002` y `T003` creadas en la cuenta de producción de Nubefact como «Guía de remisión remitente».
- [ ] Una balanza en el central y en cada tienda (GR-P10); vehículos y conductores cargados en Maestros.
- [ ] `GUIA_REMISION_DESDE` en el `.env` del VPS y ERP y worker reiniciados. El worker debe decir «guías de remisión: activas».
- [ ] Primera guía real con una transferencia chica, aceptada por SUNAT, con el QR leído desde un celular. Si falla, vaciar la variable, reiniciar y hacer las guías en el portal de SUNAT mientras se corrige.

## 14. Envío gratis en el comprobante (operación gratuita)

**Estado:** **aprobada por Andrés el 2026-12-30** («Apruebo todo»: casos FG-01 a FG-13 y propuestas FG-P1 a FG-P4). El tratamiento lo aceptó el contador (CONT-2, `reunion-contador.md`). Reemplaza a P24 de `cupones.md` («Sin línea de envío») cuando se construya la FG-B.

### 14.1 Qué registra y qué decisión ayuda a tomar

- **Registra:** en la boleta o factura, el envío que se regaló y cuánto habría costado.
- **Ayuda a decidir:** cuánto se regala en envíos y si conviene subir el monto desde el que es gratis.

### 14.2 Lo que dice la norma

Reglamento de Comprobantes de Pago, art. 8, numeral 8: un servicio gratuito lleva la leyenda «SERVICIO PRESTADO GRATUITAMENTE» y el valor que habría correspondido. En Nubefact es `tipo_de_igv` 20 («Inafecto - Transferencia Gratuita») y `total_gratuita`.

### 14.3 Cómo está hoy

| Caso                       | Venta                             | Comprobante | ¿Se guarda la tarifa regalada?                                        |
| -------------------------- | --------------------------------- | ----------- | --------------------------------------------------------------------- |
| Chat, cupón de envío       | Línea de envío con total S/ 0.00  | Sin línea   | Sí, en el pedido                                                      |
| Chat, gratis por monto     | Sin línea                         | Sin línea   | **No**: el formulario precarga 0.00 y así queda                       |
| Web, cupón de envío        | Sin línea (CU-12 pedía guardarla) | Sin línea   | Sí, en el pedido (`costo_envio`, `descuento_envio` y `motivo_envio`) |
| Web, gratis por monto      | Sin línea                         | Sin línea   | Sí, en el pedido                                                      |

### 14.4 Reglas

1. Si el pedido tiene un envío regalado, por cupón o por monto, con tarifa mayor que cero, el comprobante lleva una línea **«Servicio de envío»** gratuita: cantidad 1, unidad `ZZ`, valor referencial = la tarifa regalada (FG-P1).
2. Esa línea **no suma**: su base, su IGV y su total son S/ 0.00. La base, el IGV y el total del comprobante son los mismos de hoy, y la clienta paga lo mismo.
3. No hay línea gratuita si es recojo en tienda, si la zona tiene tarifa S/ 0.00 o si la vendedora escribió 0.00 a mano (FG-P2).
4. A Nubefact la línea va con `tipo_de_igv` 20 y su valor, y la cabecera con `total_gratuita`. No entra en `total_inafecta`, `total_descuento`, `total_igv` ni `total`.
5. El ticket y las hojas la muestran con «SERVICIO PRESTADO GRATUITAMENTE» y su valor referencial.
6. La **nota de crédito** no lleva la línea gratuita (FG-P3), y la caja no la ofrece para devolver, como hoy.
7. Puntos, comisiones, cupones, costo y stock no cambian. La **venta** tampoco (FG-P4).
8. Los comprobantes ya emitidos no se tocan.

### 14.5 Casos de prueba (aprobados el 2026-12-30)

C es la camiseta de S/ 59.90; A cuesta S/ 199.90 y B, S/ 89.90.

| Caso  | Entrada                                                             | Resultado esperado                                                                                                     |
| ----- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| FG-01 | Chat, C + envío 11.80 con ENVIOGRATIS                               | Dos líneas: C 59.90 y envío gratuito con valor 11.80. Base 50.76, IGV 9.14, total 59.90, gratuito 11.80                |
| FG-02 | Web, C a una zona de 10.00 con ENVIOGRATIS                          | Envío gratuito con valor 10.00. Base 50.76, IGV 9.14, total 59.90                                                      |
| FG-03 | Web, A + B a una zona de 10.00, gratis desde 199.00                 | Envío gratuito con valor 10.00. Base 245.60, IGV 44.20, total 289.80                                                   |
| FG-04 | Chat, A a un distrito de 10.00, gratis desde 199.00                 | El pedido guarda tarifa 10.00 y descuento 10.00 por monto. Envío gratuito con valor 10.00; total 199.90                |
| FG-05 | Chat, C + envío pagado de 11.80                                     | Igual que hoy: línea gravada de 11.80 (base 10.00, IGV 1.80). Total 71.70, sin gratuito                                |
| FG-06 | Recojo en tienda                                                    | Sin línea de envío                                                                                                     |
| FG-07 | Zona con tarifa 0.00                                                | Sin línea de envío                                                                                                     |
| FG-08 | Chat, la vendedora escribe envío 0.00 sin cupón ni gratis por monto | Sin línea de envío                                                                                                     |
| FG-09 | Cuerpo para Nubefact de FG-01                                       | Envío con `tipo_de_igv` 20, valor 11.80, IGV 0.00; `total_gratuita` 11.80, `total_inafecta` vacío, `total` 59.90       |
| FG-10 | Línea gratuita con valor 0.00, o con base, IGV o total distinto de 0 | Rechazada (`LINEA_INCONSISTENTE`), también por la base de datos                                                       |
| FG-11 | Se cancela el pedido pagado de FG-01                                | Nota de crédito por 59.90 con una sola línea, C                                                                        |
| FG-12 | C de FG-01 vuelve por falla en la caja                              | Devolución total (motivo 06) por 59.90; el envío no se ofrece                                                          |
| FG-13 | Factura con el pedido de FG-01                                      | Igual que FG-01, con serie de factura                                                                                  |

### 14.6 Decisiones (aprobadas el 2026-12-30)

- **FG-P1. Valor referencial:** la **tarifa completa** que habría pagado la clienta (11.80), no la tarifa sin IGV (10.00). Es el ejemplo que se llevó al contador.
- **FG-P2. Envío 0.00 escrito a mano en el chat:** sin línea, porque no hay una tarifa que declarar. La alternativa es obligar a la vendedora a escribir cuánto habría costado.
- **FG-P3. Nota de crédito sin la línea gratuita:** así el importe devuelto y sus líneas coinciden con lo que pagó la clienta.
- **FG-P4. La venta no cambia:** el dato del envío regalado ya queda en el pedido y en el comprobante. Que la venta web no guarde su línea en S/ 0.00 (CU-12) no afecta el dinero.

### 14.7 Datos y entregas

- **Migración 0066** (se confirma el número al abrirla): `comprobante_linea.gratuita` (falso por defecto). Si es verdadera, base, IGV y total son 0 y el valor es mayor que cero; si no, el total sigue siendo mayor que cero. `pedido_mensaje` guarda el motivo del envío, para admitir el descuento por monto sin cupón (hoy la base solo lo admite con cupón). No borra ni cambia datos.
- **La tienda web no cambia:** el contrato y los montos son los mismos.

| Entrega | Contenido                                                                     | Modelo |
| ------- | ----------------------------------------------------------------------------- | ------ |
| FG-A    | Reglas puras y cuerpo de Nubefact, con pruebas primero                        | Opus   |
| FG-B    | Migración y servicios de chat y web, con integración                          | Opus   |
| FG-C    | Ticket, hojas y formulario del pedido por chat                                | Sonnet |
| FG-D    | Prueba en la demo de Nubefact: FG-01, FG-03, FG-11 y FG-13, mirando PDF y XML | Local  |

**Revisión manual: sí** (comprobantes y dinero).

**Sin comprobar:** la documentación de Nubefact que tenemos nombra las operaciones gratuitas, pero no trae su ejemplo completo. La demo debe confirmar cómo van el valor y el total de la línea, y que la leyenda salga en el PDF. Si pide otra cosa, se corrige aquí antes de seguir.
