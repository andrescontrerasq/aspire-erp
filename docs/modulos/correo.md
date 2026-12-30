# Módulo: correo transaccional (entrega 5.3)

**Estado:** **aprobada por Andrés el 2026-12-12** (casos de la sección 4 y propuestas C1 a C7 tal cual).
**Roadmap:** `roadmap-maestro.md`, sección 6.5, entrega 5.3, y decisión 3 (Resend, subdominio `notificaciones.`). **Terminado cuando:** el worker envía cada correo de la sección 2 una sola vez, con reintentos, y en local los deja en una carpeta para verlos.
**Relacionadas:** `pago-web.md` (de dónde salen los correos del pedido), `tienda.md` 8 y 8.1 (alertas de eventos y reconciliación, punto 29), `facturacion.md` (enlace al PDF del comprobante).

## 1. Qué hace y qué decisión ayuda a tomar

El ERP avisa por correo a la clienta de la web (pedido confirmado, comprobante, despacho, recojo) y al equipo (alertas de la frontera con la tienda). Los correos se guardan en una cola propia y los manda el worker; nunca se mandan desde una pantalla ni desde la API.

**Decisión que ayuda a tomar:** si los avisos llegan (enviados, rebotados, fallidos por tipo) y cuánto tarda la clienta en recoger después del recordatorio. Sin correo, el recojo del día 5 y las alertas del punto 29 no existen.

## 2. Qué correos hay

| Tipo                  | A quién                         | Cuándo                                                                                          | Lleva                                                                                                                   |
| --------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `pedido_confirmado`   | Correo del pedido               | Al confirmarse el pago                                                                          | Número, líneas (nombre, talla, color, cantidad, precio), descuento, envío, total, entrega (dirección o local y horario) |
| `comprobante`         | Correo del pedido               | Cuando SUNAT acepta el comprobante (C3)                                                         | Serie y número, total, enlace al PDF del PSE                                                                            |
| `pedido_despachado`   | Correo del pedido               | Al despacharse                                                                                  | Courier o motorizado, guía, plazo de la zona                                                                            |
| `listo_para_recoger`  | Correo del pedido               | Al pagarse un recojo                                                                            | Local, dirección, horario, fecha límite (día 7)                                                                         |
| `recordatorio_recojo` | Correo del pedido               | Día 5, 10:00                                                                                    | Lo mismo y «quedan 2 días»                                                                                              |
| `pedido_cancelado`    | Correo del pedido               | Recojo vencido, pago tardío sin stock o cancelado desde el ERP                                  | Motivo en palabras simples, monto devuelto y en cuántos días lo ve la clienta                                           |
| `pago_en_revision`    | Correo del pedido               | Un cobro queda «a revisar» (`pago-web.md` §12)                                                  | Monto cobrado y «no pagues otra vez»; sin la causa ni un plazo                                                          |
| `pago_resuelto`       | Correo del pedido               | El `admin` cierra ese cobro                                                                     | Devuelto: monto y hasta 15 días; atendido: que el pago se atendió                                                       |
| `alerta_tienda`       | `admin` y `operaciones` activos | Eventos `fallido`, evento rechazado por esquema, reconciliación con diferencias o que no corrió | Resumen y enlace al ERP; nunca datos de clientes (C4)                                                                   |

Ningún correo lleva costos, márgenes, almacén, ni el documento completo de la clienta (se muestra `DNI ****8912`).

## 3. Reglas

1. **Interfaz con dos adaptadores, como `packages/sunat`** (C1): `packages/correo` con `ProveedorCorreo.enviar({ id, para, asunto, html, texto })`. **Resend** en producción (llamada HTTP con `fetch`, sin su SDK) y **archivo** en local y en la CI (escribe `.correos/<fecha>-<tipo>-<id>.html`, carpeta ignorada por git). Variables: `CORREO=archivo|resend`, `RESEND_API_KEY`, `CORREO_REMITENTE` (`Aspire <pedidos@notificaciones.<dominio>>`), `CORREO_RESPONDER_A` (atención al cliente).
2. **Cola propia** (C2): quien origina el correo (pagar, despachar, la tarea del recojo, las alertas) inserta una fila en `correo` **en la misma transacción** que la operación. Si la operación se revierte, no sale correo. El worker toma las `pendiente` y las manda.
3. **Una sola vez.** El worker manda cada correo con la cabecera `Idempotency-Key = correo.id` (Resend la respeta 24 h). Si el worker se cae después de enviar y antes de marcar `enviado`, el reintento no duplica. Un único (`tipo`, `entidad_id`) por correo de cliente evita encolar dos veces el mismo aviso.
4. **Reintentos:** error de red o `5xx` → reintento a 1, 5, 15 y 60 minutos; luego `fallido`. Error permanente (`4xx`: correo inválido, dominio sin verificar) → `fallido` sin reintento; salvo `408` y `429` (tiempo agotado y límite de envíos), que se reintentan como un `5xx` (agregado en la 5.3a, 2026-12-12). Los `fallido` se ven en un aviso del encabezado para `admin`.
5. **El cuerpo no se guarda**: se arma con los datos del pedido al enviar, con plantillas en código (marca de `docs/marca/marca.md`, texto en español del Perú, versión HTML y texto plano).
6. **Logs sin datos personales:** el worker registra id, tipo, estado e id del proveedor; nunca el destinatario, el asunto ni el cuerpo (se limpia en `core/errores/registro.ts`, como en la ola 4).
7. **Destinatario con fecha de borrado** (C2): a los 180 días la tarea diaria borra `para` de los correos enviados; queda el resto (tipo, pedido, fechas, estado) para contar.
8. **Correos de la clienta solo por la web** (C6): los pedidos por chat siguen avisando por WhatsApp; no se les manda correo en esta ola.

## 4. Casos de prueba

| N.º   | Caso                                                               | Resultado                                                                                                                                |
| ----- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| CO-01 | Pago confirmado de PW-000001 **(int)**                             | Una fila `pedido_confirmado` `pendiente` con el correo del pedido, creada en la misma transacción que la venta                           |
| CO-02 | El pago se revierte por un error después de encolar **(int)**      | No queda fila de correo                                                                                                                  |
| CO-03 | El worker la envía con el adaptador de archivo                     | Archivo `.correos/…-pedido_confirmado-<id>.html` con el número, las líneas y el total 289.80; sin costos ni almacén; DNI como `****8912` |
| CO-04 | Resend responde `500` dos veces y luego `200`                      | Tres llamadas con la **misma** `Idempotency-Key`; estado `enviado`; `intentos = 3`                                                       |
| CO-05 | Resend responde `422` (correo inválido)                            | `fallido` al primer intento; aviso en el encabezado del `admin`                                                                          |
| CO-06 | Se encola dos veces `pedido_despachado` del mismo pedido **(int)** | Una sola fila (único por tipo y pedido)                                                                                                  |
| CO-07 | Comprobante B004-00000001 pasa a `aceptado`                        | Un correo `comprobante` con el enlace al PDF; si pasa a `rechazado`, no sale                                                             |
| CO-08 | Recojo pagado el lunes 14/12 a las 15:00                           | `listo_para_recoger` al pagar; `recordatorio_recojo` el sábado 19/12 a las 10:00; si se entrega antes, el recordatorio no sale           |
| CO-09 | Tres eventos pasan a `fallido` en una hora                         | **Un** `alerta_tienda` a cada `admin` y `operaciones` activo; el siguiente, no antes de 6 horas si siguen fallando (C4)                  |
| CO-10 | Usuario `operaciones` desactivado                                  | No recibe alertas                                                                                                                        |
| CO-11 | Registro del worker al enviar y al fallar                          | Contiene id y tipo; no contiene el correo, el nombre ni el DNI de la clienta                                                             |
| CO-12 | Correo enviado hace 180 días y 1 minuto                            | La tarea diaria borra `para`; tipo, pedido y fechas quedan                                                                               |

## 5. Permisos (**revisión manual**)

Sin permisos nuevos de usuario. La lista de correos fallidos y reenviar uno: `admin` (acción nueva `correos.gestionar`). El rol `aspire_api` no lee ni escribe `correo`.

## 6. Tabla `correo` (en la migración 0040; **revisión manual**)

`id`, `tipo`, `entidad` (`pedido_web` | `alerta`), `entidad_id`, `para` (nulo tras 180 días), `usuario_id` (alertas), `estado` (`pendiente` | `enviado` | `fallido`), `intentos`, `proximo_intento_en`, `proveedor_id`, `ultimo_error` (sin datos personales), `enviado_en`, `created_at`, `updated_at`. Único parcial (`tipo`, `entidad_id`) para los de cliente. Desde la 0062, `entidad` admite `pago_pasarela` (el cobro «a revisar»): uno por tipo y cobro.

## 7. Propuestas para Andrés (se responden en «Revisión»)

1. **C1. Resend por HTTP, sin su paquete.** **Propuesta: sí.** Es una sola llamada `POST` con su clave; el paquete agrega dependencias sin ganar nada. Descartado: SMTP con `nodemailer` (otra dependencia y peor manejo de reintentos idempotentes).
2. **C2. Cola propia en la base, en la misma transacción que la operación**, y el destinatario se borra a los 180 días. **Propuesta: sí.** Garantiza que un pedido pagado siempre tenga su correo y que un pago revertido no mande nada; y no guarda datos personales más de lo necesario (Ley 29733).
3. **C3. Dos correos al pagar**: la confirmación de inmediato y el comprobante cuando SUNAT lo acepta (puede tardar minutos u horas). **Propuesta: sí.** La otra opción, un solo correo que espere a SUNAT, deja a la clienta sin confirmación si SUNAT tarda.
4. **C4. Alertas agrupadas**: como máximo una cada 6 horas por tipo y persona, y la de reconciliación una vez al día. **Propuesta: sí** (un correo por evento fallido llenaría la bandeja en un corte de la tienda).
5. **C5. Libro de Reclamaciones fuera de esta ola.** El libro vive en la tienda web, pero la ley pide la copia inmediata al correo de la clienta y una respuesta en 15 días hábiles: hace falta una spec propia (dónde se guarda, quién responde, plazos) entre la tienda y el ERP. **Propuesta:** hacerla en la ola 6, antes de abrir la tienda; aquí solo queda lista la interfaz de correo.
6. **C6. Sin correos para los pedidos por chat** por ahora. **Propuesta: sí.**
7. **C7. Remitente `pedidos@notificaciones.<dominio>`** y respuestas al correo de atención que defina Andrés. Mientras no esté el dominio, todo va al adaptador de archivo. **Propuesta: sí.**

## 8. Revisión

- 2026-12-12: borrador con casos CO-01 a CO-12 y propuestas C1 a C7, para aprobar.
- 2026-12-12: **Andrés aprueba** los casos y las propuestas C1 a C7 tal cual.
